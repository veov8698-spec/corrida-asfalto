import { useEffect, useState } from "react";
import { useStore, setState } from "../game/store";
import { getTrack, TRACKS } from "../game/tracks";
import { WEATHER_LABEL, TIME_LABEL } from "../game/atmosphere";
import { Btn, Title, BackBtn, getShowroom, specOf, fmtTime, Thumb, cx } from "./kit";
import type { Nav } from "./nav";
import { ensureAudio, startMusic, uiClick } from "../game/audio";
import type { Mode } from "../game/store";

type MenuActionId = "play" | "garage" | "modes" | "settings" | "controls" | "stats";

function MenuIcon({ id, active }: { id: MenuActionId; active: boolean }) {
  const cls = cx("w-[17px] h-[17px] shrink-0 transition-transform duration-200", active ? "text-amber-200 scale-110" : "text-white/70");
  switch (id) {
    case "play":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" className={cls}>
          <polyline points="9 6 16 12 9 18" />
        </svg>
      );
    case "garage":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cls}>
          <path d="M3 14l2-5.5A2 2 0 0 1 6.9 7h10.2a2 2 0 0 1 1.9 1.5L21 14" />
          <path d="M2 14h20v4a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1v-1H6v1a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4z" />
          <circle cx="6.5" cy="14.5" r="1" fill="currentColor" />
          <circle cx="17.5" cy="14.5" r="1" fill="currentColor" />
        </svg>
      );
    case "modes":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cls}>
          <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
          <line x1="4" y1="22" x2="4" y2="15" />
        </svg>
      );
    case "settings":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cls}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case "controls":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cls}>
          <rect x="2" y="6" width="20" height="12" rx="4" />
          <path d="M6 12h4M8 10v4" />
          <circle cx="15.5" cy="11" r="0.8" fill="currentColor" />
          <circle cx="17.5" cy="13" r="0.8" fill="currentColor" />
        </svg>
      );
    case "stats":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cls}>
          <path d="M18 20V10M12 20V4M6 20v-6" />
        </svg>
      );
  }
}

const MENU_ITEMS: { id: MenuActionId; label: string }[] = [
  { id: "play", label: "JOGAR" },
  { id: "garage", label: "GARAGEM" },
  { id: "modes", label: "MODOS E CLIMA" },
  { id: "settings", label: "CONFIGURAÇÕES" },
  { id: "controls", label: "CONTROLES" },
  { id: "stats", label: "ESTATÍSTICAS" },
];

