import https from "https";

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "OBS-Scanner/0.1" } }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error(`Failed to parse JSON from Steam (status ${res.statusCode})`));
        }
      });
    });
    req.on("error", reject);
    req.end();
  });
}

export function parseSteamAppId(input) {
  if (!input) return null;
  const raw = String(input).trim();
  if (!raw) return null;

  // numeric appid
  if (/^\d+$/.test(raw)) return raw;

  // steam store URL: /app/<id>
  const m = raw.match(/store\.steampowered\.com\/app\/(\d+)/i);
  if (m) return m[1];

  return null;
}

function stripHtmlToText(html) {
  if (!html) return "";
  const s = String(html)
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\r/g, "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean)
    .join("\n");
  return s.trim();
}

export async function fetchSteamRequirements(input) {
  const appid = parseSteamAppId(input);
  if (!appid) {
    return {
      ok: false,
      error: "Invalid Steam AppID/URL. Use a store URL like https://store.steampowered.com/app/271590/... or a numeric AppID.",
    };
  }

  const url = `https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(appid)}&l=english&cc=us`;
  const json = await fetchJson(url);

  const entry = json?.[appid];
  if (!entry?.success || !entry?.data) {
    return { ok: false, error: "Steam returned no data for that AppID." };
  }

  const data = entry.data;
  const title = data?.name || `Steam App ${appid}`;
  const pc = data?.pc_requirements || {};
  const minimum = stripHtmlToText(pc?.minimum);
  const recommended = stripHtmlToText(pc?.recommended);

  return {
    ok: true,
    result: {
      appid,
      url: `https://store.steampowered.com/app/${appid}/`,
      title,
      minimum: minimum || "(Not provided on Steam)",
      recommended: recommended || "(Not provided on Steam)",
    },
  };
}

export async function steamSearch(term) {
  const q = String(term || "").trim();
  if (!q) return { ok: true, results: [] };

  // Steam Community app search returns JSON list of { appid, name }
  const url = `https://steamcommunity.com/actions/SearchApps/${encodeURIComponent(q)}`;
  const json = await fetchJson(url);
  const results = Array.isArray(json)
    ? json
        .map((x) => ({
          appid: String(x?.appid || "").trim(),
          name: String(x?.name || "").trim(),
        }))
        .filter((x) => x.appid && x.name)
    : [];

  return { ok: true, results: results.slice(0, 25) };
}
