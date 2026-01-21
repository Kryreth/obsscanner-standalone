import fs from "fs";
import path from "path";

function safeMkdir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    // ignore
  }
}

// Local cache "database" (JSON file). Intentionally zero-dependency so it works with shared node_modules.
export function initCacheDb(getDataDirFn) {
  const dataDir = typeof getDataDirFn === "function" ? getDataDirFn() : String(getDataDirFn || ".");
  safeMkdir(dataDir);

  const jsonPath = path.join(dataDir, "obs-scanner.cache.json");

  function read() {
    try {
      return JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
    } catch (e) {
      return { launchpadDefaults: null, scans: [], latestScanId: null };
    }
  }

  function write(obj) {
    try {
      fs.writeFileSync(jsonPath, JSON.stringify(obj, null, 2), "utf-8");
    } catch (e) {
      // ignore
    }
  }

  const defaultLaunchpad = [
    { id: "obs", name: "OBS Studio" },
    { id: "streamlabs", name: "Streamlabs" },
    { id: "vts", name: "VTube Studio" },
    { id: "vsf", name: "VSeeFace" },
    { id: "animaze", name: "Animaze" },
    { id: "mixitup", name: "Mix It Up" },
    { id: "touchportal", name: "Touch Portal" },
    { id: "discord", name: "Discord" },
    { id: "chrome", name: "Google Chrome" },
    { id: "spotify", name: "Spotify" },
  ];

  function ensureDefaults(store) {
    if (!Array.isArray(store.launchpadDefaults) || store.launchpadDefaults.length === 0) {
      store.launchpadDefaults = defaultLaunchpad;
    }
    if (!Array.isArray(store.scans)) store.scans = [];
  }

  return {
    getLaunchpadDefaults() {
      const store = read();
      ensureDefaults(store);
      write(store);
      return store.launchpadDefaults;
    },

    saveScan({ profile, sys, apps, launchpadApps }) {
      const store = read();
      ensureDefaults(store);

      const id = Date.now();
      const createdAt = new Date().toISOString();

      store.scans.push({
        id,
        createdAt,
        app: "OBS Scanner",
        category: "OBS Settings",
        profile,
        sys,
        apps,
        launchpadApps,
        recommendation: null,
      });

      store.latestScanId = id;
      write(store);
      return id;
    },

    saveRecommendation({ scanId, recommendation }) {
      const store = read();
      ensureDefaults(store);

      const id = scanId || store.latestScanId;
      if (!id) return;

      const row = store.scans.find((s) => s.id === id);
      if (!row) return;

      row.recommendation = recommendation;
      write(store);
    },

    getLatestScan() {
      const store = read();
      ensureDefaults(store);

      const id = store.latestScanId;
      if (!id) return null;

      return store.scans.find((s) => s.id === id) || null;
    },
  };
}
