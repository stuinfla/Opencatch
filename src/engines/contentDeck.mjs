import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { getSonaWeights } from "./rvfIntelligence.mjs";

const execFileAsync = promisify(execFile);

const ANGLES = [
  { angle: "Founder Reality", format: "slideshow", hook: (n) => `I wasted 6 months trying to grow ${n} the hard way.` },
  { angle: "Cost Breakdown", format: "slideshow", hook: (n) => `Stop paying $100/mo for tools you can replace in 5 minutes.` },
  { angle: "Before vs After", format: "video", hook: (n) => `What happened when we changed 1 line on ${n}'s landing page` },
  { angle: "Myth Buster", format: "slideshow", hook: () => `Unpopular opinion: paid ads kill early-stage products.` },
  { angle: "3-Step Playbook", format: "slideshow", hook: (n) => `The 15-minute daily growth loop behind ${n}` },
  { angle: "Live Teardown", format: "video", hook: (n) => `Auditing a real site in 60 seconds with ${n}` },
  { angle: "Buyer Language", format: "slideshow", hook: () => `The exact words buyers use right before they sign up` },
  { angle: "Anti-Spam Reddit", format: "slideshow", hook: () => `Why your Reddit posts keep getting removed (and the 9:1 fix)` },
  { angle: "GEO Search Shift", format: "video", hook: (n) => `How to get ChatGPT & Perplexity to recommend ${n}` },
  { angle: "Solo Founder Stack", format: "slideshow", hook: (n) => `My entire $0/month organic marketing stack for ${n}` },
  { angle: "Hard Lesson", format: "slideshow", hook: () => `Nobody cares about your features. Show the 10-second outcome.` },
  { angle: "Conversion Fix", format: "video", hook: () => `3 landing page mistakes costing you 70% of signups` },
  { angle: "Short Link Hack", format: "slideshow", hook: (n) => `How I know which TikTok actually paid for ${n}` },
  { angle: "Daily Compounding", format: "slideshow", hook: () => `1 article + 3 replies + 1 short video a day for 30 days` },
  { angle: "Behind the Scenes", format: "video", hook: (n) => `Building ${n} in public — day 1 to first 100 organic users` },
  { angle: "Tool Comparison", format: "slideshow", hook: (n) => `Why we stopped juggling 5 marketing subscriptions` },
  { angle: "Mistake I Made", format: "slideshow", hook: () => `I launched to crickets twice. Here is what changed on try #3.` },
  { angle: "Quick Demo", format: "video", hook: (n) => `Paste 1 link → full SEO, GEO & social plan in 30 seconds` },
  { angle: "Account Health", format: "slideshow", hook: () => `Check these 4 signals before posting 5x/day on X or TikTok` },
  { angle: "Weekend Sprint", format: "slideshow", hook: (n) => `Copy my weekend launch checklist for ${n} (save this)` }
];

