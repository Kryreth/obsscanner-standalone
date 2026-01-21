import fs from "fs/promises";
import os from "os";
import path from "path";

const APP_NAME = "OBS-Scanner";

export function getDataDir() {
  const platform = process.platform;

  // Windows: %APPDATA%\OBS-Scanner
  if (platform === "win32") {
    const appdata = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appdata, APP_NAME);
  }

  // macOS: ~/Library/Application Support/OBS-Scanner
  if (platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", APP_NAME);
  }

  // Linux: ~/.config/OBS-Scanner
  return path.join(os.homedir(), ".config", APP_NAME);
}

async function ensureDir(dir) {
  try {
    await fs.mkdir(dir, { recursive: true });
  } catch {}
}

export async function loadProfile() {
  const dir = getDataDir();
  const file = path.join(dir, "profile.json");
  try {
    const raw = await fs.readFile(file, "utf-8");
    return JSON.parse(raw);
  } catch {
    return {
      createdAt: new Date().toISOString(),
      streamerType: "normal",
      vtuberApps: [],
      platform: "twitch",
      qualityPreference: "balanced",
      lastGame: null,
      lastScan: null,
    };
  }
}

export async function saveProfile(profile) {
  const dir = getDataDir();
  await ensureDir(dir);
  const file = path.join(dir, "profile.json");
  const safe = { ...profile, updatedAt: new Date().toISOString() };
  await fs.writeFile(file, JSON.stringify(safe, null, 2), "utf-8");
}
