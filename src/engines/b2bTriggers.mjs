import { scoreThreadRelevance } from "./rvfIntelligence.mjs";

const UA = "OpenCatch/3.0 (B2B Trigger Radar)";

export async function scanB2bTriggers(db, project) {
  const isNycRealEstate = /rentalwatch|co-op|condo|manhattan|nyc/i.test(`${project.name} ${project.url} ${project.founder_story}`);
  const found = [];
  const errors = [];

  if (isNycRealEstate) {
    // Live NYC Open Data (Socrata) — Manhattan Class C / occupancy HPD filings, deduped by BBL ($0, zero API key)
    try {
      const res = await fetch(
        "https://data.cityofnewyork.us/resource/wvxf-dwi5.json?$select=boroid,housenumber,streetname,zip,bbl,class,novdescription,inspectiondate&$where=boroid='1'%20AND%20class='C'&$order=inspectiondate%20DESC&$limit=12",
        { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) }
      );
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
          found.push({
            source: "NYC Open Data HPD Class C (Live)",
            entity_name: `${addr}, NY ${r.zip || ""}`.trim(),
            signal_summary: `Recent Manhattan Class C HPD filing (${(r.inspectiondate || "").slice(0, 10)}): ${String(r.novdescription || "Inspection recorded").slice(0, 180)}`,
            signal_url: "https://data.cityofnewyork.us/Housing-Development/Housing-Maintenance-Code-Violations/wvxf-dwi5",
            custom_link: linkUrl.toString()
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

  // Live HN buyer-pain trigger scan using optionalWords so multi-term queries don't AND-starve ($0, zero API key)
  try {
    const queryTerm = isNycRealEstate ? "NYC" : (project.category || "SaaS");
    const optWords = isNycRealEstate ? "co-op,condo,sublet,airbnb,landlord" : "alternative,marketing,growth,seo,analytics";
    const res = await fetch(`https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(queryTerm)}&optionalWords=${encodeURIComponent(optWords)}&tags=story&hitsPerPage=5`, {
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
          source: "Hacker News Trigger",
          entity_name: hit.author || "Founder",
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

  const existsStmt = db.prepare("SELECT id FROM b2b_triggers WHERE project_id = ? AND entity_name = ? AND signal_summary = ?");
  const insert = db.prepare(`
    INSERT INTO b2b_triggers (project_id, source, entity_name, signal_summary, signal_url, custom_link, relevance_score, outreach_draft, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new')
  `);

  let added = 0;
  for (const item of found) {
    if (existsStmt.get(project.id, item.entity_name, item.signal_summary)) continue;
    const rel = await scoreThreadRelevance(project.id, `${item.entity_name} ${item.signal_summary}`);
    // Honest unpadded similarity score (0-100)
    const score = Math.round(rel.similarity * 100);
    const draft = buildOutreachDraft(project, item, isNycRealEstate);
    insert.run(project.id, item.source, item.entity_name, item.signal_summary, item.signal_url, item.custom_link, score, draft);
    added++;
  }

  return { scanned: found.length, added, errors };
}

function buildOutreachDraft(project, item, isNyc) {
  const sender = project.name || "Founder";
  if (isNyc && item.source.includes("NYC Open Data")) {
    return [
      `Subject: Weekly rental listing check for ${item.entity_name}`,
      ``,
      `Hi [Board / Managing Agent],`,
      ``,
      `I saw a recent NYC Open Data HPD filing for ${item.entity_name} and wanted to share a free lookup link where your board can check its city Prohibited Buildings List status and see what a weekly check across 26 rental sites looks like:`,
      `${item.custom_link}`,
      ``,
      `${project.name} delivers a dated weekly record for your board file — no resident tracking, rental listings only (${project.pricing || "transparent annual pricing"}).`,
      ``,
      `Happy to walk you through ${item.entity_name}'s record in 5 minutes if helpful.`,
      `— ${sender}`,
      `(Reply "opt out" if you prefer not to hear from us.)`
    ].join("\n");
  }
  return [
    `Subject: Quick note on "${item.signal_summary.slice(0, 52)}"`,
    ``,
    `Hi ${item.entity_name},`,
    ``,
    `Saw your post about "${item.signal_summary}". We built ${project.name} to solve that exact problem without bloated SaaS fees.`,
    ``,
    `Here is a direct link if you want to test it: ${item.custom_link}`,
    `— ${sender}`
  ].join("\n");
}
