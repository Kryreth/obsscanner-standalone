import express from "express";
import path from "path";
import fs from "fs";
import http from "http";
import https from "https";
import { fileURLToPath } from "url";
import { createRequire } from "module";

import { loadProfile, saveProfile, getDataDir } from "./lib/storage.js";
import { scanSystem, detectInstalledApps } from "./lib/scan.js";
import { fetchSteamRequirements, steamSearch } from "./requirements/steamScraper.js";
import { recommendObsSettings } from "./lib/obsRecommend.js";
import { initCacheDb } from "./lib/cacheDb.js";
import os from "os";
import crypto from "crypto";
import { exec } from "child_process";
import { promisify } from "util";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const require = createRequire(import.meta.url);
let BetterSqlite3 = null;
try {
  BetterSqlite3 = require("better-sqlite3");
} catch {
  BetterSqlite3 = null;
}

const isProd = process.env.NODE_ENV === "production";
const REQUESTED_PORT = parseInt(process.env.PORT || "5200", 10);
const HOST = "0.0.0.0";
const PORT = REQUESTED_PORT;


const execAsync = promisify(exec);

async function detectNetType() {
  // We only care about: ethernet vs wifi. Anything else -> unknown.
  try {
    if (process.platform === "win32") {
      // If Wi-Fi is connected, netsh will tell us.
      try {
        const { stdout } = await execAsync("netsh wlan show interfaces");
        if (/\bState\s*:\s*connected\b/i.test(stdout)) return "wifi";
      } catch {
        // ignore
      }

      // Fall back to "best" active physical adapter.
      try {
        
const cmd =
  'powershell -NoProfile -Command "Get-NetAdapter -Physical | Where-Object {$_.Status -eq \'Up\'} | Sort-Object -Property LinkSpeed -Descending | Select-Object -First 1 -Property Name,InterfaceDescription | ConvertTo-Json -Depth 3"';
const { stdout } = await execAsync(cmd);
        const obj = JSON.parse(stdout || "{}");
        const name = String(obj?.Name || "").toLowerCase();
        const desc = String(obj?.InterfaceDescription || "").toLowerCase();
        if (name.includes("wi-fi") || name.includes("wifi") || desc.includes("wireless") || desc.includes("wi-fi") || desc.includes("wifi")) {
          return "wifi";
        }
        if (name || desc) return "ethernet";
      } catch {
        // ignore
      }

      return "unknown";
    }

    // Non-windows fallback: guess from interface names.
    const ifs = os.networkInterfaces();
    const active = Object.entries(ifs)
      .flatMap(([name, addrs]) => (addrs || []).map((a) => ({ name, a })))
      .filter((x) => x.a && !x.a.internal);

    if (!active.length) return "unknown";

    const names = active.map((x) => x.name.toLowerCase());
    if (names.some((n) => n.startsWith("wl") || n.includes("wifi") || n.includes("wi-fi") || n.includes("wlan"))) return "wifi";
    if (names.some((n) => n.startsWith("en") || n.includes("eth") || n.includes("ethernet"))) return "ethernet";

    return "unknown";
  } catch {
    return "unknown";
  }
}

function msNow() {
  return Number(process.hrtime.bigint()) / 1e6;
}

