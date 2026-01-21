import { useEffect, useRef, useState } from "react";
import Stepper from "./components/Stepper.jsx";
import Kv from "./components/KV.jsx";
import { apiGet, apiPost } from "./api.js";
import "./styles/app.css";

function formatNetType(netType) {
  if (!netType) return "—";
  if (netType === "wifi") return "Wi-Fi";
  if (netType === "ethernet") return "Ethernet";
  return netType;
}

function fmtMaybeNumber(n, fmt) {
  return n == null ? "—" : fmt(n);
}

function RadioGroup({ title, name, value, options, onChange }) {
  return (
    <div className="qblock">
      <div className="qtitle">{title}</div>
      <div className="qoptions">
        {options.map((o) => (
          <label key={o.value} className="qoption">
            <input
              type="radio"
              name={name}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
            />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [profile, setProfile] = useState({
    streamerType: "vtuber",
    platform: "twitch",
    qualityPreference: "balanced",
    launchpadApps: [],
  });

  const [launchpad, setLaunchpad] = useState({ apps: [], source: null, note: null });

  const [launchpadManageOpen, setLaunchpadManageOpen] = useState(false);
  const [lpManageUrl, setLpManageUrl] = useState("");
  const [lpManageLoading, setLpManageLoading] = useState(false);
  const [lpManageError, setLpManageError] = useState("");
  const [lpManifest, setLpManifest] = useState(null);
  const [lpState, setLpState] = useState({ dashboard: {}, download: {}, websites: {} });
  const [lpTab, setLpTab] = useState("apps");
  const [lpFilter, setLpFilter] = useState("");
  const [lpDirty, setLpDirty] = useState(false);
  const [lpSaving, setLpSaving] = useState(false);
  const [lpToast, setLpToast] = useState("");


  // Game selection (branched)
  const [setupCategory, setSetupCategory] = useState("console"); // console | pc
  const [consolePlatform, setConsolePlatform] = useState("xbox"); // playstation | xbox | switch | oculus | other
  const [pcPlatform, setPcPlatform] = useState("steam"); // steam | epic | gog | microsoft | battlenet | ea | ubisoft | itch | other
  const [usingCaptureCard, setUsingCaptureCard] = useState(false);
  const [captureDevice, setCaptureDevice] = useState("elgato"); // elgato | avermedia | generic | other
  const [captureSource, setCaptureSource] = useState("xbox"); // playstation | xbox | switch | oculus | other
  const [vrShortcutVrchat, setVrShortcutVrchat] = useState(false);

  // Autocomplete
  const [gameQuery, setGameQuery] = useState("");
  const [gameResults, setGameResults] = useState([]); // { id, name, meta?, appid? }
  const [gameSelected, setGameSelected] = useState(null); // for Steam items
const [gameDropdownOpen, setGameDropdownOpen] = useState(false);
const lastPickedGameRef = useRef("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [gameResult, setGameResult] = useState(null);

  const [localCatalog, setLocalCatalog] = useState([]);

  // Consent + Scan
  const [consent, setConsent] = useState(false);
  const [saveConsentToDb, setSaveConsentToDb] = useState(false);
  const [sys, setSys] = useState(null);
  const [apps, setApps] = useState(null);

  // Recommend
  const [recommendation, setRecommendation] = useState(null);
  const [netType, setNetType] = useState(null);
  const [speed, setSpeed] = useState(null);
  const [speedRunning, setSpeedRunning] = useState(false);

async function fetchNetType() {
  try {
    const r = await apiGet("/api/nettype");
    setNetType(r?.type || null);
    return r?.type || null;
  } catch {
    setNetType(null);
    return null;
  }
}

async function runSpeedTestQuick() {
  setSpeedRunning(true);
  setError("");
  try {
    await fetchNetType();
    const r = await apiPost("/api/speedtest/quick", {});
    if (!r?.ok) throw new Error(r?.error || "Speed test failed");
    setSpeed(r);
  } catch (e) {
    setSpeed(null);
    setError(String(e?.message || e));
  } finally {
    setSpeedRunning(false);
  }
}

useEffect(() => {
  if (step === 3) fetchNetType();
}, [step]);

  const searchTimer = useRef(null);
  const FALLBACK_CATALOG = useRef([
    "Among Us",
    "Apex Legends",
    "ARMA 3",
    "Baldur's Gate 3",
    "Battlefield 2042",
    "Beat Saber",
    "Borderlands 3",
    "Call of Duty: Modern Warfare",
    "Call of Duty: Warzone",
    "Celeste",
    "Counter-Strike 2",
    "Cyberpunk 2077",
    "Dead by Daylight",
    "Destiny 2",
    "Diablo IV",
    "Dota 2",
    "Elden Ring",
    "Escape from Tarkov",
    "Euro Truck Simulator 2",
    "Final Fantasy XIV Online",
    "Fortnite",
    "Forza Horizon 5",
    "Garry's Mod",
    "Genshin Impact",
    "Grand Theft Auto V",
    "Hades",
    "Half-Life: Alyx",
    "Hearthstone",
    "Helldivers 2",
    "Hollow Knight",
    "League of Legends",
    "Lethal Company",
    "Minecraft",
    "Monster Hunter: World",
    "New World",
    "No Man's Sky",
    "Overwatch 2",
    "Palworld",
    "Path of Exile",
    "Phasmophobia",
    "Portal 2",
    "PUBG: BATTLEGROUNDS",
    "Rainbow Six Siege",
    "Red Dead Redemption 2",
    "Resident Evil 4",
    "RimWorld",
    "Rocket League",
    "Rust",
    "Sea of Thieves",
    "Satisfactory",
    "Skyrim Special Edition",
    "Slay the Spire",
    "Stardew Valley",
    "Starfield",
    "Street Fighter 6",
    "Subnautica",
    "Team Fortress 2",
    "Terraria",
    "The Finals",
    "The Sims 4",
    "The Witcher 3: Wild Hunt",
    "Tom Clancy's The Division 2",
    "Trackmania",
    "Valorant",
    "VRChat",
    "Warframe",
    "World of Warcraft"
  ]).current;

  useEffect(() => {
    (async () => {
      try {
        const p = await apiGet("/api/profile");
        if (p?.profile) {
          setProfile((prev) => ({ ...prev, ...p.profile }));
          if (p.profile?.obsScanner?.saveToDb === true) setSaveConsentToDb(true);
        }
      } catch {
        // ignore
      }
      try {
        await reloadLaunchpadApps();
      } catch {
        // ignore
      }
      try {
        const raw = localStorage.getItem("obsscanner_game_catalog");
        const parsed = raw ? JSON.parse(raw) : null;
        if (Array.isArray(parsed)) setLocalCatalog(parsed.filter((s) => typeof s === "string"));
      } catch {
        // ignore
      }
    })();
  }, []);

  async function reloadLaunchpadApps() {
    try {
      const lp = await apiGet("/api/launchpad/apps");
      if (lp?.ok) setLaunchpad({ apps: lp.apps || [], source: lp.source || null, note: lp.note || null });
    } catch {
      // ignore
    }
  }

  async function openLaunchpadManage() {
    setLaunchpadManageOpen(true);
    setLpManageError("");
    setLpManageLoading(true);
    setLpManageUrl("");
    setLpToast("");

    try {
      const [manifest, state] = await Promise.all([
        apiGet("/api/launchpad/manifest"),
        apiGet("/api/launchpad/options/state"),
      ]);

      setLpManifest(manifest && typeof manifest === "object" ? manifest : null);
      setLpState(
        state && typeof state === "object"
          ? {
              dashboard: state.dashboard || {},
              download: state.download || {},
              websites: state.websites || {},
            }
          : { dashboard: {}, download: {}, websites: {} }
      );
      setLpDirty(false);
    } catch {
      setLpManageError("LaunchPad manager failed to load.");
    } finally {
      setLpManageLoading(false);
    }
  }

  function lpSetFlag(group, key, value) {
    setLpState((prev) => {
      const next = { ...prev, [group]: { ...(prev[group] || {}) } };
      if (value) next[group][key] = true;
      else delete next[group][key];
      return next;
    });
    setLpDirty(true);
  }

  async function saveLaunchpadOptions() {
    if (lpSaving) return;
    setLpSaving(true);
    setLpToast("");
    try {
      const r = await apiPost("/api/launchpad/options/state", lpState);
      if (r?.ok === false) throw new Error("save_failed");
      setLpDirty(false);
      setLpToast("Saved.");
    } catch {
      setLpToast("Save failed.");
    } finally {
      setLpSaving(false);
      setTimeout(() => setLpToast(""), 1800);
    }
  }
  async function dashboardLaunchFromManager() {
    // Save the current LaunchPad state, sync selected apps into the OBS Scanner profile, then close.
    try {
      await saveLaunchpadOptions();
    } catch {
      // ignore
    }

    try {
      const dash = lpState?.dashboard || {};
      const webs = lpState?.websites || {};
      const selected = [
        ...Object.keys(dash).filter((k) => dash[k]),
        ...Object.keys(webs).filter((k) => webs[k]),
      ];
      const next = { ...(profile || {}), launchpadApps: Array.from(new Set(selected)) };
      setProfile(next);
      await apiPost("/api/profile", { profile: next });
      await reloadLaunchpadApps();
    } catch (e) {
      setError(e?.message || "Failed to sync LaunchPad");
    } finally {
      closeLaunchpadManage();
    }
  }


  async function closeLaunchpadManage() {
    setLaunchpadManageOpen(false);
    setLpManageUrl("");
    // Refresh dashboard list after managing
    await reloadLaunchpadApps();
  }
async function saveProfile() {
    setLoading(true);
    setError("");
    try {
      await apiPost("/api/profile", { profile });
    } catch (e) {
      setError(e?.message || "Failed to save");
    } finally {
      setLoading(false);
    }
  }

  // Game autocomplete (debounced)
  useEffect(() => {
    const q = (gameQuery || "").trim();
    if (q.length < 2) {
      setGameResults([]);
      return;
    }

    // Prevent immediately re-searching a value we just picked
    if (lastPickedGameRef.current && lastPickedGameRef.current.toLowerCase() === q.toLowerCase()) {
      setGameResults([]);
      return;
    }

    if (searchTimer.current) clearTimeout(searchTimer.current);

    searchTimer.current = setTimeout(async () => {
      try {
        // Steam search for PC + Steam
        if (setupCategory === "pc" && pcPlatform === "steam") {
          const r = await apiGet("/api/steam/search?q=" + encodeURIComponent(q));
          if (r?.ok) {
            setGameResults(r.results || []);
            return;
          }
        }

        // Consoles + non-Steam PC launchers: Wikidata search + platform family filter
        const family =
          setupCategory === "console"
            ? (consolePlatform === "other" ? "all" : String(consolePlatform || "all"))
            : "pc";

        const r = await apiGet(
          "/api/games/search?q=" + encodeURIComponent(q) + "&family=" + encodeURIComponent(family)
        );
        if (r?.ok) {
          setGameResults(r.games || []);
          return;
        }
      } catch {
        // fall through
      }

      // Offline fallback: local catalog (simple contains)
      const fallback = (localCatalog || [])
        .filter((n) => String(n || "").toLowerCase().includes(q.toLowerCase()))
        .slice(0, 25)
        .map((n) => ({ id: "local:" + n, name: n }));

      setGameResults(fallback);
    }, 250);

    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [gameQuery, setupCategory, pcPlatform, consolePlatform, localCatalog]);

  function pickGame(g) {
    setGameQuery(g.name);
    setGameResults([]);
    lastPickedGameRef.current = g?.name || "";
    setGameDropdownOpen(false);
    if (g?.appid) {
      setGameSelected(g);
      setManualInput(String(g.appid));
    } else {
      setGameSelected(null);
    }

    // Remember into local catalog for future autocomplete (all platforms)
    try {
      const next = Array.from(new Set([g.name, ...(localCatalog || [])])).slice(0, 500);
      setLocalCatalog(next);
      localStorage.setItem("obsscanner_game_catalog", JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  function toggleLaunchpad(id) {
    const cur = new Set(profile.launchpadApps || []);
    if (cur.has(id)) cur.delete(id);
    else cur.add(id);
    setProfile((p) => ({ ...p, launchpadApps: Array.from(cur) }));
  }

  async function fetchSteam() {
    setLoading(true);
    setError("");
    try {
      const input = showAdvanced && manualInput.trim()
        ? manualInput.trim()
        : gameSelected?.appid
          ? String(gameSelected.appid)
          : manualInput.trim();

      const r = await apiPost("/api/game/steam", { urlOrAppId: input });
      setGameResult(r.result);
      setStep(2);
    } catch (e) {
      setError(e?.message || "Failed to fetch Steam requirements");
    } finally {
      setLoading(false);
    }
  }

  async function continueWithoutRequirements() {
    // For non-Steam platforms (or console), we store the selection and continue.
    const title = (vrShortcutVrchat ? "VRChat" : gameQuery).trim();
    if (!title) return;

    const payload = {
      title,
      source: "manual",
      platform: {
        category: setupCategory,
        platform: setupCategory === "pc" ? pcPlatform : consolePlatform,
      },
      captureCard: usingCaptureCard
        ? { enabled: true, device: captureDevice, source: captureSource }
        : { enabled: false },
    };

    setGameResult(payload);
    setStep(2);
  }


  async function declineAndExit() {
    setLoading(true);
    setError("");
    try {
      await apiPost("/api/consent", { consent: false });
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }

    try {
      window.close();
    } catch {
      // ignore
    }
  }

  async function consentAndScan() {
    if (!consent) return;
    setLoading(true);
    setError("");
    try {
      await apiPost("/api/consent", { consent: true, saveToDb: saveConsentToDb });
      const scan = await apiGet("/api/scan");
      const nextSys = scan?.sys ?? null;
      const nextApps = scan?.apps ?? null;
      setSys(nextSys);
      setApps(nextApps);

      const preferences = {
        streamerType: profile.streamerType,
        platform: profile.platform,
        qualityPreference: profile.qualityPreference,
        launchpadApps: profile.launchpadApps || [],
      };

      const r = await apiPost("/api/recommend", {
        sys: nextSys,
        game: gameResult,
        preferences,
      });

      setRecommendation(r.recommendation || null);
      setStep(3);
    } catch (e) {
      setError(e?.message || "Scan / recommend failed");
    } finally {
      setLoading(false);
    }
  }

  const obs = recommendation?.obs || null;
  const vid = obs?.video || null;
  const out = obs?.output || null;
  const aud = obs?.audio || null;
  const notes = Array.isArray(recommendation?.notes) ? recommendation.notes : [];

  return (
    <div className="app">
      <div className="card">
        <div className="header">
          <div>
            <div className="title">OBS Scanner</div>
            <div className="subtitle">Quick hardware scan + game requirements pull + recommended OBS settings.</div>
          </div>
          <div className="badge">Ready</div>
        </div>

        <Stepper step={step} steps={["Profile", "Game", "Consent & Scan", "Speed Test", "Recommend", "Export"]} />

        {error ? (
          <div className="errorRow">
            <div className="error">
              <b>Error:</b> {error}
            </div>
          </div>
        ) : null}

        {step === 0 ? (
          <div>
            <RadioGroup
              title="Streamer type"
              name="streamerType"
              value={profile.streamerType}
              options={[
                { value: "vtuber", label: "VTuber" },
                { value: "normal", label: "Normal streamer" },
                { value: "nocam", label: "No-cam streamer" },
              ]}
              onChange={(v) => setProfile((p) => ({ ...p, streamerType: v }))}
            />

            <RadioGroup
              title="Platform"
              name="platform"
              value={profile.platform}
              options={[
                { value: "twitch", label: "Twitch" },
                { value: "youtube", label: "YouTube" },
                { value: "kick", label: "Kick" },
                { value: "other", label: "Other" },
              ]}
              onChange={(v) => setProfile((p) => ({ ...p, platform: v }))}
            />

            <RadioGroup
              title="Quality preference"
              name="qualityPreference"
              value={profile.qualityPreference}
              options={[
                { value: "low", label: "Low (safe)" },
                { value: "balanced", label: "Balanced" },
                { value: "high", label: "High quality" },
              ]}
              onChange={(v) => setProfile((p) => ({ ...p, qualityPreference: v }))}
            />

            <div className="qblock">
              <div className="qtitle qtitleRow">
                <div>
                  LaunchPad Apps (optional) <span className="qnote">— for your dashboard</span>
                </div>
                <button className="miniBtn" type="button" onClick={openLaunchpadManage}>
                  Manage
                </button>
              </div>
              {launchpad.apps?.length ? (
                <div className="qoptions compact">
                  {launchpad.apps.map((a) => (
                    <label key={a.id} className="qoption">
                      <input
                        type="checkbox"
                        checked={(profile.launchpadApps || []).includes(a.id)}
                        onChange={() => toggleLaunchpad(a.id)}
                      />
                      <span>{a.title}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <div className="mutedSmall">
                  No LaunchPad dashboard list found.
                  
                </div>
              )}
            </div>

            <div className="row" style={{ justifyContent: "space-between", marginTop: 14 }}>
              <button className="btn" onClick={() => globalThis.location.reload()} disabled={loading}>
                Reload
              </button>
              <div className="row" style={{ gap: 10 }}>
                <button className="btn" onClick={saveProfile} disabled={loading}>
                  Save
                </button>
                <button className="btn btnPrimary" onClick={() => setStep(1)} disabled={loading}>
                  Next
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {step === 1 ? (
          <div>
            <div className="note">
              Pick your gaming setup first, then select a platform + game. Steam can fetch requirements now; other
              platforms store your selection and continue (requirements fetch can be added later).
            </div>

            <div className="branchGrid">
              <button
                type="button"
                className={`branchCard ${setupCategory === "console" ? "active" : ""}`}
                onClick={() => setSetupCategory("console")}
              >
                <div className="branchIcon">🎮</div>
                <div className="branchTitle">Console / VR</div>
                <div className="branchSub">PlayStation • Xbox • Switch • Oculus/Meta • VRChat</div>
              </button>

              <button
                type="button"
                className={`branchCard ${setupCategory === "pc" ? "active" : ""}`}
                onClick={() => setSetupCategory("pc")}
              >
                <div className="branchIcon">🖥️</div>
                <div className="branchTitle">PC</div>
                <div className="branchSub">Steam + other PC launchers</div>
              </button>

              <div className="branchCard branchCardPassive">
                <div className="branchIcon">🔗</div>
                <div className="branchTitle">Capture Card (optional)</div>
                <div className="branchSub">Tell us if you’re routing a console into your PC</div>
                <label className="inlineCheck">
                  <input
                    type="checkbox"
                    checked={usingCaptureCard}
                    onChange={(e) => setUsingCaptureCard(e.target.checked)}
                  />
                  <span>Yes — I’m using a capture card</span>
                </label>
              </div>
            </div>

            {usingCaptureCard ? (
              <div className="qblock" style={{ marginTop: 12 }}>
                <div className="qtitle">Capture card details</div>
                <div className="row" style={{ gap: 12, marginTop: 10, flexWrap: "wrap" }}>
                  <div className="field" style={{ flex: "1 1 260px" }}>
                    <div className="label">Capture device</div>
                    <select className="select" value={captureDevice} onChange={(e) => setCaptureDevice(e.target.value)}>
                      <option value="elgato">Elgato</option>
                      <option value="avermedia">AVerMedia</option>
                      <option value="generic">Generic / unknown</option>
                      <option value="other">Other</option>
                    </select>
                  </div>

                  <div className="field" style={{ flex: "1 1 260px" }}>
                    <div className="label">Capture source</div>
                    <select className="select" value={captureSource} onChange={(e) => setCaptureSource(e.target.value)}>
                      <option value="playstation">PlayStation</option>
                      <option value="xbox">Xbox</option>
                  <option value="nintendo">Nintendo (All: NES/SNES/N64/Wii/GC/GB/DS/etc)</option>
                      <option value="switch">Nintendo Switch</option>
                      <option value="oculus">Oculus / Meta Quest (VR)</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                </div>
              </div>
            ) : null}

            {setupCategory === "console" ? (
              <div style={{ marginTop: 12 }}>
                <div className="field">
                  <div className="label">Console / VR platform</div>
                  <select
                    className="select"
                    value={consolePlatform}
                    onChange={(e) => setConsolePlatform(e.target.value)}
                  >
                    <option value="playstation">PlayStation</option>
                    <option value="xbox">Xbox</option>
                  <option value="nintendo">Nintendo (All: NES/SNES/N64/Wii/GC/GB/DS/etc)</option>
                    <option value="switch">Nintendo Switch</option>
                    <option value="oculus">Oculus / Meta Quest (VR)</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                <div className="qblock" style={{ marginTop: 10 }}>
                  <div className="qtitle">VR shortcuts (optional)</div>
                  <label className="qoption">
                    <input
                      type="checkbox"
                      checked={vrShortcutVrchat}
                      onChange={(e) => {
                        const v = e.target.checked;
                        setVrShortcutVrchat(v);
                        if (v) setGameQuery("VRChat");
                      }}
                    />
                    <span>VRChat (sets the game name automatically)</span>
                  </label>
                </div>

                <div className="field" style={{ marginTop: 10 }}>
                  <div className="label">Game name</div>
                  <div className="searchWrap">
                    <input
                      className="input"
                      value={gameQuery}
                onFocus={() => setGameDropdownOpen(true)}
                onBlur={() => setTimeout(() => setGameDropdownOpen(false), 120)}
                onChange={(e) => {
                  lastPickedGameRef.current = "";
                  setGameQuery(e.target.value);
                  setGameSelected(null);
                  setGameDropdownOpen(true);
                }}
                      placeholder="Type the game title…"
                      autoComplete="off"
                    />
                    {gameDropdownOpen && gameResults.length ? (
                      <div className="searchPopup">
                        {gameResults.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            className="searchItem"
                            onClick={() => pickGame(g)}
                          >
                            <div className="searchName">{g.name}</div>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="row" style={{ justifyContent: "space-between", marginTop: 14 }}>
                  <button className="btn" onClick={() => setStep(0)} disabled={loading}>
                    Back
                  </button>
                  <button
                    className="btn btnPrimary"
                    onClick={continueWithoutRequirements}
                    disabled={loading || !gameQuery.trim()}
                  >
                    Continue
                  </button>
                </div>
              </div>
            ) : null}

            {setupCategory === "pc" ? (
              <div style={{ marginTop: 12 }}>
                <div className="field">
                  <div className="label">PC platform</div>
                  <select className="select" value={pcPlatform} onChange={(e) => setPcPlatform(e.target.value)}>
                    <option value="steam">Steam (requirements fetch supported)</option>
                    <option value="epic">Epic Games Store</option>
                    <option value="gog">GOG</option>
                    <option value="microsoft">Microsoft Store / Xbox App (PC)</option>
                    <option value="battlenet">Battle.net</option>
                    <option value="ea">EA app</option>
                    <option value="ubisoft">Ubisoft Connect</option>
                    <option value="itch">itch.io</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                {pcPlatform === "steam" ? (
                  <>
                    <div className="note" style={{ marginTop: 8 }}>
                      Type a Steam game name to search, then pick one (or use Advanced for URL/AppID).
                    </div>

                    <div className="field">
                      <div className="label">Search Steam game</div>
                      <div className="searchWrap">
                        <input
                          className="input"
                          value={gameQuery}
                          onFocus={() => setGameDropdownOpen(true)}
                          onBlur={() => setTimeout(() => setGameDropdownOpen(false), 120)}
                          onChange={(e) => {
                            lastPickedGameRef.current = "";
                            setGameQuery(e.target.value);
                            setGameSelected(null);
                            setGameDropdownOpen(true);
                          }}
                          placeholder="Start typing (e.g., Final Fantasy...)"
                          autoComplete="off"
                        />
                        {gameDropdownOpen && gameResults.length ? (
                          <div className="searchPopup">
                            {gameResults.map((g) => (
                              <button
                                key={g.id}
                                type="button"
                                className="searchItem"
                                onClick={() => pickGame(g)}
                              >
                                <div className="searchName">{g.name}</div>
                                {g.appid ? <div className="searchMeta">AppID: {g.appid}</div> : null}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {gameSelected?.appid ? (
                      <div className="note">
                        <b>Selected:</b> {gameSelected.name} (AppID {gameSelected.appid})
                      </div>
                    ) : null}

                    <button className="linkBtn" onClick={() => setShowAdvanced((v) => !v)} type="button">
                      {showAdvanced ? "Hide" : "Show"} advanced
                    </button>

                    {showAdvanced ? (
                      <div className="qblock">
                        <div className="qtitle">
                          Advanced <span className="qnote">— manual Steam URL/AppID</span>
                        </div>
                        <div className="field" style={{ marginTop: 8 }}>
                          <input
                            className="input"
                            value={manualInput}
                            onChange={(e) => setManualInput(e.target.value)}
                            placeholder="https://store.steampowered.com/app/... or 271590"
                          />
                        </div>
                      </div>
                    ) : null}

                    <div className="row" style={{ justifyContent: "space-between", marginTop: 14 }}>
                      <button className="btn" onClick={() => setStep(0)} disabled={loading}>
                        Back
                      </button>
                      <button
                        className="btn btnPrimary"
                        onClick={fetchSteam}
                        disabled={loading || !(gameSelected?.appid || manualInput.trim())}
                      >
                        Fetch requirements
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="field" style={{ marginTop: 10 }}>
                      <div className="label">Game name</div>
                      <div className="searchWrap">
                        <input
                          className="input"
                          value={gameQuery}
                          onFocus={() => setGameDropdownOpen(true)}
                          onBlur={() => setTimeout(() => setGameDropdownOpen(false), 120)}
                          onChange={(e) => {
                            lastPickedGameRef.current = "";
                            setGameQuery(e.target.value);
                            setGameSelected(null);
                            setGameDropdownOpen(true);
                          }}
                          placeholder="Type the game title…"
                          autoComplete="off"
                        />
                        {gameDropdownOpen && gameResults.length ? (
                          <div className="searchPopup">
                            {gameResults.map((g) => (
                              <button
                                key={g.id}
                                type="button"
                                className="searchItem"
                                onClick={() => pickGame(g)}
                              >
                                <div className="searchName">{g.name}</div>
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <div className="row" style={{ justifyContent: "space-between", marginTop: 14 }}>
                      <button className="btn" onClick={() => setStep(0)} disabled={loading}>
                        Back
                      </button>
                      <button
                        className="btn btnPrimary"
                        onClick={continueWithoutRequirements}
                        disabled={loading || !gameQuery.trim()}
                      >
                        Continue
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

{step === 2 ? (
          <section className="card">
            <h2>Consent &amp; Scan</h2>

            <p className="muted">
              This scan runs locally to detect your PC specs and check game requirements. Nothing is uploaded by default.
            </p>

            <div className="formRow">
              <label className="checkbox">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>
                  I consent to run this local scan. <strong>(Required)</strong>
                </span>
              </label>
            </div>

            <div className="formRow">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={saveConsentToDb}
                  onChange={(e) => setSaveConsentToDb(e.target.checked)}
                />
                <span>
                  Store my System + OBS settings in my local database to speed up future scans. <em>(Optional)</em>
                </span>
              </label>
            </div>

            <div className="row">
              <button className="btn" onClick={() => setStep(1)} disabled={loading}>
                Back
              </button>

              <button className="btn" onClick={declineAndExit} disabled={loading}>
                Decline &amp; Exit
              </button>

              <button className="btn btnPrimary" onClick={consentAndScan} disabled={loading || !consent}>
                {loading ? "Scanning..." : "Continue & Scan"}
              </button>
            </div>
          </section>
        ) : null}

{step === 3 ? (
  <section className="card">
    <h2>Internet Speed Test (Cloudflare)</h2>

    <p className="muted">
      Optional but recommended. This helps estimate a safe streaming bitrate. You can skip this and continue.
    </p>

    <div className="kvGrid" style={{ marginTop: 12 }}>
      <Kv k="Connection" v={formatNetType(netType)} />
      <Kv k="Provider" v="Cloudflare (embedded)" />
    </div>

    <div style={{ marginTop: 18, display: "flex", justifyContent: "center" }}>
      <button className="btn" onClick={runSpeedTestQuick} disabled={speedRunning}>
        {speedRunning ? "Running..." : "Run speed test"}
      </button>
    </div>

    <div style={{ marginTop: 18 }}>
      <div className="kvGrid">
        <Kv k="Download" v={speed?.downloadMbps == null ? "—" : `${speed.downloadMbps.toFixed(1)} Mbps`} />
        <Kv k="Upload" v={speed?.uploadMbps == null ? "—" : `${speed.uploadMbps.toFixed(1)} Mbps`} />
        <Kv k="Latency" v={speed?.latencyMs == null ? "—" : `${Math.round(speed.latencyMs)} ms`} />
        <Kv k="Jitter" v={speed?.jitterMs == null ? "—" : `${Math.round(speed.jitterMs)} ms`} />
        <Kv k="Colo" v={speed?.colo ?? "—"} />
      </div>
    </div>

    <div className="btnRow">
      <button className="btn" onClick={() => setStep(2)} disabled={loading || speedRunning}>
        Back
      </button>

      <div style={{ display: "flex", gap: 10 }}>
        <button className="btn" onClick={() => setStep(4)} disabled={loading || speedRunning}>
          Skip
        </button>
        <button className="btn primary" onClick={() => setStep(4)} disabled={loading || speedRunning}>
          Continue
        </button>
      </div>
    </div>
  </section>
) : null}



        
{step === 4 ? (
  <div>
    <div className="note">
      <b>Hardware report (from local scan)</b>
    </div>
    <div className="hr" />

    <div className="note" style={{ marginTop: 8 }}>
      These are the main parts detected on your PC during the local scan.
    </div>

    <div style={{ marginTop: 12 }}>
      <div className="qtitle">CPU</div>
      <div className="kvGrid">
        <Kv k="Name" v={sys?.cpu?.model || "—"} />
        <Kv k="Cores" v={sys?.cpu?.cores == null ? "—" : String(sys.cpu.cores)} />
        <Kv k="Threads" v={sys?.cpu?.threads == null ? "—" : String(sys.cpu.threads)} />
        <Kv k="Max Clock" v={sys?.cpu?.maxMHz == null ? "—" : `${sys.cpu.maxMHz} MHz`} />
      </div>
    </div>

    <div style={{ marginTop: 14 }}>
      <div className="qtitle">Memory (RAM)</div>
      <div className="kvGrid">
        <Kv k="Total" v={sys?.memory?.totalGB == null ? "—" : `${sys.memory.totalGB} GB`} />
        <Kv k="Modules" v={Array.isArray(sys?.ramModules) ? String(sys.ramModules.length) : "—"} />
      </div>
      {Array.isArray(sys?.ramModules) && sys.ramModules.length ? (
        <div className="muted" style={{ marginTop: 6 }}>
          {sys.ramModules
            .slice(0, 4)
            .map(
              (m, i) =>
                `#${i + 1} ${m.manufacturer || ""} ${m.capacityGB != null ? m.capacityGB + " GB" : ""} ${
                  m.speedMHz != null ? m.speedMHz + " MHz" : ""
                }`.trim()
            )
            .join(" • ")}
        </div>
      ) : null}
    </div>

    <div style={{ marginTop: 14 }}>
      <div className="qtitle">GPU</div>
      <div className="kvGrid">
        <Kv
          k="Detected"
          v={
            Array.isArray(sys?.gpus) && sys.gpus.length
              ? sys.gpus.map((g) => g?.name).filter(Boolean).join(" / ")
              : "—"
          }
        />
        <Kv
          k="Driver"
          v={
            Array.isArray(sys?.gpus) && sys.gpus.length
              ? sys.gpus.map((g) => g?.driverVersion).filter(Boolean).join(" / ")
              : "—"
          }
        />
      </div>
    </div>

    <div style={{ marginTop: 14 }}>
      <div className="qtitle">Connection</div>
      <div className="kvGrid">
        <Kv k="Type" v={formatNetType(netType)} />
        <Kv
          k="Speed Test"
          v={
            speed?.downloadMbps != null && speed?.uploadMbps != null
              ? `${speed.downloadMbps.toFixed(1)}↓ / ${speed.uploadMbps.toFixed(1)}↑ Mbps`
              : "—"
          }
        />
      </div>
    </div>

    <div style={{ marginTop: 14 }}>
      <div className="qtitle">Motherboard</div>
      <div className="kvGrid">
        <Kv k="Manufacturer" v={sys?.baseboard?.manufacturer || "—"} />
        <Kv k="Product" v={sys?.baseboard?.product || "—"} />
      </div>
    </div>

    <div style={{ marginTop: 14 }}>
      <div className="qtitle">Storage</div>
      {Array.isArray(sys?.disks) && sys.disks.length ? (
        <div className="kvGrid">
          {sys.disks.slice(0, 6).map((d, i) => (
            <Kv key={d.id ?? `${d.model ?? "disk"}-${i}`} k={`Disk ${i + 1}`} v={`${d.model || "Unknown"} (${d.sizeGB == null ? "—" : d.sizeGB + " GB"})`} />
          ))}
        </div>
      ) : (
        <div className="muted">—</div>
      )}
    </div>

    <div style={{ marginTop: 14 }}>
      <div className="qtitle">OS</div>
      <div className="kvGrid">
        <Kv k="Name" v={sys?.os?.name || "—"} />
        <Kv k="Version" v={sys?.os?.version || "—"} />
        <Kv k="Arch" v={sys?.os?.arch || "—"} />
      </div>
    </div>

    <div style={{ marginTop: 14 }}>
      <div className="qtitle">Displays</div>
      {Array.isArray(sys?.displays) && sys.displays.length ? (
        <div className="kvGrid">
          {sys.displays.slice(0, 6).map((d, i) => (
            <Kv
              key={i}
              k={`Display ${i + 1}`}
              v={`${d.name || "Display"} ${d.width && d.height ? `${d.width}×${d.height}` : ""}`.trim()}
            />
          ))}
        </div>
      ) : (
        <div className="muted">—</div>
      )}
    </div>

    <div className="btnRow">
      <button className="btn" onClick={() => setStep(3)} disabled={loading}>
        Back
      </button>
      <button className="btn primary" onClick={() => setStep(5)} disabled={loading}>
        Next
      </button>
    </div>
  </div>
) : null}


            
{step === 5 ? (
          <div>
            <div className="note">
              <b>Export</b>
            </div>
            <div className="hr" />
            <textarea
              className="textarea"
              readOnly
              value={JSON.stringify({ profile, game: gameResult, sys, recommendation, netType, speed }, null, 2)}
              style={{ minHeight: 240 }}
            />
            <div className="row" style={{ justifyContent: "space-between", marginTop: 14 }}>
              <button className="btn" onClick={() => setStep(4)} disabled={loading}>
                Back
              </button>
              <button
                className="btn"
                onClick={() =>
                  navigator.clipboard.writeText(JSON.stringify({ profile, game: gameResult, sys, recommendation, netType, speed }, null, 2))
                }
              >
                Copy
              </button>
            </div>
          </div>
        ) : null}

      {launchpadManageOpen ? (
        <div
          className="modalOverlay"
          role="button"
          tabIndex={0}
          aria-label="Close LaunchPad Manager"
          onMouseDown={closeLaunchpadManage}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") closeLaunchpadManage();
          }}
        >
          <div className="modalCard lpManagerModal" onMouseDown={(e) => e.stopPropagation()}>
            <div className="modalHeader">
              <div className="modalTitle">LaunchPad Manager</div>
              <button className="miniBtn" type="button" onClick={closeLaunchpadManage}>
                Close
              </button>
            </div>
                        <div className="modalBody">
              {lpManageError ? <div className="mutedSmall">{lpManageError}</div> : null}
              {!lpManageError && lpManageLoading ? <div className="mutedSmall">Loading...</div> : null}

              {!lpManageError && !lpManageLoading ? (
                lpManageUrl ? (
                  <iframe className="lpManagerFrame" src={lpManageUrl} title="LaunchPad" />
                ) : (
                <div className="lpManager">
                  <div className="lpManagerBar">
                    <div className="lpTabs">
                      <button
                        type="button"
                        className={"lpTab" + (lpTab === "apps" ? " active" : "")}
                        onClick={() => setLpTab("apps")}
                      >
                        Apps
                      </button>
                      <button
                        type="button"
                        className={"lpTab" + (lpTab === "websites" ? " active" : "")}
                        onClick={() => setLpTab("websites")}
                      >
                        Websites
                      </button>
                    </div>

                    <input
                      className="lpSearch"
                      placeholder="Search..."
                      value={lpFilter}
                      onChange={(e) => setLpFilter(e.target.value)}
                    />

                    <button
                      className={"btn" + (lpDirty ? "" : " btnDisabled")}
                      type="button"
                      onClick={saveLaunchpadOptions}
                      disabled={!lpDirty || lpSaving}
                      title={lpDirty ? "Save dashboard pins" : "No changes"}
                    >
                      {lpSaving ? "Saving..." : "Save"}
                    </button>

                    {lpToast ? <div className="lpToast">{lpToast}</div> : null}
                  </div>

                  <div className="lpManagerList">
                    {(() => {
                      const all = Array.isArray(lpManifest?.apps) ? lpManifest.apps : [];
                      const q = (lpFilter || "").trim().toLowerCase();
                      const filtered = q
                        ? all.filter((x) => String(x?.title || x?.name || "").toLowerCase().includes(q))
                        : all;

                      const list =
                        lpTab === "websites"
                          ? filtered.filter((x) => String(x?.kind || "") === "website")
                          : filtered.filter((x) => String(x?.kind || "app") !== "website");

                      if (!list.length) return <div className="mutedSmall">No items found.</div>;

                      return list.map((item) => {
                        const id = String(item?.id || "").trim();
                        const title = String(item?.title || item?.name || id || "Untitled");
                        const kind = String(item?.kind || "app");
                        const isWebsite = kind === "website";

                        const dashOn = !!lpState.dashboard?.[id];
                        const dlOn = !!lpState.download?.[id];
                        const webOn = !!lpState.websites?.[id];

                        return (
                          <div key={(isWebsite ? "web:" : "app:") + id} className="lpRow">
                            <div className="lpRowMain">
                              <div className="lpRowTitle">{title}</div>
                              <div className="lpRowMeta">
                                {isWebsite
                                  ? String(item?.url || item?.homepageUrl || "")
                                  : String(item?.category || item?.group || "")}
                              </div>
                            </div>

                            <div className="lpRowToggles">
                              {isWebsite ? (
                                <label className="lpToggle">
                                  <input
                                    type="checkbox"
                                    checked={webOn || dashOn}
                                    onChange={(e) => lpSetFlag("websites", id, e.target.checked)}
                                  />
                                  <span>Pinned</span>
                                </label>
                              ) : (
                                <>
                                  <label className="lpToggle">
                                    <input
                                      type="checkbox"
                                      checked={dashOn}
                                      onChange={(e) => lpSetFlag("dashboard", id, e.target.checked)}
                                    />
                                    <span>Dashboard</span>
                                  </label>
                                  <label className="lpToggle">
                                    <input
                                      type="checkbox"
                                      checked={dlOn}
                                      onChange={(e) => lpSetFlag("download", id, e.target.checked)}
                                    />
                                    <span>Downloads</span>
                                  </label>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                  <div className="lpManagerActions">
                    <button className="btn btnPrimary" type="button" onClick={dashboardLaunchFromManager} disabled={lpSaving}>
                      Dashboard Launch
                    </button>
                    <button className="btn" type="button" onClick={closeLaunchpadManage}>
                      Close
                    </button>
                  </div>

                  <div className="lpManagerFoot mutedSmall">
                    These toggles are used by OBS Scanner for the scan checklist.
                  </div>
                </div>
                )
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      </div>
    </div>
  );
}
