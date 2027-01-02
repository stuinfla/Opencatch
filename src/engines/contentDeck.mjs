import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { getSonaWeights } from "./rvfIntelligence.mjs";
import { scoreContentViralGate, upgradeCardTo95 } from "./viralGate.mjs";

const execFileAsync = promisify(execFile);

const RENTALWATCH_DECK = [
  {
    angle: "Hidden Exposure",
    format: "slideshow",
    hook: "Your NYC building thinks it banned Airbnbs. Meanwhile units are listed tonight.",
    slides: [
      { bg: "#0f172a", accent: "#ef4444", headline: "Your building thinks it banned Airbnbs.", subtext: "Unauthorized short-term listings hide on Vrbo, Furnished Finder, and Craigslist every week." },
      { bg: "#111827", accent: "#f59e0b", headline: "Why manual checks miss 80% of them", subtext: "Boards only check Airbnb once a quarter — while hosts cycle photos across 26 different rental sites." },
      { bg: "#0f172a", accent: "#38bdf8", headline: "What one illegal sublet puts at risk", subtext: "NYC Local Law 18 fines up to $5,000, uninsured stranger foot traffic, and security liability." },
      { bg: "#064e3b", accent: "#34d399", headline: "Automated weekly proof for your board", subtext: "RentalWatch NYC checks 26 sites + the NYC Prohibited Buildings List every week → rentalwatchnyc.com" }
    ],
    caption: "Most NYC co-op and condo boards assume their house rules stop short-term rentals. In reality, unauthorized listings rotate across 26 platforms every week.\n\nSee if your building is protected on the NYC Prohibited Buildings List → rentalwatchnyc.com/managers",
    hashtags: "#nycrealestate #nyccoop #nyccondo #propertymanagement #locallaw18"
  },
  {
    angle: "Prohibited List Gap",
    format: "slideshow",
    hook: "Is your Manhattan building actually on NYC's Prohibited Buildings List?",
    slides: [
      { bg: "#0f172a", accent: "#f59e0b", headline: "Check NYC's Prohibited Buildings List.", subtext: "Hundreds of Manhattan co-ops and condos still aren't registered — leaving them open to short-term registration." },
      { bg: "#111827", accent: "#38bdf8", headline: "Why management companies miss this", subtext: "OSE registration status isn't inside BuildingLink or Yardi — unless someone checks the city database directly." },
      { bg: "#0f172a", accent: "#10b981", headline: "Look up your portfolio in 10 seconds", subtext: "See which of your buildings are listed vs. exposed — and get weekly dated evidence if a unit pops up." },
      { bg: "#064e3b", accent: "#34d399", headline: "Protect your building for $390/yr", subtext: "Check your building status free at rentalwatchnyc.com/managers" }
    ],
    caption: "Hundreds of Manhattan co-ops and condos prohibit short-term rentals in their bylaws — but never got added to NYC's official Prohibited Buildings List.\n\nLook up your building in 10 seconds → rentalwatchnyc.com/managers",
    hashtags: "#nycpropertymanagement #nyccoop #locallaw18 #manhattanrealestate #rentalwatchnyc"
  },
  {
    angle: "Board Evidence",
    format: "video",
    hook: "How NYC boards prove an unauthorized sublet without hiring a $5,000 investigator.",
    slides: [
      { bg: "#0f172a", accent: "#38bdf8", headline: "You suspect a unit is subletting illegally.", subtext: "By the time your board sends a letter, the host deletes the listing and denies everything." },
      { bg: "#111827", accent: "#f59e0b", headline: "Without dated proof, legal counsel can't act", subtext: "Co-op attorneys need timestamped captures, listing URLs, and cross-platform history." },
      { bg: "#0f172a", accent: "#10b981", headline: "Weekly timestamped monitoring across 26 sites", subtext: "RentalWatch NYC sends your manager a clean, dated weekly record every Monday." },
      { bg: "#064e3b", accent: "#34d399", headline: "See a sample weekly board report", subtext: "View a live sample record at rentalwatchnyc.com/sample" }
    ],
    caption: "Suspicion doesn't hold up in a co-op board hearing. Dated, cross-platform evidence does.\n\nSee a sample weekly monitoring record → rentalwatchnyc.com/sample",
    hashtags: "#nyccoopboard #propertymanager #nyccondo #shorttermrentals #rentalwatchnyc"
  },
  {
    angle: "Cost Comparison",
    format: "slideshow",
    hook: "One NYC Local Law 18 violation: up to $5,000. Weekly monitoring all year: $390.",
    slides: [
      { bg: "#0f172a", accent: "#ef4444", headline: "One illegal listing can cost $5,000.", subtext: "Plus legal fees, insurance underwriting flags, and angry shareholders." },
      { bg: "#111827", accent: "#f59e0b", headline: "Manual checks cost staff hours every month", subtext: "No resident manager has time to search Airbnb, Vrbo, Furnished Finder, and 23 other sites weekly." },
      { bg: "#0f172a", accent: "#10b981", headline: "Automated weekly checks: $390–$990/yr", subtext: "Less than $1/unit/month for complete peace of mind across your entire building." },
      { bg: "#064e3b", accent: "#34d399", headline: "Secure your building today", subtext: "See pricing & sample report → rentalwatchnyc.com" }
    ],
    caption: "Why pay lawyers thousands after an unauthorized rental causes a security incident when weekly building monitoring across 26 sites costs $390/yr?\n\nDetails & sample report → rentalwatchnyc.com",
    hashtags: "#nycrealestate #propertymanagement #coopboard #condoboard #rentalwatchnyc"
  },
  {
    angle: "Beyond Airbnb",
    format: "slideshow",
    hook: "Banned Airbnb? Hosts just moved to Furnished Finder, Vrbo, and Blueground.",
    slides: [
      { bg: "#0f172a", accent: "#38bdf8", headline: "Airbnb is only 1 of 26 rental sites.", subtext: "After Local Law 18 cracked down on Airbnb, unauthorized NYC hosts spread to 25 other platforms." },
      { bg: "#111827", accent: "#f59e0b", headline: "Where unauthorized sublets hide today", subtext: "Furnished Finder, Vrbo, Leasebreak, Craigslist, StreetEasy, Facebook Marketplace, and niche sites." },
      { bg: "#0f172a", accent: "#10b981", headline: "Catch listings before guests arrive at your lobby", subtext: "RentalWatch NYC scans all 26 platforms weekly for your exact address and alerts your manager." },
      { bg: "#064e3b", accent: "#34d399", headline: "Check your building now", subtext: "rentalwatchnyc.com" }
    ],
    caption: "Checking Airbnb alone doesn't protect an NYC building anymore. Unauthorized sublets now hide across Furnished Finder, Vrbo, Leasebreak, and 20+ other sites.\n\nSee all 26 monitored sites → rentalwatchnyc.com",
    hashtags: "#nyccoop #nyccondo #locallaw18 #buildingmanagement #rentalwatchnyc"
  }
];

