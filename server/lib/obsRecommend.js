function has(str, needle) {
  return String(str || "").toLowerCase().includes(String(needle || "").toLowerCase());
}

function getGpuName(sys) {
  const gpus = Array.isArray(sys?.gpus) ? sys.gpus : Array.isArray(sys?.gpu) ? sys.gpu : [];
  const names = gpus.map((g) => g?.name).filter(Boolean);
  return names.join(" / ");
}

function getEncoder(sys) {
  const gpuName = getGpuName(sys);
  if (has(gpuName, "nvidia") || has(gpuName, "geforce")) return "nvenc";
  if (has(gpuName, "amd") || has(gpuName, "radeon")) return "amf";
  if (has(gpuName, "intel")) return "qsv";
  return "x264";
}

function estimatePressure(sys, game) {
  // Honest, simple heuristic (Steam requirements are often messy text).
  let score = 0;
  const ram = Number(sys?.memory?.totalGB || 0);
  if (ram && ram < 16) score += 2;
  if (ram && ram < 12) score += 3;

  const cpuCores = Number(sys?.cpu?.cores || 0);
  if (cpuCores && cpuCores < 6) score += 2;

  const vram = Math.max(0, ...(Array.isArray(sys?.gpus) ? sys.gpus : []).map((g) => Number(g?.vramGB || 0)));
  if (vram && vram < 6) score += 2;
  if (vram && vram < 4) score += 3;

  if (score >= 6) return "high";
  if (score >= 3) return "medium";
  return "low";
}

function pickResolution(pref, pressure, platform) {
  // Twitch 936p is a good "looks better than 720p" sweet spot with less pain than 1080p on weaker rigs.
  if (pref === "high" && pressure === "low") return { width: 1920, height: 1080 };
  if (pref === "low") return { width: 1280, height: 720 };
  if (pressure === "high") return { width: 1280, height: 720 };
  return { width: 1664, height: 936 };
}

function platformCaps(platform) {
  const p = String(platform || "").toLowerCase();
  if (p === "twitch") return { maxKbps: 6000, suggested: 5500 };
  if (p === "kick") return { maxKbps: 8000, suggested: 6000 };
  if (p === "youtube") return { maxKbps: 12000, suggested: 8000 };
  return { maxKbps: 8000, suggested: 6000 };
}

function pickBitrateKbps({ platform, res, fps, qualityPreference, pressure, net }) {
  const caps = platformCaps(platform);

  // Base target bitrate (pre-network clamp)
  let target = caps.suggested;

  const pixels = (Number(res?.width || 0) * Number(res?.height || 0)) || 0;
  if (pixels <= 1280 * 720) target = Math.min(target, 4500);
  if (pixels <= 1664 * 936) target = Math.min(target, 6000);
  if (pixels >= 1920 * 1080) target = Math.min(target, caps.maxKbps);

  if (Number(fps) === 30) target = Math.floor(target * 0.85);
  if (qualityPreference === "low") target = Math.floor(target * 0.80);
  if (pressure === "high") target = Math.floor(target * 0.80);

  target = Math.min(target, caps.maxKbps);

  // Network clamp: keep headroom so your stream doesn't die when upload spikes.
  const up = Number(net?.uploadMbps || 0);
  const type = String(net?.type || "").toLowerCase();
  if (up > 0) {
    const uploadKbps = up * 1000;
    const headroom = type === "wifi" ? 0.55 : 0.70;
    const safeKbps = Math.floor(uploadKbps * headroom);
    target = Math.min(target, safeKbps);

    // Never go below 1500 unless upload is truly tiny.
    if (safeKbps > 0) target = Math.max(1500, target);
  }

  return target;
}

function advancedForEncoder(encoder) {
  const e = String(encoder || "").toLowerCase();
  if (e === "nvenc") {
    return { profile: "high", bframes: 2, psychoVisualTuning: true, lookAhead: false };
  }
  if (e === "amf") {
    return { profile: "high", bframes: 2 };
  }
  if (e === "qsv") {
    return { profile: "high", bframes: 2 };
  }
  // x264
  return { profile: "high", tune: "none" };
}

/**
 * @param {object} sys system scan output
 * @param {object} game game requirements object (from Steam scrape)
 * @param {object} preferences user profile choices
 * @param {object} net optional network info {type, uploadMbps, ...}
 */
export function recommendObsSettings(sys, game, preferences, net = null) {
  const platform = preferences?.platform || "twitch";
  const pressure = estimatePressure(sys, game);
  const res = pickResolution(preferences?.qualityPreference, pressure, platform);
  const fps = pressure === "high" ? 30 : 60;

  const encoder = getEncoder(sys);

  const bitrateKbps = pickBitrateKbps({
    platform,
    res,
    fps,
    qualityPreference: preferences?.qualityPreference || "balanced",
    pressure,
    net,
  });

  const notes = [];
  notes.push(`Encoder: ${encoder === "x264" ? "x264 (no hardware encoder detected)" : encoder.toUpperCase()} detected`);
  notes.push(`System pressure estimate: ${pressure}`);
  notes.push(`Platform: ${platform}`);
  notes.push(`Game: ${game?.title || "—"}`);

  if (net?.source && (net?.uploadMbps || net?.downloadMbps)) {
    const u = net?.uploadMbps ? `${net.uploadMbps} Mbps` : "—";
    const t = net?.type ? String(net.type) : "unknown";
    notes.push(`Network: ${t} — upload ~${u} (source: ${net.source})`);
    notes.push(`Bitrate is clamped below your upload to keep headroom (Wi‑Fi gets extra headroom).`);
  } else {
    notes.push("Network: no speed test results — bitrate is a default estimate.");
  }

  // Preset: safer by default
  const preset =
    encoder === "x264"
      ? pressure === "low"
        ? "veryfast"
        : "superfast"
      : pressure === "high"
        ? "quality"
        : "quality";

  return {
    obs: {
      video: {
        baseCanvas: { width: 1920, height: 1080 },
        outputScaled: res,
        downscaleFilter: res.width >= 1664 ? "Lanczos (36 samples)" : "Bicubic (16 samples)",
        fps,
      },
      output: {
        encoder,
        rateControl: "CBR",
        bitrateKbps,
        keyframeIntervalSec: 2,
        preset,
        advanced: advancedForEncoder(encoder),
      },
      audio: {
        sampleRate: 48000,
        channels: "stereo",
        trackBitrateKbps: 160,
      },
    },
    notes,
  };
}