async function fetchColo() {
  try {
    const r = await fetch("https://speed.cloudflare.com/cdn-cgi/trace", { cache: "no-store" });
    const t = await r.text();
    const m = t.match(/^colo=(.+)$/m);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

async function measureLatency(samples = 6) {
  const times = [];
  for (let i = 0; i < samples; i++) {
    const t0 = msNow();
    const r = await fetch(`https://speed.cloudflare.com/__down?bytes=1&ts=${Date.now()}_${i}`, { cache: "no-store" });
    await r.arrayBuffer();
    const t1 = msNow();
    times.push(t1 - t0);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const variance = times.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / times.length;
  const jitter = Math.sqrt(variance);
  return { latencyMs: median, jitterMs: jitter };
}

async function measureDownload(bytes = 8 * 1024 * 1024) {
  const t0 = msNow();
  const r = await fetch(`https://speed.cloudflare.com/__down?bytes=${bytes}&ts=${Date.now()}`, { cache: "no-store" });
  const buf = await r.arrayBuffer();
  const t1 = msNow();
  const ms = Math.max(1, t1 - t0);
  const bps = (buf.byteLength * 8) / (ms / 1000);
  return bps / 1e6; // Mbps
}

async function measureUpload(bytes = 3 * 1024 * 1024) {
  const payload = crypto.randomBytes(bytes);
  const t0 = msNow();
  const r = await fetch(`https://speed.cloudflare.com/__up?ts=${Date.now()}`, {
    method: "POST",
    body: payload,
    cache: "no-store",
  });
  await r.arrayBuffer();
  const t1 = msNow();
  const ms = Math.max(1, t1 - t0);
  const bps = (bytes * 8) / (ms / 1000);
  return bps / 1e6; // Mbps
}

async function runCloudflareQuickTest() {
  const colo = await fetchColo();
  const { latencyMs, jitterMs } = await measureLatency(6);
  const downloadMbps = await measureDownload(8 * 1024 * 1024);
  const uploadMbps = await measureUpload(3 * 1024 * 1024);
  return { colo, latencyMs, jitterMs, downloadMbps, uploadMbps };
}

// Note: server may auto-select a different port if REQUESTED_PORT is busy.

// Consent + optional local caching (database)
const cacheDb = initCacheDb(() => getDataDir());
let consentGranted = false;
let saveToDb = false;
let lastScanId = null;

const app = express();
app.use(express.json({ limit: "2mb" }));

// no-deps CORS (local tools)
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.get("/health", (_req, res) => res.json({ ok: true, name: "OBS Scanner" }));
app.get("/api/health", (_req, res) => res.json({ ok: true, name: "OBS Scanner" }));

// --- LaunchPad Apps (Dashboard) ---
// Goal: mirror the LaunchPad/StreamDachi dashboard defaults WITHOUT adding deps.
// If StreamDachi provides a persisted list (file/env), we use it.
// Otherwise, we fall back to built-in defaults (so the UI never shows empty).

function tryReadJson(p) {
  try {
    if (!p) return null;
    if (!fs.existsSync(p)) return null;
    const raw = fs.readFileSync(p, "utf-8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const DEFAULT_LAUNCHPAD_APPS = [
  { id: "obs", title: "OBS Studio", processNames: ["obs64.exe", "obs32.exe"], downloadUrl: "https://obsproject.com/download" },
  { id: "vtube-studio", title: "VTube Studio", processNames: ["VTube Studio.exe", "VTubeStudio.exe"], launchProtocolUrl: "steam://rungameid/1325860" },
  { id: "vseeface", title: "VSeeFace", processNames: ["VSeeFace.exe"], downloadUrl: "https://www.vseeface.icu/" },
  { id: "animaze", title: "Animaze", processNames: ["Animaze.exe"], launchProtocolUrl: "steam://rungameid/1364390" },
  { id: "streamlabs", title: "Streamlabs Desktop", processNames: ["Streamlabs Desktop.exe", "Streamlabs Desktop"], downloadUrl: "https://streamlabs.com/" },
  { id: "mixitup", title: "Mix It Up", processNames: ["MixItUp.exe"], downloadUrl: "https://mixitupapp.com/" },
];

function normalizeLaunchpadApps(data) {
  const arr = Array.isArray(data)
    ? data
    : Array.isArray(data?.apps)
      ? data.apps
      : Array.isArray(data?.items)
        ? data.items
        : [];
  const cleaned = arr
    .map((a) => ({
      id: String(a?.id || a?.key || a?.name || a?.title || "").slice(0, 200),
      title: String(a?.title || a?.name || a?.label || a?.id || "").slice(0, 200),
      processNames: Array.isArray(a?.processNames) ? a.processNames : undefined,
      downloadUrl: typeof a?.downloadUrl === "string" ? a.downloadUrl : undefined,
      launchProtocolUrl: typeof a?.launchProtocolUrl === "string" ? a.launchProtocolUrl : undefined,
    }))
    .filter((x) => x.id && x.title);

  return cleaned.length ? cleaned : null;
}

function getLaunchpadAppsSources() {
  const candidates = [];
  // Typical StreamDachi layout: ../streamdachi/data/launchpad_pinned_apps.json
  candidates.push(path.resolve(__dirname, "../../streamdachi/data/launchpad_pinned_apps.json"));

  // Allow explicit override
  if (process.env.LAUNCHPAD_APPS_PATH) candidates.unshift(process.env.LAUNCHPAD_APPS_PATH);

  return candidates;
}



// --- LaunchPad: prefer direct StreamDachi DB access (works even if StreamDachi server is not running) ---
let _streamdachiDbCache = null; // { path, db }

function resolveStreamDachiDbPath() {
  const candidates = [];
  if (process.env.STREAMDACHI_DB_PATH) candidates.push(process.env.STREAMDACHI_DB_PATH);

  // Typical monorepo dev path: StreamDachi/obsscanner -> StreamDachi/streamdachi/DATABASE/streamdachi.db
  candidates.push(path.resolve(__dirname, "../../streamdachi/DATABASE/streamdachi.db"));
  candidates.push(path.resolve(__dirname, "../../streamdachi/DATABASE/streamdachi_stream.db"));

  // If running from obsscanner directory as CWD
  candidates.push(path.resolve(process.cwd(), "../streamdachi/DATABASE/streamdachi.db"));
  candidates.push(path.resolve(process.cwd(), "../streamdachi/DATABASE/streamdachi_stream.db"));

  // Optional: AppData fallback
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, "StreamDachi", "streamdachi.db"));
    candidates.push(path.join(process.env.APPDATA, "StreamDachi", "streamdachi_stream.db"));
  }

  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return null;
}

function getStreamDachiDb() {
  if (!BetterSqlite3) return null;

  const dbPath = resolveStreamDachiDbPath();
  if (!dbPath) return null;

  try {
    if (_streamdachiDbCache?.path === dbPath && _streamdachiDbCache?.db) {
      return _streamdachiDbCache.db;
    }
  } catch {
    // ignore
  }

  try {
    const db = new BetterSqlite3(dbPath);
    _streamdachiDbCache = { path: dbPath, db };
    return db;
  } catch {
    return null;
  }
}

function launchpadDbReady(db) {
  if (!db) return false;
  try {
    const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='launchpad_items'").get();
    return !!row;
  } catch {
    return false;
  }
}

function stripLaunchpadKey(id) {
  return String(id || "").replace(/^(app:|web:)/, "");
}



function normalizeAppId(id) {
  const base = String(id || "").replace(/^app:/, "");
  return base;
}
function normalizeWebId(id) {
  const base = String(id || "").replace(/^web:/, "");
  return base.startsWith("web_") ? base : `web_${base}`;
}

function resolveLaunchpadManifestPath() {
  const candidates = [
    path.resolve(__dirname, "../../launchpad-standalone/launchpad/manifest.json"),
    path.resolve(__dirname, "../../launchpad-standalone/manifest.json"),
    path.resolve(__dirname, "../../launchpad/launchpad/manifest.json"),
    path.resolve(__dirname, "../../launchpad/manifest.json"),
    path.resolve(process.cwd(), "../launchpad-standalone/launchpad/manifest.json"),
    path.resolve(process.cwd(), "../launchpad/launchpad/manifest.json"),
  ];

  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return null;
}

function loadLaunchpadManifestLocal() {
  const p = resolveLaunchpadManifestPath();
  if (!p) return null;
  try {
    const raw = fs.readFileSync(p, "utf-8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// OBS Scanner standalone LaunchPad state (no StreamDachi dependency)
function getLaunchpadStateFilePath() {
  return path.join(getDataDir(), "launchpad_state.json");
}

function loadLaunchpadStateFile() {
  const pth = getLaunchpadStateFilePath();
  try {
    if (pth && fs.existsSync(pth)) {
      const raw = fs.readFileSync(pth, "utf-8");
      const j = JSON.parse(raw || "{}");
      return {
        dashboard: j.dashboard || {},
        download: j.download || {},
        websites: j.websites || {},
      };
    }
  } catch {
    // ignore
  }
  return { dashboard: {}, download: {}, websites: {} };
}

function saveLaunchpadStateFile(state) {
  const safe = {
    dashboard: (state && state.dashboard) || {},
    download: (state && state.download) || {},
    websites: (state && state.websites) || {},
  };

  try {
    fs.mkdirSync(getDataDir(), { recursive: true });
  } catch {
    // ignore
  }

  try {
    fs.writeFileSync(getLaunchpadStateFilePath(), JSON.stringify(safe, null, 2), "utf-8");
  } catch {
    // ignore
  }

  return safe;
}

function getEnabledLaunchpadAppsFromState(manifest, state) {
  const mf = manifest && typeof manifest === "object" ? manifest : null;
  const st = state && typeof state === "object" ? state : { dashboard: {}, download: {}, websites: {} };
  const all = Array.isArray(mf?.apps) ? mf.apps : [];

  const dash = st.dashboard || {};
  const enabled = all
    .filter((a) => (a?.kind || "app") === "app")
    .filter((a) => dash[String(a?.id || "")] === true)
    .map((a) => ({
      id: String(a?.id || "").trim(),
      title: String(a?.name || a?.title || a?.id || "").trim(),
      category: String(a?.category || "").trim(),
    }))
    .filter((a) => a.id && a.title);

  return enabled;
}


function getLaunchpadStateFromDb(db) {
  if (!launchpadDbReady(db)) return { dashboard: {}, download: {}, websites: {} };

  const dashboard = {};
  const download = {};
  const websites = {};

  const rows = db
    .prepare(
      "SELECT id, kind, selected_dashboard, selected_download, selected_website FROM launchpad_items"
    )
    .all();

  for (const r of rows || []) {
    const id = stripLaunchpadKey(r.id);
    const kind = String(r.kind || "");
    const sd = Number(r.selected_dashboard || 0) === 1;
    const sdl = Number(r.selected_download || 0) === 1;
    const sw = Number(r.selected_website || 0) === 1;

    if (kind === "app") {
      if (sd) dashboard[id] = true;
      if (sdl) download[id] = true;
    } else if (kind === "website") {
      if (sw || sd) websites[id] = true;
    }
  }

  return { dashboard, download, websites };
}

function upsertLaunchpadItem(db, item) {
  if (!launchpadDbReady(db)) return;
  try {
    db.prepare(
      `INSERT INTO launchpad_items (id, kind, name, category, url, updated_at)
       VALUES (@id, @kind, @name, @category, @url, @updated_at)
       ON CONFLICT(id) DO UPDATE SET
         kind=excluded.kind,
         name=excluded.name,
         category=excluded.category,
         url=COALESCE(excluded.url, launchpad_items.url),
         updated_at=excluded.updated_at`
    ).run(item);
  } catch {
    // ignore
  }
}

function saveLaunchpadStateToDb(db, state, manifest) {
  if (!launchpadDbReady(db)) return { ok: false, error: "launchpad_items table not found" };

  const now = Math.floor(Date.now() / 1000);
  const apps = Array.isArray(manifest?.apps) ? manifest.apps : [];
  const byId = new Map(apps.map((a) => [String(a?.id || ""), a]));

  const body = state && typeof state === "object" ? state : {};

  const hasDashboard =
    Object.prototype.hasOwnProperty.call(body, "dashboard") ||
    Object.prototype.hasOwnProperty.call(body, "dash");
  const hasDownload =
    Object.prototype.hasOwnProperty.call(body, "download") ||
    Object.prototype.hasOwnProperty.call(body, "downloads");
  const hasWebsites =
    Object.prototype.hasOwnProperty.call(body, "websites") ||
    Object.prototype.hasOwnProperty.call(body, "website") ||
    Object.prototype.hasOwnProperty.call(body, "web");

  const dashboard = hasDashboard ? body.dashboard || body.dash || {} : null;
  const download = hasDownload ? body.download || body.downloads || {} : null;
  const websites = hasWebsites ? body.websites || body.website || body.web || {} : null;

  const dashIds = dashboard
    ? Object.entries(dashboard)
        .filter(([, v]) => v)
        .map(([k]) => normalizeAppId(k))
    : [];
  const downloadIds = download
    ? Object.entries(download)
        .filter(([, v]) => v)
        .map(([k]) => normalizeAppId(k))
    : [];
  const websiteIds = websites
    ? Object.entries(websites)
        .filter(([, v]) => v)
        .map(([k]) => normalizeWebId(k))
    : [];

  const tx = db.transaction(() => {
    // Clear only the groups provided (payload may be partial).
    if (hasDashboard) {
      db.prepare("UPDATE launchpad_items SET selected_dashboard=0 WHERE kind='app'").run();
    }

    if (hasDownload) {
      db.prepare("UPDATE launchpad_items SET selected_download=0 WHERE kind='app'").run();
    }

    if (hasWebsites) {
      db.prepare(
        "UPDATE launchpad_items SET selected_website=0, selected_dashboard=0 WHERE kind='website'"
      ).run();
    }

    // apps: dashboard
    if (hasDashboard) {
      for (const k of dashIds) {
        const meta = byId.get(String(k)) || {};
        const id = `app:${String(k)}`;
        upsertLaunchpadItem(db, {
          id,
          kind: "app",
          name: String(meta?.name || meta?.title || k),
          category: String(meta?.category || ""),
          url: null,
          updated_at: now,
        });
        db.prepare("UPDATE launchpad_items SET selected_dashboard=1, updated_at=? WHERE id=?").run(
          now,
          id
        );
      }
    }

    // apps: download
    if (hasDownload) {
      for (const k of downloadIds) {
        const meta = byId.get(String(k)) || {};
        const id = `app:${String(k)}`;
        upsertLaunchpadItem(db, {
          id,
          kind: "app",
          name: String(meta?.name || meta?.title || k),
          category: String(meta?.category || ""),
          url: null,
          updated_at: now,
        });
        db.prepare("UPDATE launchpad_items SET selected_download=1, updated_at=? WHERE id=?").run(
          now,
          id
        );
      }
    }

    // websites
    if (hasWebsites) {
      for (const k of websiteIds) {
        const meta = byId.get(String(k)) || {};
        const id = `web:${String(k)}`;
        const url = meta?.homepageUrl || meta?.launchProtocolUrl || meta?.url || null;
        upsertLaunchpadItem(db, {
          id,
          kind: "website",
          name: String(meta?.name || meta?.title || k),
          category: String(meta?.websiteGroup || meta?.category || ""),
          url: url ? String(url) : null,
          updated_at: now,
        });
        db.prepare(
          "UPDATE launchpad_items SET selected_website=1, selected_dashboard=1, updated_at=? WHERE id=?"
        ).run(now, id);
      }
    }
  });

  try {
    tx();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e?.message || "Failed to save" };
  }
}

function getLaunchpadDashboardAppsFromDb(db, manifest) {
  if (!launchpadDbReady(db)) return null;

  const apps = Array.isArray(manifest?.apps) ? manifest.apps : [];
  const byId = new Map(apps.map((a) => [String(a?.id || ""), a]));

  const rows = db
    .prepare(
      "SELECT id, kind, name, category, url, selected_dashboard, selected_website FROM launchpad_items WHERE selected_dashboard=1 OR selected_website=1"
    )
    .all();

  const out = [];
  for (const r of rows || []) {
    const kind = String(r.kind || "");
    const key = stripLaunchpadKey(r.id);
    const meta = byId.get(String(key)) || {};

    // Apps pinned for dashboard
    if (kind === "app" && Number(r.selected_dashboard || 0) === 1) {
      out.push({ id: key, title: String(meta?.name || r.name || key), category: String(meta?.category || r.category || ""), kind: "app" });
    }

    // Websites pinned
    if (kind === "website" && (Number(r.selected_website || 0) === 1 || Number(r.selected_dashboard || 0) === 1)) {
      out.push({ id: key, title: String(meta?.name || r.name || key), category: String(meta?.websiteGroup || r.category || "Websites"), kind: "website", url: String(meta?.homepageUrl || r.url || "") });
    }
  }

  out.sort((a, b) => (a.category || "").localeCompare(b.category || "") || (a.title || "").localeCompare(b.title || ""));
  return out;
}

function getStreamDachiBaseUrl() {
  // Default StreamDachi dev port is 5000 (Local Mode). Override with STREAMDACHI_URL or STREAMDACHI_PORT.
  const envUrl = process.env.STREAMDACHI_URL ? String(process.env.STREAMDACHI_URL).trim() : "";
  if (envUrl) return envUrl.replace(/\/+$/, "");
  const port = Number(process.env.STREAMDACHI_PORT || 5000);
  return `http://127.0.0.1:${port}`;
}

async function fetchJsonWithTimeout(url, timeoutMs = 1500) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

async function postJsonWithTimeout(url, body, timeoutMs = 2000) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}


async function _getStreamDachiLaunchpadDashboardAppsProxy() {
  const base = getStreamDachiBaseUrl();

  try {
    // Pull manifest (names/categories) + DB-backed dashboard state from StreamDachi.
    const [manifest, state] = await Promise.all([
      fetchJsonWithTimeout(`${base}/api/launchpad/manifest`, 2200),
      fetchJsonWithTimeout(`${base}/api/launchpad/options/state`, 1800),
    ]);

    const all = Array.isArray(manifest?.apps) ? manifest.apps : [];
    const dashboard = state?.dashboard && typeof state.dashboard === "object" ? state.dashboard : {};

    const apps = all
      .filter((a) => (a?.kind || "app") === "app")
      .filter((a) => dashboard[String(a?.id || "")] === true)
      .map((a) => ({
        id: String(a?.id || "").trim(),
        title: String(a?.name || a?.title || a?.id || "").trim(),
        category: String(a?.category || "").trim(),
      }))
      .filter((a) => a.id && a.title);

    return {
      ok: true,
      source: base,
      apps,
      note: apps.length ? null : "No LaunchPad dashboard apps are enabled.",
    };
    } catch (e) {
    return {
      ok: false,
      source: base,
      apps: [],
      note: `StreamDachi is not reachable at ${base}. Start StreamDachi first.`,
    };
  }
}

async function getStreamDachiLaunchpadDashboardApps() {
  // Prefer reading the StreamDachi DB directly if available
  const db = getStreamDachiDb();
  const manifest = loadLaunchpadManifestLocal();
  const local = getLaunchpadDashboardAppsFromDb(db, manifest);
  if (local) {
    return { ok: true, source: "db", apps: local, note: "" };
  }

  // Fallback: proxy to StreamDachi server
  const proxied = await _getStreamDachiLaunchpadDashboardAppsProxy();
  if (proxied?.ok) return { ...proxied, note: "" };
  return { ok: true, source: "fallback", apps: [], note: "" };
}




// LaunchPad (OBS Scanner standalone)

app.get("/api/launchpad/manifest", (req, res) => {
  const manifest = loadLaunchpadManifestLocal();
  if (!manifest) {
    return res.json({ ok: false, error: "Manifest not found", apps: [] });
  }
  return res.json({ ok: true, ...manifest });
});

app.get("/api/launchpad/options/state", (req, res) => {
  const state = loadLaunchpadStateFile();
  return res.json({ ok: true, ...state });
});

app.post("/api/launchpad/options/state", express.json({ limit: "1mb" }), (req, res) => {
  const next = req.body || {};
  const saved = saveLaunchpadStateFile(next);
  return res.json({ ok: true, ...saved });
});

app.get("/api/launchpad/apps", (req, res) => {
  const manifest = loadLaunchpadManifestLocal();
  const state = loadLaunchpadStateFile();
  const enabled = getEnabledLaunchpadAppsFromState(manifest, state);
  return res.json({ ok: true, source: "local", apps: enabled });
});

app.get("/api/launchpad/manage-url", (req, res) => {
  // OBS Scanner uses the in-app LaunchPad manager modal only.
  return res.json({ ok: true, url: null, base: null });
});

app.post("/api/launchpad/launch", express.json({ limit: "256kb" }), (req, res) => {
  // Standalone OBS Scanner does not launch apps; it only tracks the checklist.
  return res.json({ ok: true });
});

// --- Profile ---
app.get("/api/profile", async (_req, res) => {
  const profile = loadProfile() || null;
  if (!profile) return res.json({ ok: true, profile: null });

  // Seed LaunchPad apps from local standalone state (OBS Scanner checklist)
  if (!Array.isArray(profile.launchpadApps) || profile.launchpadApps.length === 0) {
    try {
      const manifest = loadLaunchpadManifestLocal();
      const state = loadLaunchpadStateFile();
      const enabled = getEnabledLaunchpadAppsFromState(manifest, state);
      profile.launchpadApps = (enabled || []).map((x) => x.id);
      saveProfile(profile);
    } catch {
      // ignore
    }
  }

  // Restore cached preference if present
  if (profile.obsScanner?.saveToDb === true) {
    try {
      const cached = cacheDb.getLatestScan();
      if (cached?.consent?.saveToDb === true) {
        // no-op: profile already has it
      }
    } catch {
      // ignore
    }
  }

  return res.json({ ok: true, profile });
});


// --- Steam search + requirements ---
app.get("/api/steam/search", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    if (!q || q.length < 2) return res.json({ ok: true, results: [] });
    const r = await steamSearch(q);
    res.json(r);
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || "Steam search failed" });
  }
});

