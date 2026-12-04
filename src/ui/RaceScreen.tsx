import { useEffect, useRef, useState } from "react";
import { Game, GameConfig, HudState, ScoreRow, FloatingHudSample } from "../game/engine";
import { CATALOG } from "../game/cars";
import { useStore, setState, getState, setSettings, Custom, TimeId, VISUAL_PRESET_LABEL, VisualPresetId, VisualFxConfig, setVisualPreset, setVisualFx } from "../game/store";
import { TIME_LABEL } from "../game/atmosphere";
import { getTrack, TRACKS } from "../game/tracks";
import { HX, HZ, WORLD_W, WORLD_H } from "../game/texas/world";
import { OV_W } from "../game/texas/water";
import { teamPoints, POINTS } from "../game/net";
import { Btn, Chip, Slider, cx, fmtTime } from "./kit";
import type { Nav } from "./nav";

const isTouch = () => typeof window !== "undefined" && (("ontouchstart" in window) || window.matchMedia?.("(pointer: coarse)").matches);

export function RaceScreen({ nav, cfg, externalGame, onExit }: { nav: Nav; cfg: GameConfig; externalGame?: Game | null; onExit?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null); const gameRef = useRef<Game | null>(externalGame || null); const [hud, setHud] = useState<HudState | null>(() => (externalGame ? { ...externalGame.hud } : null)); const [err, setErr] = useState(""); const [results, setResults] = useState<ScoreRow[] | null>(null); const [run, setRun] = useState(0);
  const [showMap, setShowMap] = useState(false);
  const [showStation, setShowStation] = useState(false);
  const [swappingCar, setSwappingCar] = useState(false);
  const [paintFinish, setPaintFinish] = useState<Custom["finish"]>("metallic");
  const bigMapRef = useRef<HTMLCanvasElement>(null);
  const settings = useStore((s) => s.settings);
  useEffect(() => {
    setResults(null); setErr(""); setShowMap(false); setShowStation(false);
    let ownsGame = false;
    let g = externalGame || null;
    if (!g) {
      if (!canvas.current) return;
      g = new Game(canvas.current, cfg);
      ownsGame = true;
    }
    gameRef.current = g;
    g.onFinish = (r) => setResults(r);
    if (ownsGame) {
      g.init().catch((e) => { console.error(e); setErr(String(e?.message || e)); });
    } else {
      setHud({ ...g.hud, board: g.hud.board, tires: g.hud.tires });
    }
    const iv = setInterval(() => {
      if (!g) return;
      setHud({ ...g.hud, board: g.hud.board, tires: g.hud.tires });
      if (!g.hud.nearStation || (g.player && g.player.v.speedKmh > 14)) setShowStation(false);
    }, 66);
    const onKey = (e: KeyboardEvent) => {
      if (!g) return;
      if (e.code === "KeyM" && !e.repeat) setShowMap((v) => !v);
      if (e.code === "Escape" && !e.repeat) setShowMap(false);
      if (e.code === "KeyB" && !e.repeat && g.hud.nearStation && g.state !== "finished") setShowStation((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearInterval(iv);
      window.removeEventListener("keydown", onKey);
      if (ownsGame && g) { g.dispose(); }
      if (gameRef.current === g && ownsGame) gameRef.current = null;
    };
  }, [run, externalGame, cfg.mode, cfg.champIndex, cfg.trackId]); // eslint-disable-line

  useEffect(() => {
    if (!showMap || !bigMapRef.current || !gameRef.current?.world?.texas) return;
    const g = gameRef.current; const tx = g.world.texas!;
    const c = bigMapRef.current; const ctx = c.getContext("2d")!;
    ctx.drawImage(tx.overview.canvas, 0, 0, c.width, c.height);
    const sx = c.width / WORLD_W, sy = c.height / WORLD_H;
    ctx.font = "600 13px system-ui"; ctx.textAlign = "center";
    // Marcador da Largada / Pista Central
    const hx = (tx.home.x + HX) * sx, hz = (tx.home.z + HZ) * sy;
    ctx.fillStyle = "#22c55e"; ctx.strokeStyle = "#000"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(hx, hz, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,0.82)";
    ctx.fillStyle = "#a7f3d0"; ctx.strokeText("Largada · Rodovia Central", hx, hz - 11); ctx.fillText("Largada · Rodovia Central", hx, hz - 11);
    // Marcadores laranjas dos Postos de Gasolina espalhados pelo deserto
    for (const gs of tx.gasStations || []) {
      const gx = (gs.x + HX) * sx, gz = (gs.z + HZ) * sy;
      ctx.fillStyle = "#f97316"; ctx.strokeStyle = "#000"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.rect(gx - 5.5, gz - 5.5, 11, 11); ctx.fill(); ctx.stroke();
      ctx.font = "600 11px system-ui"; ctx.lineWidth = 2.5; ctx.strokeStyle = "rgba(0,0,0,0.85)";
      const label = gs.name.replace("Posto ", "⛽ ");
      ctx.fillStyle = "#fed7aa"; ctx.strokeText(label, gx, gz - 10); ctx.fillText(label, gx, gz - 10);
    }
    // Posição atual do jogador
    const me = g.hud.mapPlayers.find((p) => p.me);
    if (me) {
      const px = (me.x + HX) * sx, py = (me.z + HZ) * sy;
      ctx.save(); ctx.translate(px, py); ctx.rotate(-me.yaw);
      ctx.fillStyle = "#fbbf24"; ctx.strokeStyle = "#000"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(8, 10); ctx.lineTo(0, 5); ctx.lineTo(-8, 10); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }, [showMap, hud?.mapPlayers]);

  useEffect(() => {
    const g = gameRef.current;
    if (!g) return;
    const open = Boolean(showStation && hud?.nearStation && !results && !showMap);
    g.setPitStopOpen(open);
  }, [showStation, hud?.nearStation?.id, results, showMap]);

  useEffect(() => {
    if (!hud?.carId) return;
    const f = getState().customs[hud.carId]?.finish;
    if (f) setPaintFinish(f);
  }, [hud?.carId]);

  const g = gameRef.current;
  const exit = () => {
    if (onExit && !cfg.mp) { onExit(); return; }
    cfg.mp?.backToLobby();
    nav.go(cfg.mp ? "lobby" : "menu");
  };
  const doRestart = () => {
    if (externalGame && !cfg.mp) {
      setResults(null); setShowMap(false); setShowStation(false);
      void externalGame.beginGameplay(cfg);
      return;
    }
    setRun((r) => r + 1);
  };
  const touch = isTouch();
  const onMapClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const wx = ((e.clientX - r.left) / r.width) * WORLD_W - HX;
    const wz = ((e.clientY - r.top) / r.height) * WORLD_H - HZ;
    g?.teleportTo(wx, wz);
    setShowMap(false);
  };
  return (
    <div className={cx("absolute inset-0 fade-in", externalGame ? "pointer-events-none" : "bg-black")}>
      {!externalGame && <canvas ref={canvas} className="absolute inset-0 w-full h-full" />}
      {!externalGame && (!hud || hud.state === "loading") ? <Loading hud={hud} cfg={cfg} err={err} exit={exit} /> : null}
      {hud && hud.state !== "loading" && !results && <Hud hud={hud} game={g!} cfg={cfg} touch={touch} onOpenMap={() => setShowMap(true)} onOpenStation={() => setShowStation((v) => !v)} showStation={showStation} />}
      {showStation && hud?.nearStation && g && (
        <PitStopPanel
          game={g}
          stationName={hud.nearStation.name}
          currentCarId={hud.carId || cfg.carId}
          currentColor={hud.carColor || "#b3121d"}
          finish={paintFinish}
          setFinish={setPaintFinish}
          swapping={swappingCar}
          onSwap={async (id) => { setSwappingCar(true); try { await g.swapPlayerCar(id); } finally { setSwappingCar(false); } }}
          onClose={() => setShowStation(false)}
        />
      )}
      {hud && touch && hud.state !== "loading" && hud.state !== "replay" && !results && <MobileControls game={g!} style={settings.mobileStyle} opacity={settings.ctrlOpacity} sens={settings.sens} />}
      {showMap && hud && hud.state !== "loading" && (
        <div className="absolute inset-0 z-40 pointer-events-auto bg-black/75 backdrop-blur-sm flex items-center justify-center p-6" onClick={() => setShowMap(false)}>
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <canvas ref={bigMapRef} width={1344} height={784} onClick={onMapClick} className="rounded-xl border border-white/20 shadow-2xl cursor-crosshair" style={{ width: "min(92vw, 1080px)", height: "auto", aspectRatio: `${WORLD_W}/${WORLD_H}` }} />
            <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none">
              <div className="rounded-lg bg-black/75 border border-white/15 px-3 py-1.5 text-xs text-white">Clique em qualquer ponto do mapa (24 × 14 km) para teletransportar · <b>M</b> fecha</div>
              <div className="flex gap-2 pointer-events-auto">
                <button onClick={() => { g?.teleportHome(); setShowMap(false); }} className="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-bold px-3 py-1.5 text-xs uppercase tracking-wider cursor-pointer">Ir para Largada / Spawn</button>
                <button onClick={() => setShowMap(false)} className="rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 px-3 py-1.5 text-xs text-white cursor-pointer">Fechar</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {hud?.state === "paused" && !showMap && <Pause game={g!} hud={hud} cfg={cfg} onOpenMap={() => setShowMap(true)} exit={exit} restart={doRestart} />}
      {hud?.state === "replay" && <ReplayBar game={g!} hud={hud} />}
      {results && <Results rows={results} cfg={cfg} nav={nav} exit={exit} restart={doRestart} game={g!} onReplay={() => { g?.startReplay(); setResults(null); }} />}
    </div>
  );
}

function Loading({ hud, cfg, err, exit }: { hud: HudState | null; cfg: GameConfig; err: string; exit: () => void }) {
  const t = getTrack(cfg.trackId); const p = hud?.loadP || 0;
  return (
    <div className="absolute inset-0 bg-[#05070a] grid place-items-center z-30 fade-in">
      <div className="w-[min(560px,88vw)]"><div className="text-[11px] tracking-[.5em]" style={{ color: t.accent }}>CARREGANDO AMBIENTE</div><div className="text-6xl font-bold uppercase leading-none mt-2">{t.name}</div><div className="text-white/50 tracking-widest uppercase text-sm mt-1">{t.sub}</div>
        <div className="mt-8 h-1 bg-white/10 overflow-hidden"><div className="h-full transition-all duration-300" style={{ width: `${p * 100}%`, background: t.accent, boxShadow: `0 0 18px ${t.accent}` }} /></div>
        <div className="flex justify-between text-xs text-white/50 uppercase tracking-widest mt-2"><span>{hud?.loadLabel || "Iniciando"}</span><span>{Math.round(p * 100)}%</span></div>
        <ul className="mt-6 text-sm text-white/45 list-disc pl-5">{t.desc.map((d) => <li key={d}>{d}</li>)}</ul>
        {err && <div className="mt-6 text-red-300 text-sm">Erro ao iniciar: {err}<div className="mt-3"><Btn onClick={exit}>Voltar</Btn></div></div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- HUD
function Minimap({ game }: { game: Game }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!; const ctx = c.getContext("2d")!; const S = c.width; let alive = true;
    const tick = () => {
      if (!alive) return;
      const tx = game.world?.texas;
      const h = game.hud; const me = h.mapPlayers.find((p) => p.me);
      if (!tx || !me) { setTimeout(tick, 150); return; }
      ctx.clearRect(0, 0, S, S);
      ctx.save(); ctx.beginPath(); ctx.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = "#0b2a3d"; ctx.fillRect(0, 0, S, S);
      const k0 = OV_W / WORLD_W;
      const sc = (S / 3800) / k0;
      ctx.translate(S / 2, S / 2);
      ctx.rotate(me.yaw);
      ctx.scale(sc, sc);
      ctx.translate(-(me.x + HX) * k0, -(me.z + HZ) * k0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(tx.overview.canvas, 0, 0);
      // Marcador verde da Casa/Garagem no minimapa + ícones laranjas dos Postos de Gasolina
      ctx.fillStyle = "#22c55e";
      ctx.beginPath(); ctx.arc((tx.home.x + HX) * k0, (tx.home.z + HZ) * k0, 3.2 / sc, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#f97316";
      for (const gs of tx.gasStations || []) {
        const rs = 2.9 / sc;
        ctx.fillRect((gs.x + HX) * k0 - rs, (gs.z + HZ) * k0 - rs, rs * 2, rs * 2);
      }
      ctx.restore();
      // Seta central do jogador
      ctx.fillStyle = "#fbbf24"; ctx.strokeStyle = "#000"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(S / 2, S / 2 - 8); ctx.lineTo(S / 2 + 5.5, S / 2 + 6); ctx.lineTo(S / 2, S / 2 + 3); ctx.lineTo(S / 2 - 5.5, S / 2 + 6); ctx.closePath();
      ctx.fill(); ctx.stroke();
      setTimeout(tick, 60);
    };
    tick(); return () => { alive = false; };
  }, [game]);
  return <canvas ref={ref} width={136} height={136} className="w-full h-full rounded-full block" />;
}

const REEL_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

function FloatingSpeedHud({ game, unit }: { game: Game; unit: string }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const colHRef = useRef<HTMLDivElement>(null);
  const colTRef = useRef<HTMLDivElement>(null);
  const reelHRef = useRef<HTMLDivElement>(null);
  const reelTRef = useRef<HTMLDivElement>(null);
  const reelORef = useRef<HTMLDivElement>(null);
  const digitsWrapRef = useRef<HTMLDivElement>(null);
  const gearRef = useRef<HTMLSpanElement>(null);
  const arcRef = useRef<SVGCircleElement>(null);
  const riseRef = useRef<HTMLDivElement>(null);
  const nitroWrapRef = useRef<HTMLDivElement>(null);
  const nitroBarRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let raf = 0;
    let lastT = performance.now();
    let dispSpd = 0;
    let lastGear = "";
    const sample: FloatingHudSample = {
      visible: false, x: 0.66, y: 0.56, scale: 1, tiltY: -15, tiltZ: 0, side: 1, firstPerson: false,
      speed: 0, rpm01: 0, rpm: 0, gear: "N", ignition: "on", nitro: 1, nitroOn: false, longG: 0, drift: false,
    };
    const arcLen = 112; // arco parcial de 205 graus (r=31)

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
      lastT = now;
      game.sampleFloatingHud(sample, dt);
      const root = rootRef.current;
      if (!root) return;
      if (!sample.visible) {
        root.style.opacity = "0";
        return;
      }
      root.style.opacity = "1";

      // Suavização fluida de velocidade para rolagem vertical contínua ("números subindo")
      const targetSpd = Math.max(0, sample.speed);
      dispSpd += (targetSpd - dispSpd) * (1 - Math.exp(-18 * dt));
      if (targetSpd < 0.35 && dispSpd < 0.45) dispSpd = 0;

      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const px = sample.x * vw;
      const py = sample.y * vh;
      const accelLift = clamp(sample.longG * 7.5 + (sample.nitroOn ? 5 : 0), -4, 11);

      root.style.transform = `translate3d(${px.toFixed(1)}px, ${(py - accelLift).toFixed(1)}px, 0) translate(-50%, -50%) perspective(580px) rotateY(${sample.tiltY.toFixed(2)}deg) rotateZ(${sample.tiltZ.toFixed(2)}deg) scale(${sample.scale.toFixed(3)})`;

      // Rolagem tipo odômetro cinético vertical sem saltos (9 -> 0 contínuo)
      const n = Math.max(0, dispSpd);
      const onesPos = n % 10;
      const rollCarry = Math.max(0, onesPos - 9.0);
      const tensBase = Math.floor(n / 10) % 10;
      const tensPos = tensBase + rollCarry;
      const hundBase = Math.floor(n / 100) % 10;
      const hundPos = hundBase + (tensBase === 9 ? rollCarry : 0);

      if (reelORef.current) reelORef.current.style.transform = `translate3d(0, ${(-onesPos).toFixed(3)}em, 0)`;
      if (reelTRef.current) reelTRef.current.style.transform = `translate3d(0, ${(-tensPos).toFixed(3)}em, 0)`;
      if (reelHRef.current) reelHRef.current.style.transform = `translate3d(0, ${(-hundPos).toFixed(3)}em, 0)`;

      if (colTRef.current) {
        const showT = n >= 9.2;
        colTRef.current.style.width = showT ? "0.60em" : "0em";
        colTRef.current.style.opacity = showT ? "1" : "0";
      }
      if (colHRef.current) {
        const showH = n >= 99.2;
        colHRef.current.style.width = showH ? "0.60em" : "0em";
        colHRef.current.style.opacity = showH ? "1" : "0";
      }

      // Cor dinâmica limpa dos dígitos (branco puro -> ciano no Nitro -> âmbar/coral em altíssima velocidade)
      if (digitsWrapRef.current) {
        digitsWrapRef.current.style.color = sample.nitroOn
          ? "#7dd3fc"
          : n > 290
            ? "#fde68a"
            : "#ffffff";
      }

      // Arco fino flutuante de RPM (sem caixa de fundo)
      if (arcRef.current) {
        const p01 = sample.ignition === "off" ? 0 : clamp(sample.rpm01, 0, 1);
        arcRef.current.style.strokeDashoffset = (arcLen * (1 - p01)).toFixed(2);
        const red = p01 > 0.88;
        const mid = p01 > 0.66;
        arcRef.current.style.stroke = sample.nitroOn ? "#38bdf8" : red ? "#f87171" : mid ? "#fbbf24" : "#f8fafc";
      }

      // Indicador de marcha com animação de subida a cada troca
      const gText = sample.ignition === "off" ? "P" : sample.gear;
      if (gearRef.current && gText !== lastGear) {
        lastGear = gText;
        gearRef.current.textContent = gText;
        gearRef.current.style.color = sample.ignition === "off" ? "rgba(255,255,255,0.45)" : gText === "R" ? "#fcd34d" : "#38bdf8";
        gearRef.current.classList.remove("gear-pop");
        void gearRef.current.offsetWidth;
        gearRef.current.classList.add("gear-pop");
      }

      // Setas sutis de subida cinética quando acelerando forte / Nitro
      if (riseRef.current) {
        const rising = clamp((sample.longG - 0.06) * 2.6 + (sample.nitroOn ? 0.85 : 0), 0, 1);
        riseRef.current.style.opacity = rising.toFixed(2);
      }

      // Filete ultrafino de Nitro (só aparece se em uso ou recarregando)
      if (nitroWrapRef.current && nitroBarRef.current) {
        const showNitro = sample.nitroOn || sample.nitro < 0.985;
        nitroWrapRef.current.style.opacity = showNitro ? "0.92" : "0";
        nitroBarRef.current.style.width = `${Math.round(clamp(sample.nitro, 0, 1) * 100)}%`;
        nitroBarRef.current.style.background = sample.nitroOn ? "#38bdf8" : "rgba(255,255,255,0.75)";
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [game]);

  return (
    <div
      ref={rootRef}
      className="fixed top-0 left-0 pointer-events-none select-none float-hud-shadow will-change-transform transition-opacity duration-200"
      style={{ opacity: 0 }}
    >
      <div className="flex items-center gap-2.5">
        {/* Arco finíssimo de giro + Marcha flutuante sem fundo */}
        <div className="relative w-[56px] h-[56px] grid place-items-center shrink-0">
          <svg viewBox="0 0 72 72" className="w-full h-full -rotate-[195deg] overflow-visible">
            <circle
              cx="36" cy="36" r="31"
              fill="none"
              stroke="rgba(255,255,255,0.20)"
              strokeWidth="2.2"
              strokeDasharray="112 200"
              strokeLinecap="round"
            />
            <circle
              ref={arcRef}
              cx="36" cy="36" r="31"
              fill="none"
              stroke="#f8fafc"
              strokeWidth="2.8"
              strokeDasharray="112 200"
              strokeDashoffset="112"
              strokeLinecap="round"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center leading-none pt-0.5">
            <span ref={gearRef} className="text-[23px] font-extrabold italic tracking-tight text-sky-400">N</span>
            <span className="text-[7px] font-bold tracking-[.26em] text-white/55 uppercase mt-0.5">GEAR</span>
          </div>
        </div>

        {/* Dígitos flutuantes com rolagem vertical contínua ("números subindo") — 100% sem fundo preto */}
        <div className="flex flex-col items-start">
          <div className="flex items-baseline gap-1.5">
            <div
              ref={digitsWrapRef}
              className="flex items-center font-extrabold italic tracking-tight leading-none text-[54px] h-[1em] overflow-hidden digit-reel-mask"
            >
              <div ref={colHRef} className="h-[1em] overflow-hidden transition-[width,opacity] duration-150" style={{ width: 0, opacity: 0 }}>
                <div ref={reelHRef} className="flex flex-col will-change-transform">
                  {REEL_DIGITS.map((d, idx) => <span key={idx} className="h-[1em] leading-[1em] block text-center">{d}</span>)}
                </div>
              </div>
              <div ref={colTRef} className="h-[1em] overflow-hidden transition-[width,opacity] duration-150" style={{ width: 0, opacity: 0 }}>
                <div ref={reelTRef} className="flex flex-col will-change-transform">
                  {REEL_DIGITS.map((d, idx) => <span key={idx} className="h-[1em] leading-[1em] block text-center">{d}</span>)}
                </div>
              </div>
              <div className="h-[1em] w-[0.60em] overflow-hidden">
                <div ref={reelORef} className="flex flex-col will-change-transform">
                  {REEL_DIGITS.map((d, idx) => <span key={idx} className="h-[1em] leading-[1em] block text-center">{d}</span>)}
                </div>
              </div>
            </div>

            {/* Indicador cinético de subida + unidade limpa */}
            <div className="flex flex-col items-start justify-end pb-1">
              <div ref={riseRef} className="relative h-3.5 w-3 overflow-hidden mb-0.5" style={{ opacity: 0 }}>
                <span className="absolute inset-x-0 text-[10px] leading-none font-bold text-sky-300 rise-tick-1">▴</span>
                <span className="absolute inset-x-0 text-[10px] leading-none font-bold text-amber-300 rise-tick-2">▴</span>
              </div>
              <span className="text-[10px] font-bold tracking-[.26em] text-white/75 uppercase leading-none">{unit}</span>
            </div>
          </div>

          {/* Linha minimalista flutuante de Nitro */}
          <div ref={nitroWrapRef} className="w-24 h-[2px] bg-white/20 rounded-full overflow-hidden mt-1 transition-opacity duration-200" style={{ opacity: 0 }}>
            <i ref={nitroBarRef} className="block h-full rounded-full" style={{ width: "100%" }} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Hud({ hud, game, cfg, touch, onOpenMap, onOpenStation, showStation }: { hud: HudState; game: Game; cfg: GameConfig; touch: boolean; onOpenMap: () => void; onOpenStation: () => void; showStation: boolean }) {
  const mpTeams = !!cfg.teams; const show = hud.showRace || !!cfg.mp; const curveDir = hud.curve.dir;
  const wetPct = Math.round(hud.wet * 100), pudPct = Math.round(hud.puddle * 100);
  const ringR = 61, ringC = 2 * Math.PI * ringR;
  const progDash = ringC * (1 - Math.max(0, Math.min(1, hud.progress || 0)));
  const drivingFast = hud.speed > 18;
  return (
    <div className="absolute inset-0 pointer-events-none text-white select-none z-10">
      {/* Velocímetro 3D flutuante clean ao lado do carro (sem fundo preto, números subindo) */}
      <FloatingSpeedHud game={game} unit={hud.unit} />

      {/* Canto superior esquerdo: radar circular limpo + tipografia flutuante sem caixa preta */}
      <div className="absolute top-5 left-5 flex items-center gap-3.5">
        <button onClick={onOpenMap} className="relative w-[126px] h-[126px] rounded-full p-[2px] bg-white/10 backdrop-blur-xs shadow-[0_8px_28px_rgba(0,0,0,0.42)] pointer-events-auto cursor-pointer hover:scale-[1.03] transition-transform" title="Clique ou pressione M para abrir o mapa completo do Texas">
          <div className="w-full h-full rounded-full overflow-hidden">
            <Minimap game={game} />
          </div>
          <svg className="absolute inset-0 -rotate-90 pointer-events-none" viewBox="0 0 126 126">
            <circle cx="63" cy="63" r={ringR} fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="1.5" />
            {show && <circle cx="63" cy="63" r={ringR} fill="none" stroke="#38bdf8" strokeWidth="2.5" strokeDasharray={ringC} strokeDashoffset={progDash} strokeLinecap="round" />}
          </svg>
        </button>
        <div className="flex flex-col gap-1 hud-text-clean">
          <div className="text-[9px] tracking-[.28em] text-amber-300/95 uppercase font-bold">Texas · [M] Mapa</div>
          <div className="text-base font-extrabold tracking-wide leading-tight text-white uppercase">{hud.region || "Deserto do Texas"}</div>
          <div className="text-[10px] tracking-[.2em] text-white/70 uppercase font-semibold">{hud.surface}{hud.lights ? " · Faróis ON" : ""}</div>
          {show && hud.curve.sev > 0.22 && (
            <div className="flex items-center gap-1.5 text-amber-300 mt-0.5">
              <span className="text-lg font-bold leading-none" style={{ transform: `scaleX(${curveDir >= 0 ? 1 : -1})` }}>↱</span>
              <span className="text-xs font-bold tracking-wider tabular-nums">{Math.round(hud.curve.dist)}m</span>
            </div>
          )}
        </div>
      </div>

      {/* Topo centro: telemetria de corrida / drift limpa sem fundo escuro pesado */}
      {(show || cfg.mode === "drift") && (
        <div className="absolute top-5 left-1/2 -translate-x-1/2 flex flex-col items-center hud-text-clean">
          {show && (
            <div className="flex items-center gap-4 text-xs">
              <div className="flex items-baseline gap-1"><span className="text-[9px] tracking-[.24em] text-white/70 uppercase">POS</span><b className="text-xl font-extrabold italic tabular-nums">{hud.pos}</b><span className="text-xs text-white/60">/{hud.total}</span></div>
              {cfg.mode !== "free" && <div className="flex items-baseline gap-1 border-l border-white/25 pl-4"><span className="text-[9px] tracking-[.24em] text-white/70 uppercase">VOLTA</span><b className="text-base font-bold tabular-nums">{hud.lap}/{hud.laps}</b></div>}
              <div className="text-sm font-bold tabular-nums border-l border-white/25 pl-4">{fmtTime(hud.time)}</div>
            </div>
          )}
          {cfg.mode === "drift" && (
            <div className="flex items-baseline gap-2.5 mt-1">
              <span className="text-[10px] tracking-[.34em] text-sky-300 font-bold uppercase">DRIFT</span>
              <span className="text-2xl font-extrabold italic tabular-nums">{Math.round(hud.driftScore).toLocaleString()}</span>
              <span className="text-sm font-bold text-amber-300 tabular-nums">×{hud.driftCombo.toFixed(1)}</span>
            </div>
          )}
        </div>
      )}

      {/* Canto superior direito: horário, atmosfera e FPS em linha limpa sem fundo preto */}
      <div className="absolute top-5 right-6 flex flex-col items-end gap-1.5 hud-text-clean">
        <div className="flex items-center gap-2 text-[10px] tracking-[.2em] uppercase font-semibold">
          <span className="text-white/95">{hud.weather}</span>
          <span className="text-white/45">·</span>
          <span className="text-white/85">{hud.phase} {hud.clock}</span>
          <span className="text-white/45">·</span>
          <span className="text-white/65 tabular-nums">{hud.fps} FPS</span>
        </div>
        {wetPct > 3 && (
          <div className="text-[10px] text-sky-300 tracking-[.2em] uppercase font-semibold">
            Pista molhada {wetPct}%{pudPct > 8 ? ` · poças ${pudPct}%` : ""}
          </div>
        )}
        {show && !showStation && hud.board.length > 0 && (
          <div className="mt-1 flex flex-col gap-0.5 w-48">
            {hud.board.slice(0, 6).map((r) => (
              <div key={r.id} className={cx("flex items-center gap-2 px-2 py-0.5 text-xs rounded-xs", r.isPlayer ? "text-amber-300 font-extrabold" : "text-white/85")}>
                <b className="w-4 tabular-nums">{r.pos}</b>
                {mpTeams && <i className={cx("w-1.5 h-3 rounded-xs", r.team === 1 ? "bg-blue-400" : "bg-red-400")} />}
                <span className="flex-1 truncate uppercase tracking-wider">{r.name}</span>
                <span className="tabular-nums text-[11px] text-white/70">{r.pos === 1 ? "LÍDER" : "+" + r.gap.toFixed(1) + "s"}</span>
              </div>
            ))}
          </div>
        )}
        {show && !showStation && mpTeams && <TeamBar rows={hud.board} />}
      </div>

      {/* Mensagens centrais */}
      {hud.countdown && <div key={hud.countdown} className="absolute inset-0 grid place-items-center"><div className="cd-pop text-[160px] font-bold italic" style={{ textShadow: "0 0 60px rgba(56,189,248,.6)" }}>{hud.countdown}</div></div>}
      {hud.message && <div className="absolute top-[22%] left-1/2 -translate-x-1/2 text-center fade-in"><div className="text-2xl font-bold tracking-[.32em] text-white uppercase hud-text-clean">{hud.message}</div></div>}

      {/* Chave / Ignição limpa quando parado (ou pressione W para partida automática!) */}
      {!hud.onFoot && hud.ignition === "off" && !showStation && (
        <button
          onClick={(e) => { e.currentTarget.blur(); game.toggleIgnition(); }}
          className="pointer-events-auto cursor-pointer absolute bottom-12 left-1/2 -translate-x-1/2 px-5 py-2 rounded-full border border-white/30 bg-white/10 hover:bg-white/20 backdrop-blur-md flex items-center gap-2.5 transition-all hud-text-clean"
        >
          <span className="text-sm leading-none text-amber-300">●</span>
          <span className="text-[11px] font-bold tracking-[.26em] uppercase text-white">Acelere [W] ou clique para ligar</span>
          <kbd className="px-1.5 py-0.5 text-[9px] font-bold rounded border border-white/35 text-amber-200">I</kbd>
        </button>
      )}
      {!hud.onFoot && hud.ignition === "cranking" && (
        <div className="absolute bottom-12 left-1/2 -translate-x-1/2 flex items-center gap-2 hud-text-clean">
          <span className="text-xs text-amber-300 animate-pulse">●</span>
          <span className="text-[11px] font-bold tracking-[.28em] uppercase text-amber-200">Partida V8 Biturbo…</span>
        </div>
      )}

      {/* Canto inferior direito: micro-indicadores dinâmicos sem caixa preta (só acendem quando relevantes) */}
      {!showStation && <div className={cx("absolute right-6 flex flex-col items-end gap-1.5 hud-text-clean", touch ? "bottom-[175px]" : "bottom-5")}>
        <div className="flex items-center gap-2">
          {hud.drift && <span className="text-xs font-extrabold italic tracking-[.24em] text-amber-300 uppercase">DRIFT {Math.abs(Math.round(hud.slip))}°</span>}
          {hud.abs && <span className="text-[10px] font-bold tracking-[.22em] text-amber-300 uppercase">ABS</span>}
          {hud.tcs && <span className="text-[10px] font-bold tracking-[.22em] text-sky-300 uppercase">TCS</span>}
          {hud.esc && <span className="text-[10px] font-bold tracking-[.22em] text-emerald-300 uppercase">ESC</span>}
        </div>
        {(hud.fuel < 0.25 || hud.temp > 104) && (
          <div className="flex items-center gap-3 text-[10px] tracking-[.2em] uppercase font-bold">
            {hud.fuel < 0.25 && <span className="text-red-300">Combustível {Math.round(hud.fuel * 100)}%</span>}
            {hud.temp > 104 && <span className="text-amber-300">{Math.round(hud.temp)}°C</span>}
          </div>
        )}
      </div>}

      {hud.onFoot && (
        <div className="absolute top-[16%] left-1/2 -translate-x-1/2 text-xs uppercase tracking-[.26em] text-amber-300 font-bold fade-in hud-text-clean">
          Modo a pé · W/A/S/D andar · G portas · F entrar no carro
        </div>
      )}

      {/* Banner flutuante do Posto de Gasolina */}
      {!hud.onFoot && hud.nearStation && !showStation && (
        <button
          onClick={(e) => { e.currentTarget.blur(); onOpenStation(); }}
          className="pointer-events-auto cursor-pointer absolute bottom-20 left-1/2 -translate-x-1/2 px-5 py-2.5 rounded-full border border-amber-400/55 bg-zinc-950/75 hover:bg-amber-500/20 backdrop-blur-md flex items-center gap-3 shadow-[0_10px_30px_rgba(0,0,0,0.55)] transition-all hud-text-clean fade-in"
        >
          <span className="text-base leading-none">⛽</span>
          <div className="text-left leading-tight">
            <div className="text-[10px] font-extrabold tracking-[.22em] text-amber-300 uppercase">{hud.nearStation.name}</div>
            <div className="text-[11px] font-bold tracking-[.14em] text-white uppercase">Abastecendo · Trocar Carro & Mudar Cor</div>
          </div>
          <kbd className="px-2 py-0.5 text-[10px] font-extrabold rounded border border-amber-300/60 bg-amber-400/20 text-amber-200">B</kbd>
        </button>
      )}

      {/* Guia discreta de atalhos que desaparece suavemente ao ganhar velocidade */}
      {!touch && (
        <div
          className="absolute bottom-2.5 left-1/2 -translate-x-1/2 text-[9px] tracking-[.26em] text-white/55 uppercase whitespace-nowrap hud-text-clean transition-opacity duration-500"
          style={{ opacity: drivingFast ? 0 : 0.72 }}
        >
          W/A/S/D dirigir · Shift nitro · Espaço freio de mão · C câmera · M mapa · F sair · P pausa
        </div>
      )}
    </div>
  );
}

const STATION_COLORS = [
  "#b3121d", "#0b46b5", "#e8560a", "#f2c200", "#e8e8ea", "#111418",
  "#8c5332", "#2d5a3d", "#9aa0a8", "#38b6ff", "#6a4fd0", "#e84a8a",
];
const FINISH_OPTS: { id: Custom["finish"]; label: string }[] = [
  { id: "gloss", label: "Verniz Alto Brilho" },
  { id: "metallic", label: "Metálico Profundo" },
  { id: "pearl", label: "Perolizado" },
  { id: "satin", label: "Acetinado" },
  { id: "matte", label: "Fosco" },
];

function PitStopPanel({ game, stationName, currentCarId, currentColor, finish, setFinish, swapping, onSwap, onClose }: {
  game: Game; stationName: string; currentCarId: string; currentColor: string;
  finish: Custom["finish"]; setFinish: (f: Custom["finish"]) => void;
  swapping: boolean; onSwap: (id: string) => void; onClose: () => void;
}) {
  const curCar = CATALOG.find((c) => c.id === currentCarId) || CATALOG[0];
  return (
    <div className="fixed right-5 top-16 bottom-5 w-[min(352px,92vw)] z-30 pointer-events-auto rounded-2xl border border-white/15 bg-zinc-950/60 backdrop-blur-xl shadow-[0_24px_64px_rgba(0,0,0,0.62)] p-4 text-white flex flex-col gap-3 overflow-y-auto fade-in">
      {/* Cabeçalho compacto flutuante */}
      <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-[.26em] text-amber-300 uppercase">
            <span>⛽ {stationName}</span>
            <span className="text-emerald-300/90">· 100%</span>
          </div>
          <div className="text-sm font-extrabold tracking-wide text-white truncate mt-0.5">{curCar.name}</div>
          <div className="text-[10px] text-white/50 tracking-wider uppercase">{curCar.maker} · {curCar.cat} · Arraste o carro para girar</div>
        </div>
        <button onClick={onClose} className="shrink-0 rounded-full border border-white/20 bg-white/10 hover:bg-white/20 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider cursor-pointer transition-colors">
          Fechar [B]
        </button>
      </div>

      {/* Especificações em tempo real ao lado do carro parado */}
      <div className="grid grid-cols-4 gap-1.5 text-center">
        {[
          { k: "Potência", v: `${Math.round(curCar.hp)}`, u: "CV" },
          { k: "Máxima", v: `${Math.round(curCar.topSpeed)}`, u: "km/h" },
          { k: "0–100", v: `${curCar.accel.toFixed(1)}`, u: "s" },
          { k: curCar.drive, v: `${Math.round(curCar.mass)}`, u: "kg" },
        ].map((st) => (
          <div key={st.k} className="rounded-lg border border-white/10 bg-white/[0.04] px-1.5 py-1.5">
            <div className="text-[8px] font-bold tracking-[.18em] text-white/45 uppercase truncate">{st.k}</div>
            <div className="text-sm font-extrabold italic leading-tight mt-0.5 tabular-nums">{st.v}<span className="text-[9px] not-italic text-white/55 ml-0.5 font-normal">{st.u}</span></div>
          </div>
        ))}
      </div>

      {/* Pintura ao Vivo (muda em tempo real direto na lataria do carro) */}
      <div className="border-t border-white/10 pt-2.5">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-bold tracking-[.24em] text-white/65 uppercase">Pintura Ao Vivo</span>
          <span className="text-[10px] font-mono text-white/55 uppercase">{currentColor}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {STATION_COLORS.map((hex) => (
            <button
              key={hex}
              onClick={() => game.repaintPlayerCar(hex, finish)}
              className={cx("w-6 h-6 rounded-full border-2 transition-transform cursor-pointer hover:scale-110", currentColor.toLowerCase() === hex ? "border-amber-300 scale-110 shadow-[0_0_10px_rgba(251,191,36,0.75)]" : "border-white/25")}
              style={{ background: hex }}
              title={hex}
            />
          ))}
          <label className="flex items-center gap-1 px-2 py-0.5 rounded-full border border-white/20 bg-white/8 text-[10px] font-bold uppercase tracking-wider cursor-pointer hover:bg-white/15 ml-0.5">
            <span>Cor</span>
            <input
              type="color"
              value={currentColor}
              onInput={(e) => game.repaintPlayerCar((e.target as HTMLInputElement).value, finish)}
              onChange={(e) => game.repaintPlayerCar(e.target.value, finish)}
              className="w-5 h-5 bg-transparent border-0 cursor-pointer p-0"
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-1 mt-2">
          {FINISH_OPTS.map((f) => (
            <button
              key={f.id}
              onClick={() => { setFinish(f.id); game.repaintPlayerCar(currentColor, f.id); }}
              className={cx("px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border cursor-pointer transition-colors", finish === f.id ? "bg-amber-400 text-black border-amber-300" : "bg-white/5 text-white/70 border-white/12 hover:bg-white/12")}
            >
              {f.label.replace(" Alto Brilho", "").replace(" Profundo", "")}
            </button>
          ))}
        </div>
      </div>

      {/* Troca Rápida de Veículo ao Vivo */}
      <div className="border-t border-white/10 pt-2.5 flex-1 flex flex-col min-h-0">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10px] font-bold tracking-[.24em] text-white/65 uppercase">Trocar de Veículo ({CATALOG.length})</span>
          {swapping && <span className="text-[10px] text-amber-300 font-bold animate-pulse">Trocando...</span>}
        </div>
        <div className="flex-1 overflow-y-auto pr-1 space-y-1.5">
          {CATALOG.map((car) => {
            const active = car.id === currentCarId;
            return (
              <button
                key={car.id}
                disabled={swapping}
                onClick={() => onSwap(car.id)}
                className={cx(
                  "w-full text-left rounded-xl border px-3 py-2 transition-all cursor-pointer flex items-center justify-between gap-2.5",
                  active ? "border-amber-400/80 bg-amber-400/15" : "border-white/10 bg-white/[0.03] hover:border-white/30 hover:bg-white/[0.08]",
                  swapping && "opacity-55 cursor-wait"
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-3 h-3 rounded-full border border-white/40 shrink-0" style={{ background: car.color }} />
                  <div className="min-w-0">
                    <div className="font-bold text-xs text-white truncate">{car.name}</div>
                    <div className="text-[10px] text-white/55">{Math.round(car.hp)} CV · {Math.round(car.topSpeed)} km/h · {car.drive}</div>
                  </div>
                </div>
                <span className={cx("text-[9px] font-extrabold tracking-widest uppercase shrink-0 px-2 py-0.5 rounded-full", active ? "bg-amber-400 text-black" : "text-sky-300 bg-sky-400/10")}>
                  {active ? "NO BOX" : "PEGAR"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function TeamBar({ rows }: { rows: ScoreRow[] }) {
  const pts = teamPoints(rows); const tot = Math.max(1, pts[1] + pts[2]);
  return <div className="mt-2 w-56"><div className="flex justify-between text-[11px] tracking-widest"><b className="text-blue-300">AZUL {pts[1]}</b><b className="text-red-300">{pts[2]} VERM.</b></div><div className="flex h-1.5 rounded overflow-hidden mt-0.5"><i className="bg-blue-500" style={{ width: `${(pts[1] / tot) * 100}%` }} /><i className="bg-red-500 flex-1" /></div></div>;
}

// ---------------------------------------------------------------- Controles de toque
function MobileControls({ game, style, opacity, sens }: { game: Game; style: "wheel" | "arrows"; opacity: number; sens: number }) {
  const st = useRef({ steer: 0, throttle: 0, brake: 0, handbrake: false, l: 0, r: 0 }); const [ang, setAng] = useState(0); const wheelRef = useRef<HTMLDivElement>(null); const dragging = useRef(false); const [auto, setAuto] = useState(getState().settings.auto);
  const push = () => { const s = st.current; game.setInputs({ steer: style === "arrows" ? clamp(s.r - s.l, -1, 1) * 0.9 : s.steer, throttle: s.throttle, brake: s.brake, handbrake: s.handbrake, active: true }); };
  useEffect(() => { push(); return () => game.setInputs({ steer: 0, throttle: 0, brake: 0, handbrake: false, active: false }); }, []); // eslint-disable-line
  useEffect(() => { let raf = 0; const loop = () => { raf = requestAnimationFrame(loop); if (!dragging.current && Math.abs(st.current.steer) > 0.005) { st.current.steer *= 0.86; setAng(st.current.steer); push(); } }; loop(); return () => cancelAnimationFrame(raf); }, [style]); // eslint-disable-line
  const wheelMove = (e: React.PointerEvent) => { const r = wheelRef.current!.getBoundingClientRect(); const cx0 = r.left + r.width / 2, cy0 = r.top + r.height / 2; const a = Math.atan2(e.clientX - cx0, -(e.clientY - cy0)); const v = clamp(a / (Math.PI * 0.5) * (0.7 + sens * 0.9), -1, 1); st.current.steer = v; setAng(v); push(); };
  const hold = (key: "throttle" | "brake" | "handbrake" | "l" | "r") => ({
    onPointerDown: (e: React.PointerEvent) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); (st.current as any)[key] = key === "handbrake" ? true : 1; push(); },
    onPointerUp: () => { (st.current as any)[key] = key === "handbrake" ? false : 0; push(); }, onPointerCancel: () => { (st.current as any)[key] = key === "handbrake" ? false : 0; push(); },
  });
  const base = "touch-none rounded-2xl border border-white/30 bg-white/10 backdrop-blur-sm grid place-items-center text-white/90 font-bold select-none active:bg-white/30";
  return (
    <div className="absolute inset-0 z-20 pointer-events-none" style={{ opacity }}>
      <div className="absolute top-3 right-3 flex gap-2 pointer-events-auto">
        <button className={cx(base, "w-11 h-11 text-lg")} onClick={() => game.toggleIgnition()} title="Chave / Ignição">🔑</button>
        <button className={cx(base, "w-11 h-11 text-lg")} onClick={() => game.cycleCam(1)}>🎥</button>
        <button className={cx(base, "w-11 h-11 text-lg")} onClick={() => { game.st.auto = !auto; setAuto(!auto); }} title="Transmissão">{auto ? "A" : "M"}</button>
        <button className={cx(base, "w-11 h-11 text-lg")} onClick={() => game.togglePause()}>❚❚</button>
      </div>
      {style === "wheel" ? (
        <div ref={wheelRef} className="absolute left-5 bottom-5 w-44 h-44 rounded-full pointer-events-auto touch-none" onPointerDown={(e) => { dragging.current = true; (e.target as HTMLElement).setPointerCapture(e.pointerId); wheelMove(e); }} onPointerMove={(e) => dragging.current && wheelMove(e)} onPointerUp={() => (dragging.current = false)} onPointerCancel={() => (dragging.current = false)}>
          <svg viewBox="-100 -100 200 200" className="w-full h-full" style={{ transform: `rotate(${ang * 110}deg)`, transition: dragging.current ? "none" : "transform .05s" }}>
            <circle r="86" fill="rgba(255,255,255,.06)" stroke="rgba(255,255,255,.55)" strokeWidth="9" /><circle r="22" fill="rgba(255,255,255,.2)" stroke="rgba(255,255,255,.6)" strokeWidth="2" />
            {[0, 120, 240].map((a) => <rect key={a} x="-5" y="-84" width="10" height="64" fill="rgba(255,255,255,.4)" transform={`rotate(${a + 180})`} />)}<rect x="-3" y="-90" width="6" height="14" fill="#38bdf8" />
          </svg>
        </div>
      ) : (
        <div className="absolute left-4 bottom-5 flex gap-4 pointer-events-auto"><button className={cx(base, "w-24 h-28 text-5xl")} {...hold("l")}>◀</button><button className={cx(base, "w-24 h-28 text-5xl")} {...hold("r")}>▶</button></div>
      )}
      <div className="absolute right-4 bottom-5 flex items-end gap-3 pointer-events-auto">
        <button className={cx(base, "w-16 h-16 text-xs tracking-widest")} {...hold("handbrake")}>FREIO<br />MÃO</button>
        <button className={cx(base, "w-20 h-28 text-xs tracking-widest border-red-300/50")} {...hold("brake")}>FREIO</button>
        <button className={cx(base, "w-24 h-40 text-xs tracking-widest border-emerald-300/50")} {...hold("throttle")}>ACELERAR</button>
      </div>
      {!auto && <div className="absolute right-4 bottom-[190px] flex gap-2 pointer-events-auto"><button className={cx(base, "w-12 h-12")} onClick={() => (game.pendingDown = true)}>−</button><button className={cx(base, "w-12 h-12")} onClick={() => (game.pendingUp = true)}>+</button></div>}
    </div>
  );
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

// ---------------------------------------------------------------- pausa / replay / resultados
const PAUSE_TIMES: TimeId[] = ["cycle", "dawn", "morning", "noon", "afternoon", "golden", "sunset", "twilight", "night"];
const PAUSE_FX: { key: keyof VisualFxConfig; label: string; min: number; max: number; step: number }[] = [
  { key: "sunIntensity", label: "Intensidade Solar", min: 0.3, max: 2.0, step: 0.05 },
  { key: "sunTemp", label: "Temp. Solar (K)", min: 2800, max: 7500, step: 100 },
  { key: "godRays", label: "God Rays 3D", min: 0, max: 1.8, step: 0.05 },
  { key: "volumetricDensity", label: "Volumetria / Ar", min: 0, max: 1.5, step: 0.05 },
  { key: "lensFlare", label: "Lens Flare", min: 0, max: 1.8, step: 0.05 },
  { key: "cloudShadows", label: "Sombras Nuvens", min: 0, max: 1.5, step: 0.05 },
  { key: "giIntensity", label: "Ilum. Indireta GI", min: 0.2, max: 1.8, step: 0.05 },
  { key: "filmGrain", label: "Film Grain", min: 0, max: 1.5, step: 0.02 },
  { key: "coldGrading", label: "Grading Frio", min: 0, max: 1.5, step: 0.02 },
  { key: "saturation", label: "Saturação", min: 0.3, max: 1.4, step: 0.02 },
  { key: "contrast", label: "Contraste", min: 0.75, max: 1.45, step: 0.02 },
  { key: "bloomStrength", label: "Bloom Suave", min: 0, max: 1.8, step: 0.05 },
  { key: "cloudyDiffuse", label: "Luz Nublada", min: 0, max: 1, step: 0.02 },
  { key: "aoIntensity", label: "Ambient Occlusion", min: 0, max: 1.2, step: 0.02 },
  { key: "motionBlurStrength", label: "Motion Blur", min: 0, max: 1.5, step: 0.05 },
  { key: "fogDensity", label: "Neblina Distante", min: 0.2, max: 2.4, step: 0.05 },
  { key: "wetReflections", label: "Asfalto Molhado", min: 0, max: 1, step: 0.02 },
  { key: "softShadows", label: "Sombras Suaves", min: 0.3, max: 2, step: 0.05 },
  { key: "adaptiveExposure", label: "Exp. Adaptativa", min: 0, max: 1.4, step: 0.05 },
];
function Pause({ game, hud, cfg, onOpenMap, exit, restart }: { game: Game; hud: HudState; cfg: GameConfig; onOpenMap: () => void; exit: () => void; restart: () => void }) {
  const s = useStore((x) => x.settings);
  const storeTime = useStore((x) => x.time);
  const [fxOpen, setFxOpen] = useState(false);
  const curCar = CATALOG.find((c) => c.id === (hud.carId || cfg.carId)) || CATALOG[0];
  const stations = game.world?.texas?.gasStations || [];
  const dmgPct = Math.round((hud.damage || 0) * 100);
  return <div className="absolute inset-0 z-30 pointer-events-auto bg-black/55 backdrop-blur-[2px] grid place-items-center fade-in p-4"><div className="glass p-6 w-[min(520px,95vw)] max-h-[88vh] overflow-auto rounded-sm"><div className="flex items-center justify-between"><div className="text-[11px] tracking-[.5em] text-sky-300">PAUSADO</div><span className="text-[10px] font-mono text-white/60">{hud.fps} FPS</span></div>
    <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-left">
      <div className="rounded border border-white/10 bg-white/[0.04] px-2.5 py-1.5"><div className="text-[8px] tracking-[.22em] text-white/45 uppercase">Veículo</div><div className="text-xs font-bold text-white truncate">{curCar.name}</div></div>
      <div className="rounded border border-white/10 bg-white/[0.04] px-2.5 py-1.5"><div className="text-[8px] tracking-[.22em] text-white/45 uppercase">Região</div><div className="text-xs font-bold text-amber-300 truncate">{hud.region || "Deserto"}</div></div>
      <div className="rounded border border-white/10 bg-white/[0.04] px-2.5 py-1.5"><div className="text-[8px] tracking-[.22em] text-white/45 uppercase">Velocidade</div><div className="text-xs font-bold text-white tabular-nums">{Math.round(hud.speed)} {hud.unit} · {hud.surface}</div></div>
      <div className="rounded border border-white/10 bg-white/[0.04] px-2.5 py-1.5"><div className="text-[8px] tracking-[.22em] text-white/45 uppercase">Clima · Dano</div><div className="text-xs font-bold text-sky-300 truncate">{hud.weather} · {dmgPct}%</div></div>
    </div>
    <div className="mt-3 text-[10px] tracking-[.28em] text-white/55 uppercase">Teletransporte Rápido</div>
    <div className="flex flex-wrap gap-1.5 mt-1.5">
      <Chip active onClick={onOpenMap}>🗺 Abrir Mapa / Clicar p/ Ir [M]</Chip>
      <Chip onClick={() => game.teleportHome()}>🏁 Ir para Largada / Spawn</Chip>
      {stations.slice(0, 5).map((gs) => (
        <Chip key={gs.id} onClick={() => game.teleportTo(gs.x, gs.z)}>⛽ {gs.name.replace("Posto ", "").split("·")[0].trim()}</Chip>
      ))}
    </div>
    <div className="mt-3 text-[10px] tracking-[.28em] text-white/55 uppercase">Horário & Ciclo Solar ({hud.phase} · {hud.clock})</div>
    <div className="flex flex-wrap gap-1.5 mt-1.5">
      {PAUSE_TIMES.map((t) => (
        <Chip key={t} active={storeTime === t} onClick={() => { setState({ time: t }); game.atm.setTime(t); game.atm.snap(); }}>{TIME_LABEL[t]}</Chip>
      ))}
    </div>
    <div className="mt-3 text-[10px] tracking-[.28em] text-white/55 uppercase">Estética & Iluminação Solar</div>
    <div className="flex flex-wrap gap-1.5 mt-1.5">
      {(["solar", "gta4", "cinematic", "natural", "noir"] as Exclude<VisualPresetId, "custom">[]).map((p) => (
        <Chip key={p} active={s.visualPreset === p} onClick={() => setVisualPreset(p)}>{VISUAL_PRESET_LABEL[p]}</Chip>
      ))}
      {s.visualPreset === "custom" && <Chip active>{VISUAL_PRESET_LABEL.custom}</Chip>}
    </div>
    <button onClick={() => setFxOpen((v) => !v)} className="mt-2 w-full text-left text-[11px] tracking-wider uppercase text-sky-300 hover:text-sky-200 flex items-center justify-between py-1 border-b border-white/10">
      <span>Ajustar Iluminação Solar & Efeitos ({PAUSE_FX.length})</span><span>{fxOpen ? "▲" : "▼"}</span>
    </button>
    {fxOpen && <div className="grid gap-1.5 mt-2.5 pr-1">
      {PAUSE_FX.map((f) => (
        <div key={f.key} className="flex items-center justify-between gap-2 text-xs">
          <span className="text-white/75 w-36 shrink-0">{f.label}</span>
          <Slider
            value={s.visualFx[f.key]}
            min={f.min}
            max={f.max}
            step={f.step}
            onChange={(v) => {
              if (f.key === "bloomStrength" && v > 0.01 && !s.bloom) setSettings({ bloom: true });
              if (f.key === "motionBlurStrength" && v > 0.01 && !s.motionBlur) setSettings({ motionBlur: true });
              setVisualFx({ [f.key]: v });
            }}
          />
        </div>
      ))}
    </div>}
    <div className="grid gap-2 mt-4">
      <Btn kind="primary" onClick={() => game.togglePause()}>Continuar</Btn><Btn onClick={() => { game.cycleCam(1); }}>Trocar câmera · {game.hud.camName}</Btn><Btn onClick={() => { game.resetCar(); game.togglePause(); }}>Reposicionar carro</Btn><Btn onClick={restart}>Reiniciar</Btn><Btn kind="danger" onClick={exit}>Sair</Btn></div></div></div>;
}
function ReplayBar({ game, hud }: { game: Game; hud: HudState }) {
  return <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-30 pointer-events-auto glass px-5 py-3 rounded-full flex items-center gap-4"><span className="text-[11px] tracking-[.4em] text-sky-300">REPLAY AUTOMÁTICO</span>
    <div className="w-60 h-1 bg-white/15 rounded"><i className="block h-full bg-sky-400" style={{ width: `${(hud.replayT / Math.max(1, hud.replayLen)) * 100}%` }} /></div>
    {[0.25, 0.5, 1, 2].map((s) => <button key={s} onClick={() => (game.replaySpeed = s)} className={cx("text-xs px-2 py-1 rounded border cursor-pointer", game.replaySpeed === s ? "bg-sky-400 text-black border-sky-400" : "border-white/20")}>{s}x</button>)}
    <Btn onClick={() => game.exitReplay()}>Sair do replay</Btn></div>;
}
const CHAMP_PTS = [25, 18, 15, 12, 10, 8, 6, 4];
function Results({ rows, cfg, nav, exit, restart, game, onReplay }: { rows: ScoreRow[]; cfg: GameConfig; nav: Nav; exit: () => void; restart: () => void; game: Game; onReplay: () => void }) {
  const mp = !!cfg.mp; const teams = !!cfg.teams; const tp = teams ? teamPoints(rows) : null; const win = tp ? (tp[1] === tp[2] ? 0 : tp[1] > tp[2] ? 1 : 2) : 0; const me = rows.find((r) => r.isPlayer);
  const champ = cfg.mode === "championship"; const idx = cfg.champIndex || 0; const prev = champ && idx > 0 ? getState().profile.champ.total || 0 : 0; const gain = champ ? CHAMP_PTS[(me?.pos || 1) - 1] || 0 : 0; const total = prev + gain;
  useEffect(() => { if (champ) setState((s) => ({ profile: { ...s.profile, champ: { ...s.profile.champ, total } } })); }, []); // eslint-disable-line
  const nextTrack = TRACKS[(TRACKS.findIndex((t) => t.id === cfg.trackId) + 1) % TRACKS.length];
  return (
    <div className="absolute inset-0 z-30 pointer-events-auto bg-black/70 backdrop-blur-md grid place-items-center fade-in overflow-auto"><div className="glass w-[min(720px,94vw)] p-8 rounded-sm my-6">
      <div className="text-[11px] tracking-[.5em] text-sky-300 uppercase">{teams ? "Resultado por equipe" : champ ? `Campeonato · corrida ${idx + 1}/3` : "Resultado final"}</div>
      {teams && <div className="mt-3 text-center"><div className={cx("text-5xl font-bold uppercase tracking-wider", win === 1 ? "text-blue-300" : win === 2 ? "text-red-300" : "text-white")}>{win === 0 ? "Empate" : win === 1 ? "Equipe azul venceu" : "Equipe vermelha venceu"}</div><div className="flex justify-center gap-10 mt-2 text-3xl font-bold"><span className="text-blue-300">{tp![1]} pts</span><span className="text-white/30">×</span><span className="text-red-300">{tp![2]} pts</span></div></div>}
      {!teams && <div className="text-6xl font-bold mt-2">{me?.pos}º <span className="text-2xl text-white/50">de {rows.length}</span></div>}
      <div className="mt-4">{rows.map((r) => <div key={r.id} className={cx("flex items-center gap-3 py-2 px-3 border-b border-white/5", r.isPlayer && "bg-sky-400/15")}><b className="w-6 text-xl">{r.pos}</b>{teams && <i className={cx("w-1.5 h-6 rounded-sm", r.team === 1 ? "bg-blue-500" : "bg-red-500")} />}<span className="flex-1 uppercase tracking-widest">{r.name}</span><span className="text-white/50 text-sm tabular-nums">{r.finished ? fmtTime(r.time) : "não finalizou"}</span><span className="text-white/50 text-sm tabular-nums w-24 text-right">melhor {fmtTime(r.best)}</span><b className="w-14 text-right text-sky-300 tabular-nums">{teams || mp ? "+" + (POINTS[r.pos - 1] || 0) : champ ? "+" + (CHAMP_PTS[r.pos - 1] || 0) : ""}</b></div>)}</div>
      {champ && <div className="mt-3 text-sm text-white/70 uppercase tracking-widest">Pontos no campeonato: <b className="text-white">{total}</b> (+{gain})</div>}
      <div className="flex flex-wrap gap-2 mt-6"><Btn onClick={onReplay}>▶ Replay</Btn>
        {!mp && !(champ && idx < 2) && <Btn onClick={restart}>Correr novamente</Btn>}
        {champ && idx < 2 && <Btn kind="primary" onClick={() => { setState({ track: nextTrack.id, weather: nextTrack.weather, time: nextTrack.time }); nav.startRace({ mode: "championship", trackId: nextTrack.id, weather: nextTrack.weather, time: nextTrack.time, champIndex: idx + 1 }); }}>Próxima corrida · {nextTrack.name}</Btn>}
        <Btn kind={champ && idx < 2 ? "ghost" : "primary"} onClick={() => { if (game) game.dispose(); exit(); }}>{mp ? "Voltar à sala" : "Menu principal"}</Btn></div>
    </div></div>
  );
}
