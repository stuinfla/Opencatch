export function ingestEvent(db, payload) {
  const projectKey = payload.projectKey || payload.project_key;
  const project = db.prepare("SELECT * FROM projects WHERE project_key = ?").get(projectKey);
  if (!project) throw Object.assign(new Error("Invalid projectKey"), { statusCode: 401 });

  const sessionId = String(payload.sessionId || payload.session_id || `sess_${Date.now()}`);
  const distinctId = String(payload.distinctId || payload.distinct_id || sessionId);
  const userId = String(payload.userId || payload.user_id || "");
  const eventName = String(payload.event || payload.event_name || "$pageview");
  const path = String(payload.path || "/");
  const referrer = String(payload.referrer || "");
  const utmSource = String(payload.utm_source || payload.properties?.utm_source || "direct");
  const utmCampaign = String(payload.utm_campaign || payload.properties?.utm_campaign || "");
  const utmContent = String(payload.utm_content || payload.properties?.utm_content || "");
  const siteKind = String(payload.site || "app");
  const props = payload.properties || {};

  db.prepare(`
    INSERT INTO analytics_events (project_id, session_id, distinct_id, user_id, event_name, path, referrer, utm_source, utm_campaign, utm_content, site_kind, properties_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(project.id, sessionId, distinctId, userId, eventName, path, referrer, utmSource, utmCampaign, utmContent, siteKind, JSON.stringify(props));

  if (userId) {
    const existing = db.prepare("SELECT * FROM analytics_persons WHERE project_id = ? AND user_id = ?").get(project.id, userId);
    const setProps = payload.set || props.set || {};
    const setOnce = payload.setOnce || props.setOnce || {};
    if (!existing) {
      db.prepare(`
        INSERT INTO analytics_persons (project_id, user_id, email, name, plan, signup_date, source, country, sessions, properties_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(
        project.id,
        userId,
        String(setProps.email || ""),
        String(setProps.name || ""),
        String(setProps.plan || "free"),
        String(setOnce.signup_date || new Date().toISOString()),
        utmSource || "direct",
        String(setProps.country || "US"),
        JSON.stringify({ ...setOnce, ...setProps })
      );
    } else {
      const merged = { ...JSON.parse(existing.properties_json || "{}"), ...setProps };
      db.prepare(`
        UPDATE analytics_persons
        SET email = COALESCE(NULLIF(?, ''), email),
            name = COALESCE(NULLIF(?, ''), name),
            plan = COALESCE(NULLIF(?, ''), plan),
            sessions = sessions + CASE WHEN ? = '$pageview' THEN 1 ELSE 0 END,
            properties_json = ?,
            last_seen = datetime('now')
        WHERE id = ?
      `).run(String(setProps.email || ""), String(setProps.name || ""), String(setProps.plan || ""), eventName, JSON.stringify(merged), existing.id);
    }
  }

  return { ok: true, project_id: project.id, event: eventName };
}

export function getAnalyticsOverview(db, projectId) {
  const shortClicks = db.prepare("SELECT COALESCE(SUM(clicks), 0) AS total FROM short_links WHERE project_id = ?").get(projectId)?.total || 0;
  const pageviews = db.prepare("SELECT COUNT(*) AS c FROM analytics_events WHERE project_id = ? AND event_name = '$pageview'").get(projectId)?.c || 0;
  const visitors = db.prepare("SELECT COUNT(DISTINCT distinct_id) AS c FROM analytics_events WHERE project_id = ?").get(projectId)?.c || 0;
  const signups = db.prepare("SELECT COUNT(DISTINCT COALESCE(NULLIF(user_id,''), distinct_id)) AS c FROM analytics_events WHERE project_id = ? AND event_name IN ('signup', 'signed_up', '$identify', 'account_created')").get(projectId)?.c || 0;
  const paid = db.prepare("SELECT COUNT(DISTINCT COALESCE(NULLIF(user_id,''), distinct_id)) AS c FROM analytics_events WHERE project_id = ? AND event_name IN ('payment_succeeded', 'subscription_started', 'purchase', 'paid')").get(projectId)?.c || 0;

  const funnel = [
    { step: "Pageviews", count: pageviews, rate: 100 },
    { step: "Short Clicks", count: shortClicks, rate: pageviews ? Math.round((shortClicks / pageviews) * 100) : 0 },
    { step: "Visitors", count: visitors, rate: pageviews ? Math.round((visitors / pageviews) * 100) : 0 },
    { step: "Signups", count: signups, rate: visitors ? Math.round((signups / visitors) * 100) : 0 },
    { step: "Paid", count: paid, rate: signups ? Math.round((paid / signups) * 100) : 0 }
  ];

  const channels = db.prepare(`
    SELECT COALESCE(NULLIF(utm_source, ''), 'direct') AS channel,
           COUNT(DISTINCT distinct_id) AS visitors,
           SUM(CASE WHEN event_name IN ('signup','signed_up','$identify','account_created') THEN 1 ELSE 0 END) AS signups,
           SUM(CASE WHEN event_name IN ('payment_succeeded','subscription_started','purchase','paid') THEN 1 ELSE 0 END) AS paid
    FROM analytics_events
    WHERE project_id = ?
    GROUP BY channel
    ORDER BY visitors DESC
  `).all(projectId);

  const persons = db.prepare(`
    SELECT * FROM analytics_persons WHERE project_id = ? ORDER BY last_seen DESC LIMIT 25
  `).all(projectId);

  const recentEvents = db.prepare(`
    SELECT * FROM analytics_events WHERE project_id = ? ORDER BY id DESC LIMIT 40
  `).all(projectId);

  const shortLinks = db.prepare("SELECT * FROM short_links WHERE project_id = ? ORDER BY clicks DESC, id ASC").all(projectId);

  const dropoffFixes = [];
  if (visitors === 0) {
    dropoffFixes.push("Install the OpenCatch SDK (/agents.md) or click 'Simulate Test Funnel' to verify live event ingestion.");
  } else {
    if (signups / Math.max(1, visitors) < 0.08) dropoffFixes.push("Visitor → Signup conversion is below 8%: sharpen your above-the-fold H1 and add a frictionless CTA.");
    if (signups > 0 && paid / Math.max(1, signups) < 0.1) dropoffFixes.push("Signup → Paid conversion is below 10%: inspect user journeys to see where onboarded users stall.");
  }

  const dailySummary = visitors === 0
    ? "No live events ingested yet. Paste the 1-prompt SDK install guide into your project or fire a test funnel event to verify tracking."
    : `Tracked ${visitors} unique visitors across ${channels.length} channels (${signups} signups, ${paid} paid). Top channel: ${channels[0]?.channel || "direct"} (${channels[0]?.visitors || 0} visitors).`;

  return { funnel, channels, persons, recentEvents, shortLinks, dropoffFixes, dailySummary };
}

export function getUserJourney(db, projectId, userId) {
  const person = db.prepare("SELECT * FROM analytics_persons WHERE project_id = ? AND user_id = ?").get(projectId, userId);
  const events = db.prepare("SELECT * FROM analytics_events WHERE project_id = ? AND (user_id = ? OR distinct_id = ?) ORDER BY id ASC").all(projectId, userId, userId);
  const paths = [...new Set(events.map(e => e.path))];
  const summary = events.length
    ? `Arrived via ${events[0].utm_source || "direct"}, visited ${paths.length} route(s) (${paths.slice(0, 4).join(" → ")}), and triggered ${events.length} events (latest: ${events[events.length - 1].event_name}).`
    : "No events recorded for this user yet.";
  return { person, events, summary };
}
