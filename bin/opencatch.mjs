#!/usr/bin/env node
import { getDb } from "../src/db.mjs";
import { createServer, onboardProject } from "../src/server.mjs";
import { runLiveAudit } from "../src/engines/crawler.mjs";
import { buildMorningExecutiveBrief } from "../src/engines/executiveBrief.mjs";
import { closeRvf } from "../src/engines/rvfIntelligence.mjs";

const [, , cmd, ...args] = process.argv;

async function main() {
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(`OpenCatch CLI v3.1.0 — Free Self-Learning Multi-Project Growth OS

Usage:
  opencatch serve [port]          Start the OpenCatch dashboard & analytics server (default 4310)
  opencatch add <url> [name]      Crawl a project URL and onboard it into your local portfolio
  opencatch crawl <url>           Run the 60-check Technical SEO, GEO & Conversion audit in terminal
  opencatch brief                 Print your 60-second Morning Executive Brief across all projects
  opencatch list                  List all projects in your local OpenCatch SQLite portfolio
`);
    return;
  }

  if (cmd === "brief") {
    try {
      const db = getDb();
      const b = await buildMorningExecutiveBrief(db);
      console.log(b.markdown);
    } finally {
      await closeRvf();
    }
    return;
  }

  if (cmd === "serve") {
    const port = Number(args[0] || process.env.PORT || 4310);
    const server = createServer();
    server.listen(port, "127.0.0.1", () => {
      console.log(`OpenCatch v3.1.0 running at http://127.0.0.1:${port}`);
    });
    return;
  }

  if (cmd === "crawl") {
    const url = args[0];
    if (!url) { console.error("Usage: opencatch crawl <url>"); process.exit(1); }
    const res = await runLiveAudit(url);
    console.log(`Audit for ${res.finalUrl}: ${res.score}/100 (${res.checksPassed}/${res.checksTotal} checks passed, ${res.pagesCrawled} page(s))`);
    console.log(`SEO+GEO: ${res.seoScore}/100 | Conversion: ${res.croScore}/100`);
    console.log("\nTop Fixes:");
    res.fixes.slice(0, 8).forEach(f => console.log(`  ${f.rank}. [${f.severity.toUpperCase()} · ${f.category}] ${f.title} — ${f.recommendation}`));
    return;
  }

  if (cmd === "add") {
    const url = args[0];
    const name = args[1] || "";
    if (!url) { console.error("Usage: opencatch add <url> [name]"); process.exit(1); }
    try {
      const db = getDb();
      const { project, crawl } = await onboardProject(db, { url, name });
      console.log(`Added "${project.name}" (id=${project.id}, key=${project.project_key}, score=${crawl.score}/100)`);
    } finally {
      await closeRvf();
    }
    return;
  }

  if (cmd === "list") {
    const db = getDb();
    const rows = db.prepare("SELECT id, name, url, project_key, language, created_at FROM projects ORDER BY id DESC").all();
    console.table(rows);
    return;
  }

  console.error(`Unknown command: ${cmd}. Run 'opencatch --help'.`);
  process.exit(1);
}

main().catch(err => {
  console.error("Error:", err.message);
  process.exit(1);
});
