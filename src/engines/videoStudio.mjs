import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { assertPublicUrl } from "./safeFetch.mjs";
import { getSecret } from "./localSecrets.mjs";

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

function wordErrorRateAccuracy(expected, actual) {
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const ref = norm(expected);
  const hyp = norm(actual);
  if (!ref.length) return 100;
  // Standard Levenshtein edit distance on word sequences (penalizes substitutions, insertions, deletions & order errors)
  const m = ref.length;
  const n = hyp.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  const wer = prev[n] / m;
  return Math.max(0, Math.min(100, Math.round((1 - wer) * 100)));
}

async function runWhisperQa(mp4Path, expectedScript, tmpDir, language = "English") {
  if (process.env.OPENCATCH_SKIP_WHISPER_QA === "1") {
    return { ran: false, reason: "skipped by env", transcript: "", word_accuracy_pct: null, passed: null };
  }
  const hasWhisper = await checkBinary("whisper", ["--help"]);
  if (!hasWhisper) {
    return { ran: false, reason: "whisper CLI not installed on this host", transcript: "", word_accuracy_pct: null, passed: null };
  }
  try {
    const outDir = path.join(tmpDir, "whisper");
    fs.mkdirSync(outDir, { recursive: true });
    const isEnglish = !language || /^english$/i.test(language);
    await execFileAsync("whisper", [
      mp4Path,
      "--model", isEnglish ? "tiny.en" : "tiny",
      "--output_format", "txt",
      "--output_dir", outDir,
      "--fp16", "False"
    ], { timeout: 60000 });
    const txtFile = path.join(outDir, `${path.basename(mp4Path, path.extname(mp4Path))}.txt`);
    const transcript = fs.existsSync(txtFile) ? fs.readFileSync(txtFile, "utf8").trim() : "";
    const acc = wordErrorRateAccuracy(expectedScript, transcript);
    return { ran: true, transcript, word_accuracy_pct: acc, passed: acc >= 75 };
  } catch (err) {
    return { ran: false, reason: err.message, transcript: "", word_accuracy_pct: null, passed: null };
  }
}

