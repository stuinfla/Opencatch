import { scoreThreadRelevance } from "./rvfIntelligence.mjs";

const UA = "OpenCatch/3.1 (B2B Trigger Radar)";

export async function scanB2bTriggers(db, project) {
  const isNycRealEstate = /rentalwatch|co-op|condo|manhattan|nyc/i.test(`${project.name} ${project.url} ${project.founder_story}`);
  const found = [];
  const errors = [];

  if (isNycRealEstate) {
    // 1. Live NYC Open Data (Socrata) — Manhattan OATH/DOB/HPD occupancy, sublet, transient & compliance filings ($0, zero API key)
    try {
      // Indexed Socrata full-text $q=occupancy (sub-second, avoids full-table LIKE scan timeout)
      const url = "https://data.cityofnewyork.us/resource/wvxf-dwi5.json?$select=buildingid,boroid,housenumber,streetname,zip,bbl,class,novdescription,inspectiondate&$where=boroid='1'%20AND%20violationstatus='Open'&$q=occupancy&$order=inspectiondate%20DESC&$limit=15";
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(9000) });
      if (res.ok) {
        const rows = await res.json();
        const seenBbl = new Set();
        for (const r of (Array.isArray(rows) ? rows : [])) {
          const bbl = String(r.bbl || "").trim();
          if (bbl && seenBbl.has(bbl)) continue;
          if (bbl) seenBbl.add(bbl);
          const addr = `${r.housenumber || ""} ${r.streetname || ""}`.trim() || "Manhattan Building";
          const linkUrl = new URL(project.url);
          if (/rentalwatchnyc/i.test(project.url) && bbl) linkUrl.searchParams.set("b", bbl);
          linkUrl.searchParams.set("utm_source", "b2b_trigger");
          const hpdUrl = r.buildingid
            ? `https://hpdonline.nyc.gov/hpdonline/building/${encodeURIComponent(r.buildingid)}/overview`
            : "https://data.cityofnewyork.us/Housing-Development/Housing-Maintenance-Code-Violations/wvxf-dwi5";
          const desc = String(r.novdescription || "Occupancy/compliance filing recorded").slice(0, 180);
          found.push({
            source: "NYC Open Data HPD Occupancy/Compliance (Live)",
            entity_name: `${addr}, NY ${r.zip || ""}`.trim(),
            signal_summary: `Manhattan Class ${r.class || "C"} occupancy/compliance filing (${(r.inspectiondate || "").slice(0, 10)}): ${desc}`,
            signal_url: hpdUrl,
            custom_link: linkUrl.toString(),
            raw_desc: desc
          });
          if (found.length >= 5) break;
        }
      } else {
        errors.push(`NYC Open Data returned HTTP ${res.status}`);
      }
    } catch (err) {
      errors.push(`NYC Open Data: ${err.message}`);
    }
  }

  // 2. Live HN buyer-intent thread scan (space-separated optionalWords per Algolia spec — $0, zero API key)
  try {
    const queryTerm = isNycRealEstate ? "NYC apartment" : (project.category || "SaaS");
    const optWords = isNycRealEstate ? "co-op condo sublet airbnb short-term landlord board" : "alternative recommend looking switch pricing";
    const res = await fetch(`https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(queryTerm)}&optionalWords=${encodeURIComponent(optWords)}&tags=(story,ask_hn)&hitsPerPage=6`, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const data = await res.json();
      for (const hit of (data.hits || []).slice(0, 3)) {
        if (!hit.title) continue;
        const linkUrl = new URL(project.url);
        linkUrl.searchParams.set("utm_source", "b2b_trigger");
        linkUrl.searchParams.set("utm_campaign", "hn");
        found.push({
          source: "Hacker News Public Thread",
          entity_name: `HN thread by @${hit.author || "founder"}`,
          signal_summary: hit.title,
          signal_url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
          custom_link: linkUrl.toString()
        });
      }
    } else {
      errors.push(`HN Algolia returned HTTP ${res.status}`);
    }
  } catch (err) {
    errors.push(`HN Algolia: ${err.message}`);
  }

  // Atomic INSERT OR IGNORE leverages UNIQUE(project_id, entity_name, signal_summary) cleanly
  const insert = db.prepare(`
    INSERT OR IGNORE INTO b2b_triggers (project_id, source, entity_name, signal_summary, signal_url, custom_link, relevance_score, outreach_draft, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new')
  `);

  let added = 0;
  for (const item of found) {
    const rel = await scoreThreadRelevance(project.id, `${item.entity_name} ${item.signal_summary}`);
    const score = Math.round(rel.similarity * 100);
    const draft = buildOutreachDraft(project, item, isNycRealEstate);
    const resIns = insert.run(project.id, item.source, item.entity_name, item.signal_summary, item.signal_url, item.custom_link, score, draft);
    if (resIns.changes > 0) added++;
  }

  return { scanned: found.length, added, errors };
}

function buildOutreachDraft(project, item, isNyc) {
  const sender = project.name || "Founder";
  if (isNyc && item.source.includes("NYC Open Data")) {
    const excerpt = String(item.raw_desc || item.signal_summary).slice(0, 110);
    return [
      `Subject: Occupancy & rental-listing monitoring for ${item.entity_name}`,
      ``,
      `Hi [Board President / Managing Agent],`,
      ``,
      `I noticed a public NYC HPD occupancy/compliance filing for ${item.entity_name} ("${excerpt}...") at ${item.signal_url}.`,
      ``,
      `When boards deal with occupancy or unauthorized-use notices, checking short-term rental sites manually is slow. Here is a direct lookup link for ${item.entity_name} so you can verify its NYC Prohibited Buildings List status and see what a weekly audit across 26 rental platforms looks like:`,
      `${item.custom_link}`,
      ``,
      `${project.name} delivers a dated weekly record for your board file — rental listings only, no resident tracking (${project.pricing || "transparent annual pricing"}).`,
      ``,
      `Happy to share a sample report for ${item.entity_name} if useful.`,
      `— ${sender}`,
      `(Reply "opt out" and I will never follow up. Sent by ${sender} · [Add Business Mailing Address])`
    ].join("\n");
  }
  return [
    `[Public HN Comment Draft for ${item.signal_url}]`,
    ``,
    `Interesting thread on "${item.signal_summary}".`,
    `We ran into this exact pain and built ${project.name} to handle it cleanly without bloated recurring fees.`,
    `Happy to share the specific workflow that worked for us if helpful.`
  ].join("\n");
}
