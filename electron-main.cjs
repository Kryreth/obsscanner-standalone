// OBS Scanner - Electron main process (dev-friendly)
// Shows splash immediately, then loads the Vite-backed UI once the local server is reachable.
// No external dependencies.

const { app, BrowserWindow } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");
const childProcess = require("child_process");

// __OBS_KILLTREE__ track server process + force kill tree on exit
let __obsServerProc = null;
let __obsPortInUse = null;
let __obsQuitting = false;

function __obsTaskkillTree(pid) {
  try {
    if (!pid) return;
    const p = Number(pid);
    if (!Number.isFinite(p) || p <= 0) return;

    if (process.platform === "win32") {
      try {
        const k = childProcess.spawn("taskkill", ["/PID", String(p), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        k.on?.("error", () => {});
      } catch {}
      return;
    }

    try { process.kill(p, "SIGTERM"); } catch {}
    setTimeout(() => { try { process.kill(p, "SIGKILL"); } catch {} }, 750).unref?.();
  } catch {}
}

function __obsHttpShutdown(port) {
  return new Promise((resolve) => {
    try {
      const req = http.request(
        { method: "POST", host: "127.0.0.1", port, path: "/__shutdown", timeout: 450 },
        (res) => { res.resume(); resolve(true); }
      );
      req.on("timeout", () => { try { req.destroy(); } catch {} resolve(false); });
      req.on("error", () => resolve(false));
      req.end();
    } catch {
      resolve(false);
    }
  });
}


const APP_ROOT = __dirname;
const PORT_FILE = path.join(APP_ROOT, ".obsscanner-port");

function readPortFile() {
  try {
    const raw = fs.readFileSync(PORT_FILE, "utf8").trim();
    const p = parseInt(raw, 10);
    return Number.isFinite(p) ? p : null;
  } catch {
    return null;
  }
}

function httpGet(url, timeoutMs = 500) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      // drain
      res.resume();
      resolve({ ok: res.statusCode && res.statusCode >= 200 && res.statusCode < 500, status: res.statusCode || 0 });
    });
    req.on("error", () => resolve({ ok: false, status: 0 }));
    req.setTimeout(timeoutMs, () => {
      try { req.destroy(); } catch {}
      resolve({ ok: false, status: 0 });
    });
  });
}

async function isServerUp(port) {
  const r = await httpGet(`http://127.0.0.1:${port}/health`, 600);
  return r.ok;
}

async function waitForServer(port, totalMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < totalMs) {
    if (await isServerUp(port)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function findRunningPort() {
  // Prefer the last written port file if present.
  const fromFile = readPortFile();
  if (fromFile && await isServerUp(fromFile)) return fromFile;

  // Common ports in this project: 5200, 5300-5310, 5201-5210
  const candidates = [5200, 5300, 5301, 5302, 5303, 5304, 5305, 5306, 5307, 5308, 5309, 5310, 5201, 5202, 5203, 5204, 5205, 5206, 5207, 5208, 5209, 5210];
  for (const p of candidates) {
    if (await isServerUp(p)) return p;
  }
  return null;
}

function spawnServer(portHint) {
  // Spawn node server/index.js in app root (obsscanner/)
  const nodeExe = process.env.NODE || process.execPath; // Electron bundles Node; fallback to PATH if needed
  const serverEntry = path.join(APP_ROOT, "server", "index.js");

  const env = { ...process.env, OBSSCANNER_PARENT_PID: String(process.pid) };
  if (portHint) env.PORT = String(portHint);

  const child = childProcess.spawn(nodeExe || "node", [serverEntry], {
    cwd: APP_ROOT,
    env,
    stdio: "ignore",
    windowsHide: true,
  });

  __obsServerProc = child;
  try { child.unref(); } catch {}
  return child;
}

function createSplash() {
  const win = new BrowserWindow({
    width: 640,
    height: 360,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(APP_ROOT, "preload.cjs"),
    },
  });

  win.loadFile(path.join(APP_ROOT, "splash.html")).catch(() => {});
  win.once("ready-to-show", () => {
    try { win.maximize(); } catch {}
    win.show();
  });
  return win;
}

function createMainWindow(port) {
  __obsPortInUse = port;
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    show: false,
    backgroundColor: "#0b0f19",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(APP_ROOT, "preload.cjs"),
    },
  });

  const url = `http://localhost:${port}/`;
  win.loadURL(url).catch(() => {});
  win.once("ready-to-show", () => {
    try { win.maximize(); } catch {}
    win.show();
  });
  return win;
}

app.whenReady().then(async () => {
  const splash = createSplash();

  // 1) If a server is already running, use it.
  let port = await findRunningPort();

  // 2) Otherwise, try to start it (prefer PORT env, then 5200).
  if (!port) {
    const preferred = parseInt(process.env.PORT || "5200", 10);
    spawnServer(Number.isFinite(preferred) ? preferred : 5200);

    // Wait for preferred first, then fall back to scanning typical ports.
    const ok = await waitForServer(preferred, 8000);
    port = ok ? preferred : await findRunningPort();
  }

  // If still no port, keep splash visible and show a minimal failure page.
  if (!port) {
    try {
      splash.webContents.executeJavaScript(`
        document.body.innerHTML = '<div style="font-family:system-ui;color:#fff;padding:24px">OBS Scanner failed to start the local server.</div>';
      `);
    } catch {}
    return;
  }

  const main = createMainWindow(port);

  // Close splash after main shows
  main.once("ready-to-show", () => {
    setTimeout(() => {
      try { splash.close(); } catch {}
    }, 200);
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow(port);
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});


process.on("exit", () => {
  try { __osShutdownBackend(); } catch (_) {}
});

app.on("before-quit", () => {
  if (__obsQuitting) return;
  __obsQuitting = true;

  const port = __obsPortInUse;
  if (port) {
    __obsHttpShutdown(port).finally(() => {
      if (__obsServerProc && __obsServerProc.pid) __obsTaskkillTree(__obsServerProc.pid);
    });
  } else {
    if (__obsServerProc && __obsServerProc.pid) __obsTaskkillTree(__obsServerProc.pid);
  }
});