export function MainMenu({ nav, fadingOut = false }: { nav: Nav; fadingOut?: boolean }) {
  const car = useStore((s) => s.selectedCar); const imp = useStore((s) => s.imported);
  const mode = useStore((s) => s.mode); const time = useStore((s) => s.time);
  const spec = specOf(car, imp);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    const sr = getShowroom();
    sr?.setMode("menu");
    sr?.setCars([{ id: car }], 0);
  }, [car, imp.length]);

  const runAction = (id: MenuActionId) => {
    ensureAudio();
    uiClick(id === "play" ? 720 : 620, 0.045);
    if (id === "play") {
      nav.startRace({});
      return;
    }
    startMusic("menu");
    if (id === "garage") { nav.setGarageSelect(true); nav.go("garage"); }
    else if (id === "modes") { nav.go("play"); }
    else if (id === "settings") { nav.setSettingsTab("Gráficos"); nav.go("settings"); }
    else if (id === "controls") { nav.setSettingsTab("Controles"); nav.go("settings"); }
    else if (id === "stats") { nav.go("profile"); }
  };

  useEffect(() => {
    if (fadingOut) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        ensureAudio(); uiClick(520, 0.025);
        setActiveIdx((i) => (i + 1) % MENU_ITEMS.length);
      } else if (e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        ensureAudio(); uiClick(520, 0.025);
        setActiveIdx((i) => (i - 1 + MENU_ITEMS.length) % MENU_ITEMS.length);
      } else if (e.code === "Enter" || e.code === "Space") {
        e.preventDefault();
        runAction(MENU_ITEMS[activeIdx].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeIdx, fadingOut]); // eslint-disable-line

  const modeName = MODES.find((m) => m.id === mode)?.name || "Corrida livre";

  return (
    <div
      className={cx(
        "absolute inset-0 select-none overflow-hidden transition-all duration-300 ease-out",
        fadingOut ? "opacity-0 -translate-x-4 pointer-events-none" : "opacity-100 fade-in"
      )}
    >
      {/* Vinhetas cinematográficas apenas na borda esquerda e rodapé — sol, horizonte, pista e carro ficam 100% livres */}
      <div className="absolute inset-y-0 left-0 w-[48vw] bg-gradient-to-r from-black/72 via-black/30 to-transparent pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-black/75 via-black/25 to-transparent pointer-events-none" />

      {/* Coluna principal esquerda no estilo cinema */}
      <div className="absolute left-7 sm:left-14 top-9 sm:top-12 bottom-6 flex flex-col justify-between z-10 w-[min(360px,84vw)] pointer-events-none">
        {/* Logotipo inclinado com barra dourada brilhante */}
        <div className="flex items-stretch gap-3.5 slide-in pointer-events-auto">
          <div className="w-[3.5px] my-1 -skew-x-[18deg] bg-gradient-to-b from-amber-200 via-amber-400 to-orange-500 shadow-[0_0_22px_rgba(251,191,36,0.95)] rounded-full" />
          <div className="flex flex-col">
            <h1 className="text-5xl sm:text-[58px] font-black italic uppercase tracking-[0.11em] leading-[0.84] text-white drop-shadow-[0_6px_26px_rgba(0,0,0,0.88)]">
              APEX
            </h1>
            <div className="text-[13px] sm:text-[15px] font-medium italic uppercase tracking-[0.74em] text-white/90 pl-1.5 mt-1.5 drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)]">
              ROAM
            </div>
          </div>
        </div>

        {/* Pilha vertical minimalista de navegação */}
        <nav className="flex flex-col gap-1 my-auto py-4 pointer-events-auto" aria-label="Menu principal">
          {MENU_ITEMS.map((item, idx) => {
            const active = activeIdx === idx;
            return (
              <button
                key={item.id}
                onMouseEnter={() => { if (activeIdx !== idx) { setActiveIdx(idx); ensureAudio(); uiClick(500, 0.02); } }}
                onFocus={() => setActiveIdx(idx)}
                onClick={() => runAction(item.id)}
                className={cx(
                  "group relative flex items-center gap-4 px-4 h-11 text-left transition-all duration-200 cursor-pointer border-l-[3px]",
                  active
                    ? "border-amber-300 bg-gradient-to-r from-amber-500/80 via-amber-400/26 to-transparent text-white shadow-[0_0_26px_rgba(245,158,11,0.32)]"
                    : "border-transparent text-white/75 hover:text-white hover:bg-white/[0.04]"
                )}
              >
                <MenuIcon id={item.id} active={active} />
                <span
                  className={cx(
                    "uppercase tracking-[0.22em] transition-all duration-200",
                    active ? "text-[15px] font-extrabold text-white" : "text-[14px] font-semibold text-white/78"
                  )}
                  style={{ textShadow: "0 2px 10px rgba(0,0,0,0.88)" }}
                >
                  {item.label}
                </span>
              </button>
            );
          })}

          {/* Linha sutil do veículo atual e atalho Online sem poluir a tela */}
          <div className="mt-4 pl-4 flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.2em] text-white/60 drop-shadow">
            <span className="text-amber-300/90 font-bold">{spec.name}</span>
            <span className="text-white/30">·</span>
            <span>{modeName}</span>
            <span className="text-white/30">·</span>
            <button
              onClick={() => { ensureAudio(); uiClick(620, 0.04); startMusic("menu"); nav.go("mp"); }}
              className="text-white/75 hover:text-amber-300 underline decoration-white/25 underline-offset-4 transition-colors cursor-pointer"
            >
              Online
            </button>
            <span className="hidden sm:inline text-white/30">· {TIME_LABEL[time === "cycle" ? "golden" : time]}</span>
          </div>
        </nav>

        <div className="h-8" />
      </div>

      {/* Rodapé cinematográfico em linha única */}
      <footer className="absolute left-7 sm:left-14 right-7 sm:right-14 bottom-5 z-10 flex items-center gap-5 pointer-events-none">
        <span className="text-[11px] font-semibold italic uppercase tracking-[0.36em] text-white/75 whitespace-nowrap drop-shadow">
          ACELERE SUA LENDA
        </span>
        <div className="flex-1 h-px bg-gradient-to-r from-white/25 via-white/15 to-white/25" />
        <div className="hidden sm:flex items-center gap-4 text-[11px] tracking-[0.16em] text-white/80 drop-shadow">
          <span className="inline-flex items-center gap-1.5">
            <kbd className="px-1.5 py-0.5 rounded-full bg-white text-black font-black text-[9px] leading-none shadow">ENTER</kbd>
            <span>Selecionar</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="px-1.5 py-0.5 rounded-full bg-white text-black font-black text-[9px] leading-none shadow">ESC</kbd>
            <span>Voltar</span>
          </span>
        </div>
      </footer>

      <div className="hidden" aria-hidden><Thumb id={car} className="w-1 h-1" /></div>
    </div>
  );
}