const APPEALARMOR_DECK = [
  {
    angle: "Denial Reality",
    format: "slideshow",
    hook: "Your health insurer denied your claim hoping you'll just give up and pay it.",
    slides: [
      { bg: "#0f172a", accent: "#ef4444", headline: "Your insurer denied your claim.", subtext: "Health insurers deny ~1 in 5 claims — because fewer than 1% of patients ever file a formal appeal." },
      { bg: "#111827", accent: "#f59e0b", headline: "Here's what they don't advertise", subtext: "When patients actually submit a proper medical-necessity appeal, over half of denials get overturned." },
      { bg: "#0f172a", accent: "#38bdf8", headline: "You don't need a $500/hr lawyer to appeal", subtext: "Upload or paste your denial letter and AppealArmor drafts a tailored, law-cited appeal letter for free." },
      { bg: "#064e3b", accent: "#34d399", headline: "Generate your free appeal letter in 60s", subtext: "Fight back at appealarmor.com — 100% free" }
    ],
    caption: "Health insurers count on you being too exhausted to appeal a denied claim. Fewer than 1% of patients appeal — even though a huge share of denials get overturned when challenged properly.\n\nGenerate a free, tailored appeal letter from your denial notice in 60 seconds → appealarmor.com",
    hashtags: "#healthinsurance #claimdenied #medicalbills #patientadvocacy #appealarmor"
  },
  {
    angle: "Denied MRI / Procedure",
    format: "video",
    hook: "Insurance denied your MRI, surgery, or prescription as 'not medically necessary'?",
    slides: [
      { bg: "#0f172a", accent: "#ef4444", headline: "'Not medically necessary' is a script.", subtext: "Often triggered automatically by an algorithm or reviewer who never examined you." },
      { bg: "#111827", accent: "#38bdf8", headline: "What forces an insurer to actually re-review", subtext: "Demanding the reviewer's credentials, clinical criteria, and citing your state's external review rights." },
      { bg: "#0f172a", accent: "#10b981", headline: "AppealArmor writes the exact letter for you", subtext: "Tailored to your denial reason, plan type, and state rules — ready to send in under a minute." },
      { bg: "#064e3b", accent: "#34d399", headline: "Don't pay that bill before you appeal", subtext: "Get your free appeal letter → appealarmor.com" }
    ],
    caption: "Got a 'not medically necessary' denial letter? Don't pay a dollar before you send a formal written appeal citing your exact rights and clinical guidelines.\n\nBuild your free appeal letter in 60 seconds → appealarmor.com",
    hashtags: "#healthinsurance #medicaldebt #insuranceappeal #healthcare #appealarmor"
  },
  {
    angle: "3 Magic Demands",
    format: "slideshow",
    hook: "3 things to demand in every health insurance appeal letter (save this).",
    slides: [
      { bg: "#0f172a", accent: "#38bdf8", headline: "1. Demand the exact clinical criteria used", subtext: "Under ERISA & ACA rules, your insurer must disclose the specific guideline used to deny you." },
      { bg: "#111827", accent: "#f59e0b", headline: "2. Ask for the reviewing doctor's specialty", subtext: "Denials are frequently signed off by reviewers outside your doctor's specialty." },
      { bg: "#0f172a", accent: "#10b981", headline: "3. Preserve your External Review right", subtext: "An independent board outside your insurer overturns denials at dramatically higher rates." },
      { bg: "#064e3b", accent: "#34d399", headline: "AppealArmor includes all 3 automatically", subtext: "Generate your free letter now → appealarmor.com" }
    ],
    caption: "Save this for the next time an insurance company denies a claim. Including these 3 formal requests changes how your appeal gets routed.\n\nAppealArmor builds them into your letter automatically — 100% free → appealarmor.com",
    hashtags: "#healthinsurance #erisa #patientrights #medicalbills #appealarmor"
  },
  {
    angle: "Prior Auth Denial",
    format: "slideshow",
    hook: "Prior authorization denied? You usually have 180 days — and an expedited option.",
    slides: [
      { bg: "#0f172a", accent: "#f59e0b", headline: "Prior auth denied? Don't panic.", subtext: "Most plans give you 180 days for a standard appeal — and 72 hours for an urgent expedited appeal." },
      { bg: "#111827", accent: "#38bdf8", headline: "Pair your doctor's notes with a formal letter", subtext: "A structured patient appeal + physician letter of medical necessity puts your case on the record." },
      { bg: "#0f172a", accent: "#10b981", headline: "Turn your denial letter into a strong appeal", subtext: "AppealArmor reads your denial details and outputs a clean, ready-to-mail or fax letter." },
      { bg: "#064e3b", accent: "#34d399", headline: "Start your free appeal right now", subtext: "appealarmor.com" }
    ],
    caption: "A prior authorization denial isn't the final word — it's step one. If your care is urgent, you can even request an expedited 72-hour review.\n\nGenerate your free appeal letter → appealarmor.com",
    hashtags: "#priorauthorization #healthinsurance #claimdenied #patientadvocate #appealarmor"
  },
  {
    angle: "Out-of-Network Surprise",
    format: "video",
    hook: "Denied for 'out-of-network' care when no in-network specialist was available?",
    slides: [
      { bg: "#0f172a", accent: "#ef4444", headline: "Hit with an out-of-network denial?", subtext: "If your plan had no timely in-network specialist, you may qualify for a network adequacy exception." },
      { bg: "#111827", accent: "#f59e0b", headline: "Emergency & No Surprises Act protections", subtext: "Federal and state laws bar balance billing in many ER and in-network facility scenarios." },
      { bg: "#0f172a", accent: "#10b981", headline: "Cite the right rules in 60 seconds", subtext: "AppealArmor drafts a sharp, polite, law-grounded appeal letter tailored to your denial." },
      { bg: "#064e3b", accent: "#34d399", headline: "Try AppealArmor free", subtext: "appealarmor.com" }
    ],
    caption: "Out-of-network denials aren't always valid — especially under network adequacy rules and the No Surprises Act.\n\nGenerate a free, tailored appeal letter in 60 seconds → appealarmor.com",
    hashtags: "#nosurprisesact #medicalbills #healthinsurance #claimdenied #appealarmor"
  }
];

