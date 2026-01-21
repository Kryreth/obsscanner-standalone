import os from "os";
import path from "path";
import fs from "fs";
import childProcess from "child_process";

function isWindows() {
  return process.platform === "win32";
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = childProcess.spawn(cmd, args, { ...opts, windowsHide: true });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d.toString()));
    p.stderr.on("data", (d) => (err += d.toString()));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code === 0) resolve({ out: out.trim(), err: err.trim() });
      else reject(new Error((err || out || `Command failed: ${cmd} ${args.join(" ")}`).trim()));
    });
  });
}

export async function getActiveNetwork() {
  // Best-effort; Windows-focused (OBS Scanner is primarily Windows).
  if (!isWindows()) {
    return { type: "unknown", name: null, description: null, linkSpeedMbps: null };
  }

  // Try PowerShell first.
  try {
    const ps = [
      "-NoProfile",
      "-Command",
      // Pick the first "Up" physical adapter. MediaType is usually 802.3 (Ethernet) or Native 802.11 (Wi-Fi).
      "Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' } | Select-Object -First 1 Name, InterfaceDescription, LinkSpeed, MediaType | ConvertTo-Json -Compress",
    ];
    const { out } = await run("powershell", ps);
    if (out) {
      const j = JSON.parse(out);
      const media = (j.MediaType || "").toString().toLowerCase();
      let type = "unknown";
      if (media.includes("802.11") || media.includes("wi-fi") || media.includes("wifi")) type = "wifi";
      if (media.includes("802.3") || media.includes("ethernet")) type = "ethernet";

      // Parse LinkSpeed like "1 Gbps" / "100 Mbps"
      let linkSpeedMbps = null;
      const ls = (j.LinkSpeed || "").toString();
      const m = ls.match(/([\d.]+)\s*(gbps|mbps)/i);
      if (m) {
        const v = parseFloat(m[1]);
        const unit = m[2].toLowerCase();
        linkSpeedMbps = unit === "gbps" ? Math.round(v * 1000) : Math.round(v);
      }

      return {
        type,
        name: j.Name || null,
        description: j.InterfaceDescription || null,
        linkSpeedMbps,
      };
    }
  } catch {
    // ignore
  }

  // Fallback: netsh wlan show interfaces (if it returns anything, we assume Wi‑Fi is active)
  try {
    const { out } = await run("netsh", ["wlan", "show", "interfaces"]);
    if (out && out.toLowerCase().includes("state") && out.toLowerCase().includes("connected")) {
      return { type: "wifi", name: "Wi‑Fi", description: null, linkSpeedMbps: null };
    }
  } catch {
    // ignore
  }

  return { type: "unknown", name: null, description: null, linkSpeedMbps: null };
}

function appDataDir() {
  // Keep it in user-scoped app data so it persists.
  const base = process.env.LOCALAPPDATA || process.env.APPDATA || os.tmpdir();
  const dir = path.join(base, "OBSScanner", "tools", "speedtest");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function findSpeedtestExe() {
  // 1) Bundled / downloaded location
  const dir = appDataDir();
  const exe1 = path.join(dir, "speedtest.exe");
  if (fs.existsSync(exe1)) return exe1;

  // 2) In PATH
  if (isWindows()) {
    try {
      const { out } = await run("where", ["speedtest"]);
      const line = (out || "").split(/\r?\n/).find(Boolean);
      if (line && fs.existsSync(line.trim())) return line.trim();
    } catch {
      // ignore
    }
  }

  return null;
}

async function ensureSpeedtestExe() {
  const existing = await findSpeedtestExe();
  if (existing) return existing;

  if (!isWindows()) return null;

  // Download official CLI zip and extract using PowerShell (no npm deps).
  // Note: URL/version can change; we use a known-good build and fail gracefully if it goes away.
  const url = "https://install.speedtest.net/app/cli/ookla-speedtest-1.2.0-win64.zip";
  const dir = appDataDir();
  const zipPath = path.join(dir, "speedtest.zip");

  const ps = [
    "-NoProfile",
    "-Command",
    [
      `$ProgressPreference='SilentlyContinue'`,
      `Invoke-WebRequest -Uri '${url}' -OutFile '${zipPath}' -Headers @{'Cache-Control'='no-cache'}`,
      `Expand-Archive -Path '${zipPath}' -DestinationPath '${dir}' -Force`,
      `Remove-Item -Force '${zipPath}'`,
    ].join("; "),
  ];

  await run("powershell", ps);
  const exe = path.join(dir, "speedtest.exe");
  if (fs.existsSync(exe)) return exe;
  return null;
}

export async function runOoklaSpeedtest() {
  const exe = await ensureSpeedtestExe();
  if (!exe) {
    return { ok: false, error: "speedtest_cli_missing" };
  }

  // Use JSON output; accept license/GDPR to run headless.
  // '--progress=no' keeps output clean.
  const args = ["--accept-license", "--accept-gdpr", "--progress=no", "-f", "json"];
  try {
    const { out } = await run(exe, args, { cwd: path.dirname(exe) });
    const data = JSON.parse(out);

    // Normalize key fields into a simple shape used by the UI.
    const downloadMbps = data?.download?.bandwidth ? (data.download.bandwidth * 8) / 1_000_000 : null; // bytes/s -> Mbps
    const uploadMbps = data?.upload?.bandwidth ? (data.upload.bandwidth * 8) / 1_000_000 : null;
    const pingMs = data?.ping?.latency ?? null;
    const jitterMs = data?.ping?.jitter ?? null;
    const packetLoss = data?.packetLoss ?? null;

    return {
      ok: true,
      raw: data,
      summary: {
        downloadMbps: downloadMbps ? Math.round(downloadMbps * 100) / 100 : null,
        uploadMbps: uploadMbps ? Math.round(uploadMbps * 100) / 100 : null,
        pingMs,
        jitterMs,
        packetLoss,
        isp: data?.isp ?? null,
        server: data?.server?.name ?? null,
        serverLocation: data?.server?.location ?? null,
      },
    };
  } catch (e) {
    return { ok: false, error: e?.message || "speedtest_failed" };
  }
}