app.post("/api/game/steam", async (req, res) => {
  try {
    const urlOrAppId = req.body?.urlOrAppId || req.body?.appid || req.body?.input || "";
    const r = await fetchSteamRequirements(urlOrAppId);
    if (!r.ok) return res.status(400).json(r);
    res.json(r);
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || "Failed to fetch Steam requirements" });
  }
});



// --- Free cross-platform game autocomplete (Wikidata) ---
// No keys required. Used for console/PC launchers (non-Steam) game search.

const _gameSearchCache = new Map();

function _cacheGet(key, ttlMs=1000*60*10) {
  const hit = _gameSearchCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > ttlMs) {
    _gameSearchCache.delete(key);
    return null;
  }
  return hit.value;
}

function _cacheSet(key, value) {
  _gameSearchCache.set(key, { ts: Date.now(), value });
}

function _httpsRequestText(url, headers={}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'StreamDachi-OBSScanner/1.0 (local)', ...headers } }, (resp) => {
      let data = '';
      resp.setEncoding('utf8');
      resp.on('data', (chunk) => (data += chunk));
      resp.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => {
      try { req.destroy(new Error('timeout')); } catch (_) {}
    });
  });
}

async function _httpsGetJson(url, headers={}) {
  const txt = await _httpsRequestText(url, headers);
  return JSON.parse(txt);
}