function buildGenericBuyerDeck(project) {
  const name = project.name;
  const shortUrl = project.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const story = (project.founder_story || `See how ${name} solves the problem cleanly.`).trim();
  const priceLine = project.pricing ? `Pricing: ${project.pricing}.` : `Get started at ${shortUrl}.`;
  const tagSlug = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return [
    {
      angle: "Customer Problem",
      format: "slideshow",
      hook: `Still handling this manually? Here is how ${name} fixes it in minutes.`,
      slides: [
        { bg: "#0f172a", accent: "#38bdf8", headline: `The real problem ${name} solves`, subtext: story.slice(0, 140) },
        { bg: "#111827", accent: "#f59e0b", headline: "Why the manual way breaks down", subtext: "Manual checking misses critical details, wastes hours, and leaves costly blind spots." },
        { bg: "#0f172a", accent: "#10b981", headline: `How ${name} solves it`, subtext: priceLine.slice(0, 140) },
        { bg: "#064e3b", accent: "#34d399", headline: `See ${name} in action`, subtext: shortUrl }
      ],
      caption: `${story}\n\n${priceLine}\n\nLearn more → ${shortUrl}`,
      hashtags: `#${tagSlug} #customerfirst`
    },
    {
      angle: "Cost of Inaction",
      format: "slideshow",
      hook: `What is doing nothing actually costing you?`,
      slides: [
        { bg: "#0f172a", accent: "#ef4444", headline: "The hidden cost of waiting", subtext: story.slice(0, 140) },
        { bg: "#111827", accent: "#f59e0b", headline: "One mistake costs 10x more than prevention", subtext: "Most teams only act after a surprise bill, penalty, or dispute hits." },
        { bg: "#0f172a", accent: "#10b981", headline: `Put ${name} on guard`, subtext: priceLine.slice(0, 140) },
        { bg: "#064e3b", accent: "#34d399", headline: `Start now at ${shortUrl}`, subtext: shortUrl }
      ],
      caption: `Waiting until a problem blows up always costs more than catching it early.\n\n${story}\n\n→ ${shortUrl}`,
      hashtags: `#${tagSlug} #prevention`
    },
    {
      angle: "Before vs After",
      format: "video",
      hook: `Before ${name} vs. after ${name} (in 60 seconds).`,
      slides: [
        { bg: "#0f172a", accent: "#ef4444", headline: "Before: guessing in the dark", subtext: "Scattered records, manual lookups, and hoping nothing slips through." },
        { bg: "#111827", accent: "#38bdf8", headline: `After: clear proof with ${name}`, subtext: story.slice(0, 140) },
        { bg: "#0f172a", accent: "#10b981", headline: "Built for real-world decisions", subtext: priceLine.slice(0, 140) },
        { bg: "#064e3b", accent: "#34d399", headline: `Try ${name} today`, subtext: shortUrl }
      ],
      caption: `See the difference between guessing and having dated proof in front of you.\n\n→ ${shortUrl}`,
      hashtags: `#${tagSlug} #beforeandafter`
    },
    {
      angle: "3-Step Walkthrough",
      format: "slideshow",
      hook: `How ${name} works in 3 simple steps.`,
      slides: [
        { bg: "#0f172a", accent: "#38bdf8", headline: "Step 1: Enter your details", subtext: `Visit ${shortUrl} — no complicated setup.` },
        { bg: "#111827", accent: "#f59e0b", headline: "Step 2: Get clear, documented output", subtext: story.slice(0, 140) },
        { bg: "#0f172a", accent: "#10b981", headline: "Step 3: Take action with confidence", subtext: priceLine.slice(0, 140) },
        { bg: "#064e3b", accent: "#34d399", headline: `Get started at ${shortUrl}`, subtext: shortUrl }
      ],
      caption: `No bloat, no jargon — just 3 steps to solve the problem.\n\n→ ${shortUrl}`,
      hashtags: `#${tagSlug} #howto`
    },
    {
      angle: "Proof & Transparency",
      format: "video",
      hook: `Why customers switch to ${name} instead of doing it the hard way.`,
      slides: [
        { bg: "#0f172a", accent: "#38bdf8", headline: "Built for the people actually dealing with this", subtext: story.slice(0, 140) },
        { bg: "#111827", accent: "#f59e0b", headline: "Clear, transparent pricing", subtext: priceLine.slice(0, 140) },
        { bg: "#0f172a", accent: "#10b981", headline: "Ready in minutes, not months", subtext: `See real examples live at ${shortUrl}` },
        { bg: "#064e3b", accent: "#34d399", headline: `Visit ${shortUrl}`, subtext: shortUrl }
      ],
      caption: `${story}\n\n${priceLine}\n\n→ ${shortUrl}`,
      hashtags: `#${tagSlug}`
    }
  ];
}