const MODES: { id: Mode; name: string; desc: string }[] = [
  { id: "quick", name: "Corrida rápida", desc: "Corra contra adversários de IA com voltas configuráveis." },
  { id: "championship", name: "Campeonato", desc: "Três corridas em pistas diferentes, pontuação acumulada." },
  { id: "timetrial", name: "Contra o relógio", desc: "Sem adversários. Bata seu recorde de volta." },
  { id: "free", name: "Corrida livre", desc: "Dirija sem pressão, com o clima que quiser." },
  { id: "drift", name: "Drift", desc: "Pontue com ângulo, velocidade e combos de derrapagem." },
  { id: "explore", name: "Exploração", desc: "Mundo aberto — saia da estrada e explore o terreno." },
];
export function PlaySetup({ nav }: { nav: Nav }) {
  const mode = useStore((s) => s.mode); const car = useStore((s) => s.selectedCar); const imp = useStore((s) => s.imported); const track = getTrack(useStore((s) => s.track));
  const laps = useStore((s) => s.laps); const weather = useStore((s) => s.weather); const time = useStore((s) => s.time);
  useEffect(() => { const sr = getShowroom(); sr?.setMode("menu"); sr?.setCars([{ id: car }], 0); }, [car]);
  const spec = specOf(car, imp);
  return (
    <div className="absolute inset-0 fade-in"><div className="vignette" /><BackBtn onClick={() => nav.go("menu")} />
      <div className="absolute left-8 top-16 bottom-8 w-[min(420px,92vw)] bg-zinc-950/65 backdrop-blur-xl border border-white/12 rounded-2xl p-6 overflow-auto slide-in">
        <Title sub="Modo de jogo">Jogar</Title>
        <div className="grid grid-cols-1 gap-2">
          {MODES.map((m) => (
            <button key={m.id} onClick={() => { uiClick(); setState({ mode: m.id }); }} className={`text-left p-3 border rounded-xl transition-all cursor-pointer ${mode === m.id ? "border-amber-400/70 bg-amber-400/12" : "border-white/10 hover:border-white/25 bg-white/[.03]"}`}>
              <div className="flex justify-between"><b className="uppercase tracking-widest text-sm">{m.name}</b>{mode === m.id && <span className="text-amber-300 text-[10px] font-bold tracking-widest">ATIVO</span>}</div><div className="text-xs text-white/55 mt-0.5">{m.desc}</div>
            </button>))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs uppercase tracking-widest text-white/60">
          <button onClick={() => nav.go("tracks")} className="bg-white/5 rounded-xl p-3 text-left hover:bg-white/10 border border-white/10"><div className="text-[9px] text-amber-300">Mapa</div><div className="text-white text-xs font-bold mt-0.5 truncate">{track.name}</div></button>
          <button onClick={() => { nav.setGarageSelect(true); nav.go("garage"); }} className="bg-white/5 rounded-xl p-3 text-left hover:bg-white/10 border border-white/10"><div className="text-[9px] text-amber-300">Veículo</div><div className="text-white text-xs font-bold mt-0.5 truncate">{spec.name}</div></button>
          <button onClick={() => nav.go("tracks")} className="bg-white/5 rounded-xl p-3 text-left hover:bg-white/10 border border-white/10"><div className="text-[9px] text-amber-300">Clima</div><div className="text-white text-xs font-bold mt-0.5">{WEATHER_LABEL[weather]}</div></button>
          <button onClick={() => nav.go("tracks")} className="bg-white/5 rounded-xl p-3 text-left hover:bg-white/10 border border-white/10"><div className="text-[9px] text-amber-300">Horário · Voltas</div><div className="text-white text-xs font-bold mt-0.5">{TIME_LABEL[time]} · {laps}</div></button>
        </div>
        <Btn kind="primary" className="w-full mt-5 py-3.5 text-base font-extrabold rounded-xl" onClick={() => nav.startRace({})}>Iniciar corrida</Btn>
      </div>
    </div>
  );
}

export function Profile({ nav }: { nav: Nav }) {
  const p = useStore((s) => s.profile);
  useEffect(() => { getShowroom()?.setMode("menu"); }, []);
  return (
    <div className="absolute inset-0 fade-in"><div className="vignette" /><BackBtn onClick={() => nav.go("menu")} />
      <div className="absolute left-8 top-16 bottom-8 w-[min(420px,92vw)] bg-zinc-950/65 backdrop-blur-xl border border-white/12 rounded-2xl p-6 overflow-auto slide-in">
        <Title sub="Perfil do piloto">{p.name}</Title>
        <label className="text-xs uppercase tracking-widest text-white/60">Nome do piloto</label>
        <input value={p.name} maxLength={14} onChange={(e) => setState((s) => ({ profile: { ...s.profile, name: e.target.value.toUpperCase() } }))} className="w-full mt-1 bg-black/40 border border-white/15 rounded-lg px-3 py-2 text-lg tracking-widest outline-none focus:border-amber-400" />
        <div className="mt-5"><div className="flex justify-between text-xs uppercase tracking-widest text-white/60"><span>Nível {p.level}</span><span>{p.xp}/1000 XP</span></div><div className="stat-bar mt-1 !h-2"><i style={{ width: `${p.xp / 10}%` }} /></div></div>
        <div className="grid grid-cols-3 gap-3 mt-5">{[["Corridas", p.races], ["Vitórias", p.wins], ["Créditos", p.credits.toLocaleString()]].map(([a, b]) => <div key={a as string} className="bg-white/5 border border-white/10 rounded-xl p-3 text-center"><div className="text-2xl font-bold">{b}</div><div className="text-[10px] uppercase tracking-widest text-white/50">{a}</div></div>)}</div>
        <div className="mt-6 text-xs uppercase tracking-[.3em] text-amber-300">Melhores voltas</div>
        <div className="mt-2">{TRACKS.map((t) => <div key={t.id} className="flex justify-between py-1.5 border-b border-white/5 text-sm"><span className="text-white/70 uppercase tracking-wider">{t.name}</span><span className="tabular-nums">{fmtTime(p.bestLaps[t.id] || 0)}</span></div>)}</div>
        <Btn kind="danger" className="mt-6 rounded-xl" onClick={() => { if (confirm("Apagar todos os dados salvos?")) { localStorage.removeItem("apex-roam-save-v1"); location.reload(); } }}>Apagar dados salvos</Btn>
      </div>
    </div>
  );
}
