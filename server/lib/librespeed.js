/**
 * Embedded "no-install" speed test for OBS Scanner.
 * NOTE: This is NOT Ookla. This is a lightweight test using Cloudflare edge endpoints.
 *
 * Endpoints are the same defaults used by Cloudflare's open-source speed test engine:
 *   downloadApiUrl: https://speed.cloudflare.com/__down
 *   uploadApiUrl:   https://speed.cloudflare.com/__up
 *
 * We keep it simple + dependency-free to avoid breaking the project.
 */
import { performance } from "node:perf_hooks";

const DOWN_URL = "https://speed.cloudflare.com/__down";
const UP_URL = "https://speed.cloudflare.com/__up";

function clampNumber(n, min, max) {
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

function mbpsFromBytesSeconds(bytes, seconds) {
  if (!Number.isFinite(bytes) || !Number.isFinite(seconds) || seconds <= 0) return null;
  return (bytes * 8) / (seconds * 1_000_000);
}

function avg(arr) {
  const xs = arr.filter((v) => Number.isFinite(v));
  if (!xs.length) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

// Jitter = average absolute distance between consecutive latency measurements.
function jitterFromLatencies(latenciesMs) {
  const xs = latenciesMs.filter((v) => Number.isFinite(v));
  if (xs.length < 2) return null;
  const diffs = [];
  for (let i = 1; i < xs.length; i++) diffs.push(Math.abs(xs[i] - xs[i - 1]));
  return avg(diffs);
}

function randomBytes(size) {
  const buf = new Uint8Array(size);
  // Lightweight PRNG fill (not crypto; good enough for bandwidth testing).
  for (let i = 0; i < buf.length; i++) buf[i] = (Math.random() * 256) | 0;
  return buf;
}

async function timedFetch(url, opts = {}) {
  const t0 = performance.now();
  const res = await fetch(url, opts);
  const t1 = performance.now();
  return { res, ms: t1 - t0 };
}

async function pingOnce() {
  // Small download to measure RTT-ish (includes HTTP overhead).
  const { res, ms } = await timedFetch(`${DOWN_URL}?bytes=2000&_=${Date.now()}`, { method: "GET" });
  // Consume body (keep-alive behavior differs otherwise)
  try { await res.arrayBuffer(); } catch {}
  return ms;
}

async function measureDownload(bytes) {
  const t0 = performance.now();
  const res = await fetch(`${DOWN_URL}?bytes=${bytes}&_=${Date.now()}`, { method: "GET" });
  const ab = await res.arrayBuffer();
  const t1 = performance.now();
  return {
    bytesReceived: ab?.byteLength ?? bytes,
    ms: t1 - t0,
  };
}

async function measureUpload(bytes) {
  const payload = randomBytes(bytes);
  const t0 = performance.now();
  const res = await fetch(`${UP_URL}?_=${Date.now()}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: payload,
  });
  try { await res.text(); } catch {}
  const t1 = performance.now();
  return { bytesSent: bytes, ms: t1 - t0 };
}

export async function runEmbeddedSpeedTest({
  pingCount = 8,
  downloadBytes = 15_000_000,
  uploadBytes = 8_000_000,
} = {}) {
  pingCount = clampNumber(Number(pingCount), 3, 20) ?? 8;
  downloadBytes = clampNumber(Number(downloadBytes), 2_000_000, 60_000_000) ?? 15_000_000;
  uploadBytes = clampNumber(Number(uploadBytes), 1_000_000, 30_000_000) ?? 8_000_000;

  // Ping/Jitter
  const latencies = [];
  for (let i = 0; i < pingCount; i++) {
    try {
      latencies.push(await pingOnce());
    } catch {
      // ignore single ping failures
    }
  }

  const latencyMs = avg(latencies);
  const jitterMs = jitterFromLatencies(latencies);

  // Download
  let downloadMbps = null;
  let downloadMs = null;
  let dlBytesActual = null;
  try {
    const dl = await measureDownload(downloadBytes);
    downloadMs = dl.ms;
    dlBytesActual = dl.bytesReceived;
    downloadMbps = mbpsFromBytesSeconds(dl.bytesReceived, dl.ms / 1000);
  } catch {}

  // Upload
  let uploadMbps = null;
  let uploadMs = null;
  try {
    const ul = await measureUpload(uploadBytes);
    uploadMs = ul.ms;
    uploadMbps = mbpsFromBytesSeconds(ul.bytesSent, ul.ms / 1000);
  } catch {}

  return {
    provider: "Cloudflare (embedded)",
    latencyMs: latencyMs ?? null,
    jitterMs: jitterMs ?? null,
    downloadMbps: downloadMbps ?? null,
    uploadMbps: uploadMbps ?? null,
    raw: {
      pingCount,
      pingSamplesMs: latencies,
      downloadBytesRequested: downloadBytes,
      downloadBytesActual: dlBytesActual ?? null,
      downloadMs,
      uploadBytesRequested: uploadBytes,
      uploadMs,
    },
  };
}