export function generateDailyDeck(db, project, count = 20) {
  const name = project.name;
  const shortUrl = project.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const insert = db.prepare(`
    INSERT INTO content_deck (project_id, format, angle, title, hook, slides_json, caption, hashtags, platforms_json, hook_score, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'deck')
  `);

  // Rank angles dynamically using SONA self-learning reward weights (highest-converting angles first!)
  const sona = getSonaWeights(project.id);
  const rankedAngles = [...ANGLES].sort((a, b) => {
    const wa = sona.angles[a.angle]?.score ?? 0.5;
    const wb = sona.angles[b.angle]?.score ?? 0.5;
    return wb - wa;
  });

  const created = [];
  const slice = rankedAngles.slice(0, Math.min(count, rankedAngles.length));
  slice.forEach((tpl, idx) => {
    const hook = tpl.hook(name);
    const slides = [
      { idx: 1, bg: "#0f172a", accent: "#10b981", headline: hook, subtext: `${name} · Swipe for the breakdown →` },
      { idx: 2, bg: "#111827", accent: "#38bdf8", headline: "The real bottleneck", subtext: "Most builders spend 90% of their time coding and 0% on repeatable daily distribution." },
      { idx: 3, bg: "#0f172a", accent: "#f59e0b", headline: "What actually works", subtext: "Fix hero clarity, answer real buyer threads, publish 1 honest visual/day, and track every click." },
      { idx: 4, bg: "#064e3b", accent: "#34d399", headline: `Try it with ${name}`, subtext: `Full breakdown & free link in bio → ${shortUrl}/t` }
    ];
    const caption = `${hook}\n\nMost founders overcomplicate distribution. Keep it tight, measure every channel, and double down on what converts.\n\nLink in bio (${shortUrl}/t).`;
    const hashtags = `#buildinpublic #indiehackers #saas #organicgrowth #${name.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    const sonaBoost = sona.angles[tpl.angle]?.score ? Math.round((sona.angles[tpl.angle].score - 0.5) * 16) : 0;
    const hookScore = Math.max(70, Math.min(99, 88 + ((idx * 7) % 10) + sonaBoost));
    const info = insert.run(
      project.id,
      tpl.format,
      tpl.angle,
      `${tpl.angle}: ${hook.slice(0, 48)}`,
      hook,
      JSON.stringify(slides),
      caption,
      hashtags,
      JSON.stringify(["tiktok", "instagram", "youtube", "facebook"]),
      hookScore
    );
    created.push(Number(info.lastInsertRowid));
  });
  return created;
}

export function pickSmartScheduleSlot(existingScheduled = []) {
  // Smart Auto-Schedule: optimal weekday (09:30, 13:00, 18:30) and weekend (11:00, 17:00) windows
  const used = new Set(existingScheduled.map(x => String(x || "").slice(0, 16)));
  const now = new Date();
  for (let dayOffset = 0; dayOffset < 30; dayOffset++) {
    const d = new Date(now.getTime() + dayOffset * 86400000);
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    const hours = isWeekend ? ["11:00", "17:00"] : ["09:30", "13:00", "18:30"];
    const dateStr = d.toISOString().slice(0, 10);
    for (const h of hours) {
      const slot = `${dateStr}T${h}`;
      if (!used.has(slot)) return slot;
    }
  }
  return new Date(now.getTime() + 86400000).toISOString().slice(0, 16);
}

export async function renderSlideshowMp4(item, outputDir) {
  fs.mkdirSync(outputDir, { recursive: true });
  const slides = JSON.parse(item.slides_json || "[]");
  if (!slides.length) throw new Error("No slides to render");

  const outPath = path.join(outputDir, `opencatch-card-${item.id}.mp4`);
  const tmpDir = path.join(outputDir, `tmp-${item.id}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  // Render crisp 1080x1920 PNG slides via Python Pillow -> FFmpeg H.264/AAC MP4 (zero FastLane fees!)
  const pyScript = `
import json, sys, os
from PIL import Image, ImageDraw, ImageFont

slides = json.loads(sys.argv[1])
angle = sys.argv[2]
out_dir = sys.argv[3]

def pick_font(size, bold=False):
    cands = [
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf" if bold else "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    ]
    for c in cands:
        if os.path.exists(c):
            try: return ImageFont.truetype(c, size)
            except Exception: pass
    return ImageFont.load_default()

def wrap(text, max_chars, max_lines):
    words = str(text or "").split()
    lines, cur = [], ""
    for w in words:
        if len((cur + " " + w).strip()) > max_chars:
            if cur: lines.append(cur)
            cur = w
        else:
            cur = (cur + " " + w).strip()
    if cur: lines.append(cur)
    return lines[:max_lines]

f_tag = pick_font(28, True)
f_head = pick_font(74, True)
f_sub = pick_font(42, False)
f_foot = pick_font(30, True)

for i, s in enumerate(slides):
    bg = s.get("bg") or "#0f172a"
    acc = s.get("accent") or "#10b981"
    img = Image.new("RGB", (1080, 1920), bg)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([84, 280, 996, 292], radius=6, fill=acc)
    d.text((84, 340), str(angle or "OpenCatch").upper(), font=f_tag, fill=acc)
    y = 440
    for ln in wrap(s.get("headline", ""), 20, 5):
        d.text((84, y), ln, font=f_head, fill="#ffffff")
        y += 96
    y = max(y + 60, 940)
    for ln in wrap(s.get("subtext", ""), 32, 6):
        d.text((84, y), ln, font=f_sub, fill="#cbd5e1")
        y += 62
    d.text((84, 1760), f"Slide {i+1} / {len(slides)}", font=f_foot, fill=acc)
    d.text((820, 1760), "OpenCatch", font=f_foot, fill="#64748b")
    img.save(os.path.join(out_dir, f"slide-{i}.png"))
`;

  const safeHex = (v, fallback) => (/^#[0-9a-f]{3,8}$/i.test(String(v || "")) ? String(v) : fallback);
  const safeSlides = slides.slice(0, 20).map(s => ({
    ...s,
    bg: safeHex(s.bg, "#0f172a"),
    accent: safeHex(s.accent, "#10b981")
  }));

  try {
    await Promise.all([
      execFileAsync("ffmpeg", ["-version"], { timeout: 4000 }),
      execFileAsync("python3", ["-c", "import PIL"], { timeout: 4000 })
    ]);
  } catch {
    throw Object.assign(new Error("Local FFmpeg, Python 3, and Pillow are required for MP4 rendering (unavailable on serverless)."), { statusCode: 501 });
  }

  try {
    await execFileAsync("python3", ["-c", pyScript, JSON.stringify(safeSlides), item.angle || "OpenCatch", tmpDir], { timeout: 20000 });

    const segmentPaths = [];
    for (let i = 0; i < safeSlides.length; i++) {
      const pngPath = path.join(tmpDir, `slide-${i}.png`);
      const segPath = path.join(tmpDir, `slide-${i}.mp4`);
      await execFileAsync("ffmpeg", [
        "-y",
        "-loop", "1", "-i", pngPath,
        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
        "-t", "2.8",
        "-r", "30",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast",
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart",
        segPath
      ], { timeout: 25000 });
      segmentPaths.push(segPath);
    }

    const listFile = path.join(tmpDir, "concat.txt");
    fs.writeFileSync(listFile, segmentPaths.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"));

    await execFileAsync("ffmpeg", [
      "-y",
      "-f", "concat", "-safe", "0", "-i", listFile,
      "-c", "copy",
      "-movflags", "+faststart",
      outPath
    ], { timeout: 25000 });

    return outPath;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