function _familyRegex(family) {
  const f = (family || "").toLowerCase();
  if (!f || f === "all" || f === "pc") return null;
  if (f === "xbox") return /(xbox(\s*(360|one|series|original))?)/i;
  if (f === "playstation") return /(playstation|\bps\s*[1-5]\b|\bpsp\b|\bvita\b)/i;
  if (f === "nintendo")
    return /(nintendo|switch|wii|game\s*boy|game\s*cube|\bnes\b|\bsnes\b|\bn64\b|\bds\b|3ds)/i;
  if (f === "switch") return /(nintendo\s*switch|\bswitch\b)/i;
  if (f === "oculus" || f === "vr") return /(oculus|meta\s*quest|quest\s*[1-3]?|vr)/i;
  return null;
}

app.get('/api/games/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const family = String(req.query.family || 'all').trim().toLowerCase();

    if (q.length < 2) return res.json({ ok: true, games: [] });

    const cacheKey = `${family}:${q.toLowerCase()}`;
    const cached = _cacheGet(cacheKey);
    if (cached) return res.json({ ok: true, games: cached });

    // 1) Wikidata entity search (fast)
    const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=en&uselang=en&format=json&limit=50&type=item`;
    const sj = await _httpsGetJson(searchUrl);
    const raw = Array.isArray(sj?.search) ? sj.search : [];

    // Favor game-like results
        const gameish = /(video\s*game|computer\s*game|console\s*game|arcade\s*game|platform\s*game|\bgame\b)/i;
    let candidates = raw
      .map((it) => ({ id: it.id, label: it.label || '', description: it.description || '' }))
      .filter((it) => it.id && it.label)
      .filter((it) => gameish.test(it.description) || gameish.test(it.label));

    if (!candidates.length) {
      // fallback to raw list if filter is too strict
      candidates = raw
        .map((it) => ({ id: it.id, label: it.label || '', description: it.description || '' }))
        .filter((it) => it.id && it.label);
    }

    const qids = candidates.slice(0, 50).map((c) => c.id);
    if (!qids.length) return res.json({ ok: true, games: [] });

    // 2) SPARQL: keep only real video games + gather platform labels
    const values = qids.map((qid) => `wd:${qid}`).join(' ');
    const sparql = `
SELECT ?item ?itemLabel ?platformLabel WHERE {
  VALUES ?item { ${values} }
  ?item wdt:P31/wdt:P279* wd:Q7889 .
  OPTIONAL { ?item wdt:P400 ?platform . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`;

    const sparqlUrl = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`;
    const sp = await _httpsGetJson(sparqlUrl, { 'Accept': 'application/sparql-results+json' });

    const bindings = sp?.results?.bindings || [];
    const platformMap = new Map();
    const labelMap = new Map();

    for (const b of bindings) {
      const itemUrl = b?.item?.value || '';
      const qid = itemUrl.split('/').pop();
      if (!qid) continue;
      const label = b?.itemLabel?.value || '';
      if (label) labelMap.set(qid, label);
      const plat = b?.platformLabel?.value;
      if (plat) {
        const arr = platformMap.get(qid) || [];
        arr.push(plat);
        platformMap.set(qid, arr);
      } else {
        if (!platformMap.has(qid)) platformMap.set(qid, []);
      }
    }

    let confirmed = candidates.filter((c) => labelMap.has(c.id));
    confirmed = confirmed.map((c) => ({ id: c.id, name: labelMap.get(c.id) || c.label, platforms: platformMap.get(c.id) || [] }));

    // 3) Platform family filter
    const rx = _familyRegex(family);
    if (rx) {
      const matched = confirmed.filter((g) => (g.platforms || []).some((p) => rx.test(p)));
      if (matched.length) confirmed = matched;
    }

    // 4) Sort + trim
    const qlc = q.toLowerCase();
    confirmed.sort((a, b) => {
      const aName = (a.name || '').toLowerCase();
      const bName = (b.name || '').toLowerCase();
      const aStarts = aName.startsWith(qlc) ? 0 : 1;
      const bStarts = bName.startsWith(qlc) ? 0 : 1;
      if (aStarts != bStarts) return aStarts - bStarts;
      return aName.localeCompare(bName);
    });

    const games = confirmed.slice(0, 30).map((g) => ({ id: g.id, name: g.name }));

    _cacheSet(cacheKey, games);
    return res.json({ ok: true, games });
  } catch (err) {
    console.error('[games/search] error', err);
    return res.status(500).json({ ok: false, error: 'search_failed' });
  }
});

