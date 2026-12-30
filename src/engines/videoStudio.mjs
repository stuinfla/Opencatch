import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { assertPublicUrl } from "./safeFetch.mjs";

const execFileAsync = promisify(execFile);

async function checkBinary(bin, args = ["-version"]) {
  try {
    await execFileAsync(bin, args, { timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

async function probeDurationSec(filePath) {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1", filePath
    ], { timeout: 8000 });
    const d = parseFloat(stdout.trim());
    return Number.isFinite(d) && d > 0.2 ? Number((d + 0.25).toFixed(2)) : 3.2;
  } catch {
    return 3.2;
  }
}

/**
 * Narrated Founder Video Studio:
 * - Captures a live Playwright screenshot of the project's website (when Chrome/Playwright is available)
 * - Generates per-scene voiceover (optional ElevenLabs cloned voice via env, local macOS `say`, or 48kHz silent bed)
 * - Locks each scene's video duration to exact ffprobe audio duration (0.00s drift, loudnorm audio)
 * - Composites 1080x1920 vertical frames with burned-in captions + scannable UTM-tracked QR code end card
 */
export async function renderFounderWalkthroughMp4(project, options = {}, outputDir) {
  const [hasFfmpeg, hasFfprobe, hasPythonDeps] = await Promise.all([
    checkBinary("ffmpeg", ["-version"]),
    checkBinary("ffprobe", ["-version"]),
    checkBinary("python3", ["-c", "import PIL, qrcode"])
  ]);
  if (!hasFfmpeg || !hasFfprobe || !hasPythonDeps) {
    throw Object.assign(
      new Error("Local FFmpeg, ffprobe, Python 3, Pillow, and qrcode are required for MP4 rendering (unavailable on serverless; run locally or in Docker/Railway)."),
      { statusCode: 501 }
    );
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const stamp = Date.now().toString(36);
  const outPath = path.join(outputDir, `opencatch-founder-${project.slug}-${stamp}.mp4`);
  const tmpDir = path.join(outputDir, `tmp-founder-${stamp}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const qrTarget = new URL(project.url);
  qrTarget.searchParams.set("utm_source", "video_qr");
  qrTarget.searchParams.set("utm_medium", "video");
  const qrUrl = qrTarget.toString();

  const rawScenes = Array.isArray(options.scenes) && options.scenes.length ? options.scenes.slice(0, 6) : [
    {
      kicker: "THE PROBLEM",
      headline: `Why ${project.name} exists`,
      caption: String(options.hook || `Stop wasting hours doing this manually — here is the faster, verifiable way.`).slice(0, 180),
      narration: String(options.narration1 || `Most teams waste hours every week doing this by hand. Here is how ${project.name} solves it cleanly.`).slice(0, 320)
    },
    {
      kicker: "LIVE PRODUCT",
      headline: `Inside ${project.name}`,
      caption: `Live view of ${project.url.replace(/^https?:\/\//, "")}`,
      narration: String(options.narration2 || `Everything runs from one clean screen with live proof you can verify immediately.`).slice(0, 320),
      useLiveCapture: true
    },
    {
      kicker: "TRY IT NOW",
      headline: `Scan or visit ${project.name}`,
      caption: project.url.replace(/^https?:\/\//, ""),
      narration: String(options.narration3 || `Scan the QR code or visit ${project.name} today to see it live.`).slice(0, 320),
      isQrCard: true
    }
  ];

  const scenes = rawScenes.map(s => ({
    kicker: String(s.kicker || "OPENCATCH").slice(0, 32),
    headline: String(s.headline || project.name).slice(0, 80),
    caption: String(s.caption || "").slice(0, 180),
    narration: String(s.narration || s.caption || project.name).slice(0, 320),
    useLiveCapture: Boolean(s.useLiveCapture),
    isQrCard: Boolean(s.isQrCard)
  }));

  try {
    const liveShotPath = path.join(tmpDir, "live-site.png");
    let hasLiveShot = false;
    let captureWarning = "";
    if (options.captureLive !== false) {
      const cap = await tryCaptureLiveWebsite(project.url, liveShotPath);
      hasLiveShot = cap.ok;
      if (!cap.ok) captureWarning = cap.reason || "Live capture unavailable";
    }

    const pyScript = `
import json, sys, os
from PIL import Image, ImageDraw, ImageFont
import qrcode

scenes = json.loads(sys.argv[1])
qr_url = sys.argv[2]
proj_name = sys.argv[3]
live_shot = sys.argv[4]
out_dir = sys.argv[5]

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

f_kick = pick_font(30, True)
f_head = pick_font(64, True)
f_cap = pick_font(40, False)
f_foot = pick_font(28, True)

for i, sc in enumerate(scenes):
    img = Image.new("RGB", (1080, 1920), "#070c18")
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([76, 130, 1004, 142], radius=6, fill="#10b981")
    d.text((76, 175), str(sc.get("kicker", "OPENCATCH")).upper(), font=f_kick, fill="#10b981")
    y = 240
    for ln in wrap(sc.get("headline", proj_name), 22, 3):
        d.text((76, y), ln, font=f_head, fill="#ffffff")
        y += 80

    content_top = max(y + 44, 560)
    if sc.get("useLiveCapture") and live_shot and os.path.exists(live_shot):
        shot = Image.open(live_shot).convert("RGB")
        shot.thumbnail((928, 660))
        bx = (1080 - shot.width) // 2
        by = content_top
        d.rounded_rectangle([bx - 8, by - 8, bx + shot.width + 8, by + shot.height + 8], radius=16, outline="#38bdf8", width=4)
        img.paste(shot, (bx, by))
        cap_y = by + shot.height + 56
    elif sc.get("isQrCard"):
        qr = qrcode.QRCode(box_size=14, border=2)
        qr.add_data(qr_url)
        qr.make(fit=True)
        qimg = qr.make_image(fill_color="#050811", back_color="#ffffff").convert("RGB").resize((440, 440), Image.NEAREST)
        qx = (1080 - 440) // 2
        qy = content_top
        d.rounded_rectangle([qx - 18, qy - 18, qx + 458, qy + 458], radius=24, fill="#ffffff")
        img.paste(qimg, (qx, qy))
        cap_y = qy + 500
    else:
        cap_y = 660

    cap_lines = wrap(sc.get("caption", ""), 32, 4)
    d.rounded_rectangle([64, cap_y - 24, 1016, cap_y + len(cap_lines) * 56 + 34], radius=16, fill="#111827", outline="#243046", width=2)
    cy = cap_y
    for ln in cap_lines:
        d.text((92, cy), ln, font=f_cap, fill="#f1f5f9")
        cy += 56

    d.text((76, 1780), f"{proj_name}  ·  Scene {i+1}/{len(scenes)}", font=f_foot, fill="#38bdf8")
    d.text((1004 - 240, 1780), "OpenCatch v3.0", font=f_foot, fill="#64748b")
    img.save(os.path.join(out_dir, f"scene-{i}.png"))
`;

    await execFileAsync("python3", ["-c", pyScript, JSON.stringify(scenes), qrUrl, project.name, hasLiveShot ? liveShotPath : "", tmpDir], { timeout: 25000 });

    const segPaths = [];
    let voiceEngine = "silent-48khz";
    const voiceMode = options.voice || "auto";

    for (let i = 0; i < scenes.length; i++) {
      const pngPath = path.join(tmpDir, `scene-${i}.png`);
      const segPath = path.join(tmpDir, `scene-${i}.mp4`);
      let audioPath = "";

      if ((voiceMode === "auto" || voiceMode === "elevenlabs") && process.env.ELEVENLABS_API_KEY && process.env.STUART_ELEVENLABS_VOICE_ID) {
        const mp3Path = path.join(tmpDir, `scene-${i}.mp3`);
        const ok = await synthesizeElevenLabs(scenes[i].narration, mp3Path);
        if (ok) { audioPath = mp3Path; voiceEngine = "elevenlabs-cloned"; }
      }

      if (!audioPath && voiceMode !== "none" && process.platform === "darwin" && fs.existsSync("/usr/bin/say")) {
        const aiffPath = path.join(tmpDir, `scene-${i}.aiff`);
        try {
          await execFileAsync("/usr/bin/say", ["-o", aiffPath, scenes[i].narration], { timeout: 15000 });
          if (fs.existsSync(aiffPath) && fs.statSync(aiffPath).size > 1000) {
            audioPath = aiffPath;
            voiceEngine = "macos-local-tts";
          }
        } catch {}
      }

      if (audioPath) {
        const exactDur = await probeDurationSec(audioPath);
        await execFileAsync("ffmpeg", [
          "-y",
          "-loop", "1", "-t", String(exactDur), "-i", pngPath,
          "-i", audioPath,
          "-af", "apad,loudnorm=I=-16:TP=-1.5:LRA=11",
          "-t", String(exactDur),
          "-r", "30",
          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast",
          "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "128k",
          "-movflags", "+faststart",
          segPath
        ], { timeout: 30000 });
      } else {
        await execFileAsync("ffmpeg", [
          "-y",
          "-loop", "1", "-t", "3.0", "-i", pngPath,
          "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
          "-t", "3.0",
          "-r", "30",
          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast",
          "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "128k",
          "-movflags", "+faststart",
          segPath
        ], { timeout: 30000 });
      }
      segPaths.push(segPath);
    }

    const listFile = path.join(tmpDir, "concat.txt");
    fs.writeFileSync(listFile, segPaths.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"));

    await execFileAsync("ffmpeg", [
      "-y",
      "-f", "concat", "-safe", "0", "-i", listFile,
      "-c", "copy",
      "-movflags", "+faststart",
      outPath
    ], { timeout: 30000 });

    // Prune ONLY oldest founder renders beyond 40 files (never delete contentDeck opencatch-card-*.mp4!)
    try {
      const mp4s = fs.readdirSync(outputDir).filter(f => f.startsWith("opencatch-founder-") && f.endsWith(".mp4")).map(f => ({ f, m: fs.statSync(path.join(outputDir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
      for (const old of mp4s.slice(40)) fs.unlinkSync(path.join(outputDir, old.f));
    } catch {}

    return {
      outPath,
      filename: path.basename(outPath),
      hasLiveShot,
      captureWarning,
      hasQrEndCard: true,
      qrUrl,
      voiceEngine,
      scenesCount: scenes.length
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function synthesizeElevenLabs(text, destMp3) {
  try {
    const voiceId = process.env.STUART_ELEVENLABS_VOICE_ID;
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: "POST",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000) return false;
    fs.writeFileSync(destMp3, buf);
    return true;
  } catch {
    return false;
  }
}

async function tryCaptureLiveWebsite(url, destPng) {
  try {
    await assertPublicUrl(url);
    let pw;
    try { pw = await import("playwright"); } catch {
      if (process.env.PLAYWRIGHT_PATH && fs.existsSync(process.env.PLAYWRIGHT_PATH)) {
        pw = await import(process.env.PLAYWRIGHT_PATH);
      } else {
        return { ok: false, reason: "Playwright not installed in project (set PLAYWRIGHT_PATH or npm i playwright)" };
      }
    }
    const chromium = pw.chromium || pw.default?.chromium;
    if (!chromium) return { ok: false, reason: "Chromium launcher unavailable" };
    let browser;
    try { browser = await chromium.launch({ channel: "chrome" }); } catch { browser = await chromium.launch(); }
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 12000 });
      await page.waitForTimeout(800);
      await page.screenshot({ path: destPng });
      return { ok: fs.existsSync(destPng) };
    } finally {
      await browser.close();
    }
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}