/**
 * Narrated Founder Video Studio:
 * - Captures a live Playwright screenshot of the project's website with SSRF route interception
 * - Generates per-scene voiceover (ElevenLabs cloned voice via env/local secrets, local macOS `say`, or 48kHz silent bed)
 * - Locks each scene's video duration to exact ffprobe audio duration (0.00s drift, loudnorm audio)
 * - Runs automated Whisper back-transcription QA on the rendered MP4 when whisper CLI is available
 * - Composites 1080x1920 vertical frames with burned-in captions + crisp Image.NEAREST UTM-tracked QR end card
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
    kicker: String(s.kicker || project.name || "LIVE").toUpperCase().slice(0, 32),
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
    img.save(os.path.join(out_dir, f"scene-{i}.png"))
`;

    await execFileAsync("python3", ["-c", pyScript, JSON.stringify(scenes), qrUrl, project.name, hasLiveShot ? liveShotPath : "", tmpDir], { timeout: 25000 });

    const segPaths = [];
    let voiceEngine = "silent-48khz";
    let voiceWarning = "";
    const voiceMode = options.voice || "auto";
    const elKey = getSecret("ELEVENLABS_API_KEY");
    const elVoiceId = getSecret("STUART_ELEVENLABS_VOICE_ID");

    if (voiceMode === "elevenlabs" && (!elKey || !elVoiceId)) {
      voiceWarning = "ElevenLabs requested but ELEVENLABS_API_KEY / STUART_ELEVENLABS_VOICE_ID not configured — falling back to local TTS.";
    }

    // Lock ONE consistent voice engine across ALL scenes (never mix ElevenLabs scene 1 + macOS say scene 2!)
    let sceneAudioPaths = [];
    if ((voiceMode === "auto" || voiceMode === "elevenlabs") && elKey && elVoiceId) {
      let allOk = true;
      for (let i = 0; i < scenes.length; i++) {
        const mp3Path = path.join(tmpDir, `scene-${i}.mp3`);
        const res = await synthesizeElevenLabs(scenes[i].narration, mp3Path, elKey, elVoiceId);
        if (res.ok) {
          sceneAudioPaths.push(mp3Path);
        } else {
          voiceWarning = `ElevenLabs API error on scene ${i + 1} (${res.reason}) — switched all scenes to local TTS for voice consistency.`;
          allOk = false;
          sceneAudioPaths = [];
          break;
        }
      }
      if (allOk && sceneAudioPaths.length === scenes.length) voiceEngine = "elevenlabs-cloned";
    }

    if (!sceneAudioPaths.length && voiceMode !== "none" && process.platform === "darwin" && fs.existsSync("/usr/bin/say")) {
      for (let i = 0; i < scenes.length; i++) {
        const aiffPath = path.join(tmpDir, `scene-${i}.aiff`);
        try {
          await execFileAsync("/usr/bin/say", ["-o", aiffPath, scenes[i].narration], { timeout: 15000 });
          if (fs.existsSync(aiffPath) && fs.statSync(aiffPath).size > 1000) {
            sceneAudioPaths.push(aiffPath);
          }
        } catch {}
      }
      if (sceneAudioPaths.length === scenes.length) voiceEngine = "macos-local-tts";
      else sceneAudioPaths = [];
    }

    for (let i = 0; i < scenes.length; i++) {
      const pngPath = path.join(tmpDir, `scene-${i}.png`);
      const segPath = path.join(tmpDir, `scene-${i}.mp4`);
      const audioPath = sceneAudioPaths[i] || "";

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

    const totalDurationSec = await probeDurationSec(outPath);
    const whisperQa = voiceEngine !== "silent-48khz" && options.runWhisperQa !== false
      ? await runWhisperQa(outPath, scenes.map(s => s.narration).join(" "), tmpDir, project.language)
      : { ran: false, reason: voiceEngine === "silent-48khz" ? "silent track" : "disabled", transcript: "", word_accuracy_pct: null, passed: null };

    // Prune ONLY oldest founder renders beyond 40 files (never delete contentDeck opencatch-card-*.mp4!)
    try {
      const mp4s = fs.readdirSync(outputDir).filter(f => f.startsWith("opencatch-founder-") && f.endsWith(".mp4")).map(f => ({ f, m: fs.statSync(path.join(outputDir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
      for (const old of mp4s.slice(40)) fs.unlinkSync(path.join(outputDir, old.f));
    } catch {}

    return {
      outPath,
      filename: path.basename(outPath),
      durationSec: Number((totalDurationSec - 0.25).toFixed(2)),
      hasLiveShot,
      captureMode: hasLiveShot ? "live-playwright-capture" : "rendered-cards",
      captureWarning,
      hasQrEndCard: true,
      qrUrl,
      voiceMode,
      voiceEngine,
      voiceWarning,
      whisperQa,
      scenesCount: scenes.length,
      scenes
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function synthesizeElevenLabs(text, destMp3, apiKey, voiceId) {
  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
      signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000) return { ok: false, reason: "empty audio buffer" };
    fs.writeFileSync(destMp3, buf);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

async function tryCaptureLiveWebsite(url, destPng) {
  try {
    await assertPublicUrl(url);
    let pw;
    try { pw = await import("playwright"); } catch {
      const globalPath = "/Users/stuartkerr/.npm-global/lib/node_modules/playwright/index.js";
      const customPath = process.env.PLAYWRIGHT_PATH || (fs.existsSync(globalPath) ? globalPath : "");
      if (customPath && fs.existsSync(customPath)) {
        pw = await import(customPath);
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
      // SSRF guard on ALL Chromium navigations, redirects, and subrequests
      await page.route("**/*", async (route) => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:") || reqUrl.startsWith("about:")) {
          return route.continue();
        }
        try {
          await assertPublicUrl(reqUrl);
          return route.continue();
        } catch {
          return route.abort("blockedbyclient");
        }
      });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 14000 });
      await page.waitForTimeout(1000);
      await page.screenshot({ path: destPng });
      return { ok: fs.existsSync(destPng) };
    } finally {
      await browser.close();
    }
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}