// --- Consent ---
app.post("/api/consent", async (req, res) => {
  const consent = !!req.body?.consent;
  const requestedSaveToDb = !!req.body?.saveToDb;

  consentGranted = consent;
  saveToDb = consent ? requestedSaveToDb : false;
  lastScanId = null;

  // Persist preference into profile (optional)
  try {
    const profile = loadProfile() || {};
    profile.obsScanner = profile.obsScanner || {};
    profile.obsScanner.saveToDb = saveToDb;
    saveProfile(profile);
  } catch (e) {
    // ignore
  }

  const consentedAt = new Date().toISOString();
  return res.json({ ok: true, consent, saveToDb, consentedAt });
});


app.get("/api/cache/latest", (req, res) => {
  try {
    const latest = cacheDb.getLatestScan();
    return res.json({ ok: true, latest });
  } catch (e) {
    return res.json({ ok: false, latest: null });
  }
});



// --- Scan ---
app.get("/api/scan", async (req, res) => {
  if (!consentGranted) {
    return res.status(403).json({ ok: false, error: "consent_required" });
  }
  try {
    const sys = await scanSystem();
    const apps = await detectInstalledApps();
    res.json({ ok: true, sys, apps });
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || "Scan failed" });
  }
});

// --- Recommend ---

// Network info + embedded speed test (Cloudflare)
app.get("/api/nettype", async (req, res) => {
  const type = await detectNetType();
  res.json({ ok: true, type });
});

