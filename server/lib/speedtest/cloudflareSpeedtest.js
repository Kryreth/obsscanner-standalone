import os from "os";
import crypto from "crypto";
import { execFile } from "child_process";

function nowMs() {
  return Number(process.hrtime.bigint() / 1000000n);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function percentile(arr, p) {
  if (!arr?.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  const idx = Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))));
  return a[idx];
}

function mean(arr) {
  if (!arr?.length) return null;
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}

function stdev(arr) {
  if (!arr?.length) return null;
  const m = mean(arr);
  const v = arr.reduce((s, x) => s + (x - m) * (x - m), 0) / arr.length;
  return Math.sqrt(v);
}

function mbpsFrom(bytes, ms) {
  if (!bytes || !ms) return null;
  const bps = (bytes * 8) / (ms / 1000);
  return bps / 1e6;
}

function execPs(cmd) {
  return new Promise((resolve) => {
    execFile(
      "powershell",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd],
      { windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (_err, stdout) => resolve(String(stdout || "").trim())
    );
  });
}

async function detectConnectionType() {
  // Basic cross-platform guess (fallback)
  const nets = os.networkInterfaces?.() || {};
  const upIfaces = Object.entries(nets)
    .filter(([, addrs]) => Array.isArray(addrs) && addrs.some((a) => a && !a.internal))
    .map(([name]) => name);

  const fallbackGuess = () => {
    const joined = upIfaces.join(" ").toLowerCase();
    if (joined.includes("wi-fi") || joined.includes("wifi") || joined.includes("wlan") || joined.includes("wireless")) return "wifi";
    if (joined.includes("ethernet") || joined.includes("eth")) return "ethernet";
    return upIfaces.length ? "unknown" : "offline";
  };

  // Windows: use Get-NetAdapter if possible for a better answer
  if (process.platform === "win32") {
    const ps = `Get-NetAdapter -Physical | Where-Object {$_.Status -eq 'Up'} | Select-Object -First 1 -Property Name,InterfaceDescription | ConvertTo-Json -Compress`;
    const out = await execPs(ps);
    try {
      const j = JSON.parse(out);
      const desc = String(j?.InterfaceDescription || j?.Name || "").toLowerCase();
      if (desc.includes("wi-fi") || desc.includes("wireless") || desc.includes("802.11") || desc.includes("wlan")) return "wifi";
      if (desc.includes("ethernet") || desc.includes("gigabit") || desc.includes("gbe") || desc.includes("lan")) return "ethernet";
      return "unknown";
    } catch {
      return fallbackGuess();
    }
  }

  return fallbackGuess();
}

async function fetchText(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    const txt = await res.text();
    return { ok: res.ok, status: res.status, text: txt };
  } finally {
    clearTimeout(t);
  }
}

async function timedDownload(bytes, timeoutMs = 20000) {
  const url = `https://speed.cloudflare.com/__down?bytes=${Math.floor(bytes)}&cacheBust=${Date.now()}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const start = nowMs();
  let total = 0;
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
    // Stream to completion
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value?.byteLength || 0;
    }
  } finally {
    clearTimeout(t);
  }
  const dur = Math.max(1, nowMs() - start);
  return { bytes: total || bytes, ms: dur, mbps: mbpsFrom(total || bytes, dur) };
}

async function timedUpload(bytes, timeoutMs = 25000) {
  const url = `https://speed.cloudflare.com/__up?cacheBust=${Date.now()}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const payload = crypto.randomBytes(Math.floor(bytes));
  const start = nowMs();
  try {
    const res = await fetch(url, {
      method: "POST",
      body: payload,
      headers: { "Content-Type": "application/octet-stream" },
      signal: ctrl.signal,
      cache: "no-store",
    });
    // Some responses are empty; just ensure request completes
    if (!res.ok) throw new Error(`Upload failed (${res.status})`);
    await res.arrayBuffer().catch(() => null);
  } finally {
    clearTimeout(t);
  }
  const dur = Math.max(1, nowMs() - start);
  return { bytes, ms: dur, mbps: mbpsFrom(bytes, dur) };
}

async function measureLatency(samples = 10) {
  const rtts = [];
  for (let i = 0; i < samples; i++) {
    const url = `https://speed.cloudflare.com/__down?bytes=0&cacheBust=${Date.now()}_${i}`;
    const start = nowMs();
    try {
      const res = await fetch(url, { cache: "no-store" });
      // drain small body
      await res.arrayBuffer().catch(() => null);
      const dur = Math.max(1, nowMs() - start);
      rtts.push(dur);
    } catch {
      // ignore one-off failures
    }
    await sleep(80);
  }
  return rtts;
}

function parseTrace(txt) {
  const out = {};
  for (const line of String(txt || "").split("\n")) {
    const idx = line.indexOf("=");
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

export async function runCloudflareSpeedtest({ quick = true } = {}) {
  // Keep this conservative to avoid user pain (time / bandwidth).
  const latencySamples = quick ? 10 : 20;

  const [connectionType, trace] = await Promise.all([
    detectConnectionType(),
    fetchText("https://speed.cloudflare.com/cdn-cgi/trace", 12000).catch(() => ({ ok: false, text: "" })),
  ]);

  const traceObj = parseTrace(trace?.text || "");
  const lat = await measureLatency(latencySamples);
  const latencyMs = percentile(lat, 0.5);
  const jitterMs = stdev(lat);

  // bandwidth tests: short set by default
  const dlSizes = quick ? [1e6, 1e7] : [1e6, 1e7, 2.5e7];
  const ulSizes = quick ? [1e6, 1e7] : [1e6, 1e7, 2.5e7];

  const dl = [];
  for (const sz of dlSizes) {
    try { dl.push(await timedDownload(sz)); } catch { /* ignore */ }
    await sleep(120);
  }

  const ul = [];
  for (const sz of ulSizes) {
    try { ul.push(await timedUpload(sz)); } catch { /* ignore */ }
    await sleep(120);
  }

  const dlMbps = percentile(dl.map((x) => x.mbps).filter((v) => Number.isFinite(v)), 0.9);
  const ulMbps = percentile(ul.map((x) => x.mbps).filter((v) => Number.isFinite(v)), 0.9);

  return {
    provider: "cloudflare",
    connectionType,
    colo: traceObj?.colo || null,
    ip: traceObj?.ip || null,
    downMbps: dlMbps ?? null,
    upMbps: ulMbps ?? null,
    latencyMs: latencyMs ?? null,
    jitterMs: jitterMs ?? null,
    raw: {
      latencySamplesMs: lat,
      download: dl,
      upload: ul,
      trace: traceObj,
    },
    note:
      "Results are measured against Cloudflare's edge (speed.cloudflare.com). Measurements may vary by time, Wi‑Fi, congestion, and ISP routing.",
  };
}
