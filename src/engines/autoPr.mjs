function shQuote(str) {
  return `'${String(str || "").replace(/'/g, "'\\''")}'`;
}

/**
 * Safe Fix Plan & Copy-Paste PR Builder.
 * Generates a reviewable branch-first patch checklist, shell-escaped git/gh commands
 * with auto-detected default branch, itemized PR body, and ready-to-paste SEO/GEO snippets
 * without mutating any repo automatically.
 */
export function generateFixPrPlan(db, project, repoPath = "") {
  const latestAudit = db.prepare("SELECT * FROM audits WHERE project_id = ? ORDER BY id DESC LIMIT 1").get(project.id);
  const fixes = latestAudit ? JSON.parse(latestAudit.fixes_json || "[]") : [];
  const topFixes = fixes.slice(0, 8);
  const stamp = new Date().toISOString().slice(0, 10);
  const suffix = `${latestAudit ? `a${latestAudit.id}-` : ""}${Date.now().toString(36).slice(-4)}`;
  const branchName = `feat/opencatch-fixes-${stamp}-${suffix}`;
  const cleanTitle = topFixes.length
    ? `fix(seo-geo): resolve top ${topFixes.length} OpenCatch audit blockers for ${String(project.name || "site").replace(/[\r\n]/g, " ").slice(0, 60)}`
    : `chore(seo-geo): verify OpenCatch 60-check baseline for ${String(project.name || "site").replace(/[\r\n]/g, " ").slice(0, 60)}`;
  const cleanRepo = String(repoPath || "").replace(/[\r\n]/g, "").trim();

  const prBody = topFixes.length
    ? `OpenCatch v3.1.0 Audit Fixes (${latestAudit?.score ?? 0}/100):\n` + topFixes.map(f => `- [${f.severity.toUpperCase()}] ${f.title}: ${f.recommendation}`).join("\n")
    : `OpenCatch v3.1.0 verified 60/60 SEO, GEO & CRO checks passing for ${project.name}.`;

  const snippets = [];
  if (topFixes.some(f => /robots|GPTBot|ClaudeBot|PerplexityBot/i.test(`${f.title} ${f.recommendation}`))) {
    snippets.push(`### Suggested /robots.txt AI-crawler append block (keep your existing Disallow rules!)\n\`\`\`txt\nUser-agent: GPTBot\nAllow: /\nUser-agent: ClaudeBot\nAllow: /\nUser-agent: PerplexityBot\nAllow: /\nUser-agent: Google-Extended\nAllow: /\nSitemap: ${project.url.replace(/\/$/, "")}/sitemap.xml\n\`\`\``);
  }
  if (topFixes.some(f => /schema|json-ld|organization/i.test(`${f.title} ${f.recommendation}`))) {
    snippets.push(`### Suggested JSON-LD <head> snippet\n\`\`\`html\n<script type="application/ld+json">\n${JSON.stringify({ "@context": "https://schema.org", "@type": "SoftwareApplication", name: project.name, url: project.url, applicationCategory: project.category || "BusinessApplication" }, null, 2)}\n</script>\n\`\`\``);
  }
  if (topFixes.some(f => /llms\.txt/i.test(`${f.title} ${f.recommendation}`))) {
    snippets.push(`### Suggested /llms.txt starter\n\`\`\`md\n# ${project.name}\n> ${project.url}\n\n${project.founder_story || project.category || "Direct, verifiable solution."}\n${project.pricing ? `Pricing: ${project.pricing}` : ""}\n\`\`\``);
  }

  const patchPlan = [
    `# OpenCatch Fix Plan & Copy-Paste PR Builder — ${project.name}`,
    `Branch: \`${branchName}\`  |  Audit Score: ${latestAudit ? `${latestAudit.score}/100` : "n/a"}`,
    ``,
    `## 1. Shell-Safe Git Commands (Auto-Detects Default Branch -> Verify -> PR)`,
    `\`\`\`bash`,
    cleanRepo ? `cd ${shQuote(cleanRepo)}` : `# cd '/path/to/your/repo'`,
    `git status --short && git fetch origin`,
    `DEFAULT_BRANCH="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null || (git rev-parse --verify origin/main >/dev/null 2>&1 && echo origin/main) || echo origin/master)"`,
    `git checkout --no-track -b ${shQuote(branchName)} "$DEFAULT_BRANCH"`,
    `# Apply the ${topFixes.length} targeted fixes below, then stage ONLY your edited/new SEO files:`,
    `# git add public/index.html public/robots.txt public/llms.txt`,
    `git commit -m ${shQuote(cleanTitle)}`,
    `git push -u origin ${shQuote(branchName)}`,
    `gh pr create --title ${shQuote(cleanTitle)} --body ${shQuote(prBody)}`,
    `\`\`\``,
    ``,
    `## 2. Surgical Fixes Included (${topFixes.length})`,
    ...(topFixes.length
      ? topFixes.map(f => `- **[${f.severity.toUpperCase()} · ${f.category}] ${f.title}** — Observed: \`${f.observed}\`. Fix: ${f.recommendation}`)
      : [`- Site already passed all 60 checks! Maintain metadata, /llms.txt, and OpenCatch SDK on future releases.`]),
    ...(snippets.length ? [``, `## 3. Ready-to-Paste Snippets`, ...snippets] : []),
    ``,
    `## ${snippets.length ? "4" : "3"}. Verification Gate Before Merging`,
    `- Verify HTTP 200 and zero console/CSP errors in real Chrome`,
    `- Re-run OpenCatch live crawl and confirm score >= 95/100`
  ].join("\n");

  const info = db.prepare(`
    INSERT INTO fix_prs (project_id, repo_path, branch_name, title, fixes_count, patch_plan, status)
    VALUES (?, ?, ?, ?, ?, ?, 'ready')
  `).run(project.id, cleanRepo, branchName, cleanTitle, topFixes.length, patchPlan);

  return db.prepare("SELECT * FROM fix_prs WHERE id = ?").get(Number(info.lastInsertRowid));
}
