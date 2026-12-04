import { useCallback, useEffect, useRef, useState } from "react";
import { Showroom } from "./game/showroom";
import { Game, type GameConfig } from "./game/engine";
import { setShowroom } from "./ui/kit";
import { getState, useStore } from "./game/store";
import type { NetSession } from "./game/net";
import type { Nav, Screen } from "./ui/nav";
import { MainMenu, PlaySetup, Profile } from "./ui/Menu";
import { TrackSelect } from "./ui/Tracks";
import { Garage, Customize } from "./ui/Garage";
import { Settings } from "./ui/Settings";
import { MpMenu, Lobby } from "./ui/Multiplayer";
import { RaceScreen } from "./ui/RaceScreen";
import { ensureAudio, startMusic, stopMusic } from "./game/audio";

export default function App() {
  const [screen, setScreen] = useState<Screen>(() => (new URLSearchParams(location.search).get("room") ? "mp" : "menu"));
  const [mp, setMp] = useState<NetSession | null>(null);
  const [raceCfg, setRaceCfg] = useState<GameConfig | null>(null);
  const [tab, setTab] = useState("Gráficos");
  const [gsel, setGsel] = useState(false);
  const [engineReady, setEngineReady] = useState(false);
  const [bootProg, setBootProg] = useState({ p: 0, label: "Preparando cenário…" });
  const [bootErr, setBootErr] = useState("");
  const [menuExiting, setMenuExiting] = useState(false);
  const [soloGame, setSoloGame] = useState<Game | null>(null);

  const soloCanvas = useRef<HTMLCanvasElement>(null);
  const soloGameRef = useRef<Game | null>(null);
  const lobbyCanvas = useRef<HTMLCanvasElement>(null);
  const lobbySrRef = useRef<Showroom | null>(null);
  const scr = useRef<Screen>(screen); scr.current = screen;

  const isMpRace = screen === "race" && Boolean(raceCfg?.mp);
  const useSoloEngine = screen !== "lobby" && !isMpRace;
  const resSetting = useStore((s) => s.settings.res);
  const qualitySetting = useStore((s) => s.settings.quality);

  // Motor 3D principal único — já abre no cenário do jogo com o pôr do sol e inicia gameplay instantaneamente sem tela de loading
  useEffect(() => {
    if (!useSoloEngine || !soloCanvas.current) return;
    const st = getState();
    const g = new Game(soloCanvas.current, {
      mode: st.mode,
      trackId: st.track,
      weather: st.weather,
      time: st.time,
      laps: st.laps,
      aiCount: st.aiCount,
      carId: st.selectedCar,
      menuPreview: true,
    });
    soloGameRef.current = g;
    setSoloGame(g);
    g.onProgress = (p, label) => setBootProg({ p, label });
    g.onReady = () => {
      setShowroom(g);
      setEngineReady(true);
    };
    g.init().catch((e) => {
      console.error(e);
      setBootErr(String(e?.message || e));
    });
    return () => {
      g.dispose();
      soloGameRef.current = null;
      setSoloGame(null);
      setShowroom(null);
      setEngineReady(false);
    };
  }, [useSoloEngine]);

  // Sala multiplayer multi-carros usa o palco Showroom dedicado apenas enquanto na tela Lobby
  useEffect(() => {
    if (screen !== "lobby" || !lobbyCanvas.current) return;
    let s: Showroom | null = null;
    try {
      s = new Showroom(lobbyCanvas.current);
      lobbySrRef.current = s;
      setShowroom(s);
    } catch (e) { console.error(e); }
    return () => {
      s?.dispose();
      lobbySrRef.current = null;
      if (soloGameRef.current) setShowroom(soloGameRef.current);
      else setShowroom(null);
    };
  }, [screen]);

  useEffect(() => {
    soloGameRef.current?.resize();
  }, [resSetting, qualitySetting]);

  const go = useCallback((s: Screen) => {
    setMenuExiting(false);
    scr.current = s;
    setScreen(s);
    if (s !== "race" && soloGameRef.current && soloGameRef.current.menuActive === false) {
      void soloGameRef.current.returnToMenu();
    }
  }, []);

  const exitToMenu = useCallback(() => {
    setMenuExiting(false);
    scr.current = "menu";
    setScreen("menu");
    void soloGameRef.current?.returnToMenu();
  }, []);

  const startRace = useCallback((p: Partial<GameConfig>) => {
    const st = getState();
    ensureAudio();
    stopMusic();
    const cfg: GameConfig = {
      mode: st.mode,
      trackId: st.track,
      weather: st.weather,
      time: st.time,
      laps: st.laps,
      aiCount: st.aiCount,
      carId: st.selectedCar,
      ...p,
    } as GameConfig;
    if (cfg.mode === "timetrial" || cfg.mode === "free" || cfg.mode === "explore" || cfg.mode === "drift") cfg.aiCount = 0;
    setRaceCfg(cfg);
    if (!cfg.mp && soloGameRef.current && engineReady) {
      if (scr.current === "menu") {
        setMenuExiting(true);
        setTimeout(() => setMenuExiting(false), 340);
      }
      scr.current = "race";
      setScreen("race");
      void soloGameRef.current.beginGameplay(cfg);
      return;
    }
    scr.current = "race";
    setScreen("race");
  }, [engineReady]);

  const nav: Nav = { go, startRace, mp, setMp, screen, settingsTab: tab, setSettingsTab: setTab, garageSelect: gsel, setGarageSelect: setGsel };

  useEffect(() => {
    if (screen === "menu" && engineReady) startMusic("menu");
  }, [screen, engineReady]);

  // ESC retorna ao menu principal a partir de qualquer sub-tela do menu
  useEffect(() => {
    const subScreens: Screen[] = ["play", "tracks", "garage", "custom", "settings", "profile", "mp"];
    if (!subScreens.includes(screen)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        e.preventDefault();
        go("menu");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screen, go]);

  const dark = ["settings", "tracks", "custom", "play", "profile", "mp", "lobby"].includes(screen);
  const showMenu = screen === "menu" || menuExiting;
  const soloRaceActive = screen === "race" && !isMpRace && raceCfg;

  return (
    <div className="fixed inset-0 bg-black overflow-hidden">
      {useSoloEngine && <canvas ref={soloCanvas} className="absolute inset-0 w-full h-full" />}
      {screen === "lobby" && <canvas ref={lobbyCanvas} className="absolute inset-0 w-full h-full" />}

      {screen !== "race" && dark && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              screen === "settings"
                ? "rgba(0,0,0,.38)"
                : "linear-gradient(90deg, rgba(3,5,8,.46), transparent 36%, transparent 72%, rgba(3,5,8,.46))",
          }}
        />
      )}

      {engineReady && (
        <>
          {showMenu && <MainMenu nav={nav} fadingOut={menuExiting} />}
          {screen === "play" && <PlaySetup nav={nav} />}
          {screen === "tracks" && <TrackSelect nav={nav} />}
          {screen === "garage" && <Garage nav={nav} />}
          {screen === "custom" && <Customize nav={nav} />}
          {screen === "settings" && <Settings nav={nav} />}
          {screen === "profile" && <Profile nav={nav} />}
          {screen === "mp" && <MpMenu nav={nav} />}
        </>
      )}

      {screen === "lobby" && <Lobby nav={nav} />}

      {soloRaceActive && soloGame && (
        <RaceScreen key="solo-live" nav={nav} cfg={raceCfg!} externalGame={soloGame} onExit={exitToMenu} />
      )}
      {isMpRace && raceCfg && (
        <RaceScreen key={raceCfg.trackId + raceCfg.mode + (raceCfg.seed || 0)} nav={nav} cfg={raceCfg} />
      )}

      {/* Véu inicial apenas na primeira abertura da página enquanto o mundo 3D aquece */}
      {useSoloEngine && !engineReady && (
        <div className="absolute inset-0 bg-[#05070a] grid place-items-center z-40">
          <div className="w-[min(460px,84vw)]">
            <div className="flex items-stretch gap-3">
              <div className="w-[3px] my-1 -skew-x-[18deg] bg-amber-400 shadow-[0_0_18px_rgba(251,191,36,0.9)] rounded-full" />
              <div>
                <div className="text-4xl font-black italic uppercase tracking-[0.14em] leading-none text-white">APEX</div>
                <div className="text-xs font-medium italic uppercase tracking-[0.68em] text-white/75 mt-1 pl-0.5">ROAM</div>
              </div>
            </div>
            <div className="mt-7 h-[2px] bg-white/10 overflow-hidden rounded-full">
              <div
                className="h-full bg-amber-400 shadow-[0_0_16px_rgba(251,191,36,0.9)] transition-all duration-300"
                style={{ width: `${Math.round(bootProg.p * 100)}%` }}
              />
            </div>
            <div className="flex justify-between text-[11px] text-white/55 uppercase tracking-[0.22em] mt-2">
              <span>{bootProg.label}</span>
              <span>{Math.round(bootProg.p * 100)}%</span>
            </div>
            {bootErr && <div className="mt-4 text-red-300 text-xs">{bootErr}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