function getDeckTemplatesForProject(project) {
  const sig = `${project.slug || ""} ${project.name || ""} ${project.url || ""}`.toLowerCase();
  if (sig.includes("rentalwatch")) return RENTALWATCH_DECK;
  if (sig.includes("appealarmor")) return APPEALARMOR_DECK;
  return buildGenericBuyerDeck(project);
}

export function generateDailyDeck(db, project, count = 5) {
  const insert = db.prepare(`
    INSERT INTO content_deck (project_id, format, angle, title, hook, slides_json, caption, hashtags, platforms_json, hook_score, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'deck')
  `);

  const templates = getDeckTemplatesForProject(project);
  const sona = getSonaWeights(project.id);
  const ranked = [...templates].sort((a, b) => {
    const wa = sona.angles[a.angle]?.score ?? 0.5;
    const wb = sona.angles[b.angle]?.score ?? 0.5;
    return wb - wa;
  });

  const created = [];
  const slice = ranked.slice(0, Math.min(count, ranked.length));
  slice.forEach((tpl, idx) => {
    const slides = tpl.slides.map((s, i) => ({ idx: i + 1, ...s }));
    let candidate = {
      format: tpl.format,
      angle: tpl.angle,
      title: `${tpl.angle}: ${tpl.hook.slice(0, 52)}`,
      hook: tpl.hook,
      slides,
      slides_json: JSON.stringify(slides),
      caption: tpl.caption,
      hashtags: tpl.hashtags
    };
    let gate = scoreContentViralGate(candidate, project);
    if (!gate.passed) {
      const up = upgradeCardTo95(candidate, project);
      candidate = up.upgraded;
      gate = up.gate;
    }
    const sonaBoost = sona.angles[tpl.angle]?.score ? Math.round((sona.angles[tpl.angle].score - 0.5) * 6) : 0;
    const hookScore = Math.max(gate.minScore, Math.min(99, gate.overallScore + sonaBoost));
    const info = insert.run(
      project.id,
      candidate.format,
      candidate.angle,
      candidate.title,
      candidate.hook,
      candidate.slides_json,
      candidate.caption,
      candidate.hashtags,
      JSON.stringify(["linkedin", "tiktok", "instagram", "youtube"]),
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
brand_label = sys.argv[4] if len(sys.argv) > 4 else ""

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
    d.text((820, 1760), str(brand_label or ""), font=f_foot, fill="#64748b")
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
