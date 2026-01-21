import { execFile } from "child_process";
import os from "os";
import fs from "fs";
import path from "path";

function execPs(cmd) {
  return new Promise((resolve) => {
    // Use -NoProfile for speed
    execFile(
      "powershell",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd],
      { windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
      (_err, stdout) => resolve(String(stdout || "").trim())
    );
  });
}

function parseJsonSafe(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

async function getWindowsHardware() {
  const out = await execPs(`
    $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed;
    $mem = Get-CimInstance Win32_ComputerSystem | Select-Object TotalPhysicalMemory;
    $gpus = Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion;
    $os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,OSArchitecture;
    $displays = Get-CimInstance Win32_DesktopMonitor | Select-Object Name,ScreenWidth,ScreenHeight;
    $baseboard = Get-CimInstance Win32_BaseBoard | Select-Object -First 1 Manufacturer,Product;
    $disks = Get-CimInstance Win32_DiskDrive | Select-Object Model,Size,MediaType,InterfaceType;
    $ram = Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,Speed,Manufacturer,PartNumber;
    $obj = [pscustomobject]@{
      cpu=$cpu;
      memoryBytes=[int64]$mem.TotalPhysicalMemory;
      gpus=$gpus;
      os=$os;
      displays=$displays;
      baseboard=$baseboard;
      disks=$disks;
      ramModules=$ram;
    };
    $obj | ConvertTo-Json -Depth 6 -Compress
  `);

  const j = parseJsonSafe(out) || {};
  const cpu = j.cpu || {};
  const memGB = j.memoryBytes ? Math.round((Number(j.memoryBytes) / (1024 ** 3)) * 10) / 10 : null;

  const gpus = Array.isArray(j.gpus) ? j.gpus : j.gpus ? [j.gpus] : [];
  
const baseboard = j.baseboard
  ? {
      manufacturer: j.baseboard.Manufacturer || null,
      product: j.baseboard.Product || null,
    }
  : null;

const disksRaw = Array.isArray(j.disks) ? j.disks : j.disks ? [j.disks] : [];
const disks = disksRaw
  .filter(Boolean)
  .map((d) => ({
    model: d.Model || null,
    sizeGB: d.Size != null ? Math.round(Number(d.Size) / (1024 ** 3)) : null,
    mediaType: d.MediaType || null,
    interfaceType: d.InterfaceType || null,
  }));

const ramRaw = Array.isArray(j.ramModules) ? j.ramModules : j.ramModules ? [j.ramModules] : [];
const ramModules = ramRaw
  .filter(Boolean)
  .map((m) => ({
    manufacturer: m.Manufacturer || null,
    partNumber: m.PartNumber || null,
    capacityGB: m.Capacity != null ? Math.round(Number(m.Capacity) / (1024 ** 3)) : null,
    speedMHz: m.Speed != null ? Number(m.Speed) : null,
  }));

const displays = Array.isArray(j.displays) ? j.displays : j.displays ? [j.displays] : [];

  return {
    os: {
      platform: "win32",
      name: j.os?.Caption || "Windows",
      version: j.os?.Version || "",
      arch: j.os?.OSArchitecture || "",
    },
    cpu: {
      model: cpu?.Name || os.cpus()?.[0]?.model || "",
      cores: cpu?.NumberOfCores || os.cpus()?.length || null,
      threads: cpu?.NumberOfLogicalProcessors || null,
      maxMHz: cpu?.MaxClockSpeed || null,
    },
    memory: {
      totalGB: memGB,
    },
    gpus: gpus.map((g) => ({
      name: g?.Name || "",
      vramGB: g?.AdapterRAM ? Math.round((Number(g.AdapterRAM) / (1024 ** 3)) * 10) / 10 : null,
      driver: g?.DriverVersion || "",
    })),
    display: {
      // best-effort: pick first with width/height
      width: displays.find((d) => d?.ScreenWidth)?.ScreenWidth || null,
      height: displays.find((d) => d?.ScreenHeight)?.ScreenHeight || null,
    },
  };
}

async function getBasicHardwareFallback() {
  const memGB = Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10;
  return {
    os: { platform: os.platform(), arch: os.arch() },
    cpu: { model: os.cpus()?.[0]?.model || "", cores: os.cpus()?.length || null },
    memory: { totalGB: memGB },
    gpus: [],
    display: { width: null, height: null },
  };
}

export async function scanSystem() {
  if (process.platform === "win32") {
    try {
      return await getWindowsHardware();
    } catch {
      return await getBasicHardwareFallback();
    }
  }
  return await getBasicHardwareFallback();
}

function fileExists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

// Lightweight "presence check" for common apps. No registry crawling; just common install paths.
export async function detectInstalledApps() {
  const candidates = [
    { key: "obsStudio", name: "OBS Studio", paths: [
      "C:/Program Files/obs-studio/bin/64bit/obs64.exe",
      "C:/Program Files (x86)/obs-studio/bin/32bit/obs32.exe"
    ]},
    { key: "vtubeStudio", name: "VTube Studio", paths: [
      path.join(process.env.ProgramFiles || "C:/Program Files", "Steam/steamapps/common/VTube Studio/VTube Studio.exe"),
      path.join(process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)", "Steam/steamapps/common/VTube Studio/VTube Studio.exe"),
    ]},
    { key: "vseeface", name: "VSeeFace", paths: [
      path.join(process.env.USERPROFILE || "C:/Users/Public", "Downloads/VSeeFace/VSeeFace.exe"),
      path.join(process.env.ProgramFiles || "C:/Program Files", "VSeeFace/VSeeFace.exe"),
    ]},
    { key: "animaze", name: "Animaze", paths: [
      "C:/Program Files/Animaze by FaceRig/Animaze.exe",
      "C:/Program Files (x86)/Animaze by FaceRig/Animaze.exe",
    ]},
  ];

  const results = {};
  for (const c of candidates) {
    let found = false;
    let foundPath = null;
    for (const p of c.paths) {
      if (p && fileExists(p)) {
        found = true;
        foundPath = p;
        break;
      }
    }
    results[c.key] = { found, path: foundPath, name: c.name };
  }
  return results;
}