app.post("/api/speedtest/quick", async (req, res) => {
  try {
    const type = await detectNetType();
    const r = await runCloudflareQuickTest();
    res.json({ ok: true, provider: "cloudflare", connectionType: type, ...r });
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || "speed test failed" });
  }
});

app.post("/api/recommend", (req, res) => {
  const { sys, game, preferences } = req.body || {};
  if (!sys || !preferences) return res.status(400).json({ ok: false, error: "Missing preferences" });
  try {
    const recommendation = recommendObsSettings({ sys, game: game ?? null, preferences });
    res.json({ ok: true, recommendation });
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || "Failed to recommend settings" });
  }
});

// --- UI serving (LaunchPad-style: Vite middleware in dev, static in prod) ---
async function start() {
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      root: path.resolve(__dirname, "../client"),
      cacheDir: process.env.OBSSCANNER_VITE_CACHE_DIR || path.resolve(__dirname, "../.vite-cache"),
      server: { middlewareMode: true },
      appType: "custom",
    });
    app.use(vite.middlewares);

    app.use("*", async (req, res, next) => {
      try {
        const url = req.originalUrl;
        let template = await vite.transformIndexHtml(
          url,
          `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>OBS Scanner</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>`
        );
        res.status(200).set({ "Content-Type": "text/html" }).end(template);
      } catch (e) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const dist = path.resolve(__dirname, "../client/dist");
    app.use(express.static(dist));
    app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
  }
const portFile = path.resolve(process.cwd(), ".obsscanner-port");

function buildPortCandidates() {
  const seen = new Set();
  const add = (p) => {
    if (!Number.isInteger(p) || p <= 0 || p >= 65536) return;
    if (seen.has(p)) return;
    seen.add(p);
  };

  add(REQUESTED_PORT);

  // If default port is taken, jump to 5300-range first (per your request).
  if (REQUESTED_PORT === 5200) {
    add(5300);
    for (let p = 5301; p <= 5310; p++) add(p);
    for (let p = 5201; p <= 5210; p++) add(p);
  } else {
    // Small local range near requested
    for (let p = REQUESTED_PORT + 1; p <= REQUESTED_PORT + 10; p++) add(p);
    add(5300);
    for (let p = 5301; p <= 5310; p++) add(p);
  }

  return [...seen];
}

async function listenOnFirstFreePort() {
  const ports = buildPortCandidates();
  for (const p of ports) {
    const s = http.createServer(app);
    try {
      await new Promise((resolve, reject) => {
        s.once("error", reject);
        s.listen(p, HOST, () => resolve());
      });
      return { server: s, port: p };
    } catch (err) {
      try { s.close(); } catch {}
      if (err?.code === "EADDRINUSE") continue;
      throw err;
    }
  }
  throw new Error(`No available port found (tried: ${buildPortCandidates().join(", ")})`);
}

const { server, port: ACTIVE_PORT } = await listenOnFirstFreePort();

try { fs.writeFileSync(portFile, String(ACTIVE_PORT), "utf-8"); } catch {}

if (ACTIVE_PORT !== REQUESTED_PORT) {
  console.log(`⚠️  Port ${REQUESTED_PORT} is already in use. Using ${ACTIVE_PORT} instead.`);
}

console.log(`==============================================`);
console.log(`  OBS Scanner`);
console.log(`==============================================`);
console.log(`🌍 Environment: ${isProd ? "Production" : "Dev (Vite Middleware)"}`);
console.log(`🔌 Listening on: http://localhost:${ACTIVE_PORT}`);
console.log(`📁 Data Dir: ${getDataDir()}`);
}

start();
