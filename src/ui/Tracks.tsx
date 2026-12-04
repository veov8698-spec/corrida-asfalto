import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { TRACKS, TrackDef, getTrack } from "../game/tracks";
import { useStore, setState, WeatherId, TimeId, Mode, VISUAL_PRESET_LABEL, VisualPresetId, setVisualPreset } from "../game/store";
import { WEATHER_LABEL, TIME_LABEL } from "../game/atmosphere";
import { mulberry } from "../game/noise";
import { Btn, BackBtn, Chip, Select, Title, getShowroom, specOf, cx } from "./kit";
import type { Nav } from "./nav";

export function outline(def: TrackDef, w = 280, h = 190) {
  const rnd = mulberry(def.seed); const pts: THREE.Vector3[] = [];
  for (let k = 0; k < def.n; k++) { const th = (k / def.n) * Math.PI * 2; const f = 1 + def.wob * (rnd() * 2 - 1) + def.hair * Math.sin(def.freq * th + 1.3); pts.push(new THREE.Vector3(def.rx * f * Math.cos(th), 0, def.rz * f * Math.sin(th))); }
  const c = new THREE.CatmullRomCurve3(pts, true, "centripetal"); const sp = c.getSpacedPoints(220);
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; sp.forEach((p) => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); });
  const s = Math.min((w - 30) / (x1 - x0), (h - 30) / (z1 - z0)); const ox = (w - (x1 - x0) * s) / 2, oz = (h - (z1 - z0) * s) / 2;
  return sp.map((p) => [ox + (p.x - x0) * s, oz + (p.z - z0) * s] as [number, number]);
}
export function TrackShape({ def, w = 280, h = 190, className }: { def: TrackDef; w?: number; h?: number; className?: string }) {
  const pts = useMemo(() => outline(def, w, h), [def.id, w, h]); const d = "M" + pts.map((p) => p.join(",")).join(" L") + "Z";
  return <svg viewBox={`0 0 ${w} ${h}`} className={className}><path d={d} fill="none" stroke={def.accent} strokeOpacity=".25" strokeWidth="9" strokeLinejoin="round" /><path d={d} fill="none" stroke={def.accent} strokeWidth="2.6" strokeLinejoin="round" style={{ filter: `drop-shadow(0 0 6px ${def.accent})` }} /><circle cx={pts[0][0]} cy={pts[0][1]} r="5" fill="#fff" /></svg>;
}
const GRAD: Record<string, string> = { forest: "from-emerald-900/70 to-emerald-950", desert: "from-orange-800/70 to-red-950", alpine: "from-sky-800/60 to-slate-950", coast: "from-cyan-800/60 to-blue-950", sakura: "from-pink-800/50 to-purple-950", nordic: "from-cyan-900/60 to-slate-950", tropical: "from-yellow-700/50 to-teal-950", canyon: "from-orange-900/70 to-stone-950", europe: "from-lime-800/50 to-green-950", city: "from-fuchsia-800/60 to-indigo-950" };

export const WEATHERS: WeatherId[] = ["random", "clear", "cloudy", "drizzle", "rain", "heavy", "storm", "thunder", "fog", "passing"];
export const TIMES: TimeId[] = ["cycle", "dawn", "morning", "noon", "afternoon", "golden", "sunset", "twilight", "night"];

export function TrackSelect({ nav }: { nav: Nav }) {
  const sel = useStore((s) => s.track); const weather = useStore((s) => s.weather); const time = useStore((s) => s.time); const laps = useStore((s) => s.laps); const mode = useStore((s) => s.mode); const ai = useStore((s) => s.aiCount); const car = useStore((s) => s.selectedCar);
  const visualPreset = useStore((s) => s.settings.visualPreset);
  const def = getTrack(sel); useEffect(() => { const sr = getShowroom(); sr?.setMode("menu"); sr?.setCars([{ id: car }], 0); }, [car]);
  const pick = (t: TrackDef) => setState({ track: t.id, weather: t.weather, time: t.time });
  return (
    <div className="absolute inset-0 fade-in bg-black/40"><div className="vignette" /><BackBtn onClick={() => nav.go("menu")} />
      <div className="absolute left-10 top-20 bottom-8 w-[380px] glass rounded-sm p-5 overflow-auto slide-in">
        <Title sub="Território contínuo de 24 × 14 km">Mundo Aberto · Texas</Title>
        <div className="flex flex-col gap-2">
          {TRACKS.map((t, i) => (
            <button key={t.id} onClick={() => pick(t)} className={cx("relative text-left p-3 border rounded-sm overflow-hidden transition-all bg-gradient-to-br", GRAD[t.theme], sel === t.id ? "border-sky-400 shadow-[0_0_24px_rgba(56,189,248,.25)] scale-[1.01]" : "border-white/10 hover:border-white/30")}>
              <div className="flex items-center justify-between"><div><div className="text-[10px] tracking-[.3em] text-white/50">PISTA {String(i + 1).padStart(2, "0")}</div><div className="text-xl font-bold uppercase leading-tight">{t.name}</div><div className="text-xs text-white/60">{t.sub} · {t.km} km</div></div><TrackShape def={t} w={90} h={60} className="w-20 h-14 opacity-90" /></div>
            </button>))}
        </div>
      </div>
      <div className="absolute right-10 top-20 bottom-8 w-[560px] glass rounded-sm p-7 overflow-auto slide-in">
        <div className="text-[11px] tracking-[.4em] uppercase" style={{ color: def.accent }}>{def.sub}</div>
        <h2 className="text-5xl font-bold uppercase leading-none mt-1">{def.name}</h2>
        <div className={cx("mt-4 rounded-sm bg-gradient-to-br p-3 border border-white/10", GRAD[def.theme])}><TrackShape def={def} w={500} h={190} className="w-full h-44" /></div>
        <div className="grid grid-cols-4 gap-2 mt-3 text-center">{[["Extensão", def.km + " km"], ["Elevação", def.elev], ["Temp.", def.temp + "°C"], ["Dificuldade", "★".repeat(def.difficulty) + "☆".repeat(5 - def.difficulty)]].map(([a, b]) => <div key={a} className="glass-soft p-2"><div className="text-[10px] uppercase tracking-widest text-white/50">{a}</div><div className="text-sm font-semibold">{b}</div></div>)}</div>
        <ul className="mt-3 text-sm text-white/70 list-disc pl-5">{def.desc.map((d) => <li key={d}>{d}</li>)}</ul>
        <div className="mt-4 text-[11px] tracking-[.3em] text-sky-300 uppercase">Clima</div>
        <div className="flex flex-wrap gap-1.5 mt-2">{WEATHERS.map((w) => <Chip key={w} active={weather === w} onClick={() => setState({ weather: w })}>{WEATHER_LABEL[w]}</Chip>)}</div>
        <div className="mt-3 text-[11px] tracking-[.3em] text-sky-300 uppercase">Horário</div>
        <div className="flex flex-wrap gap-1.5 mt-2">{TIMES.map((w) => <Chip key={w} active={time === w} onClick={() => setState({ time: w })}>{TIME_LABEL[w]}</Chip>)}</div>
        <div className="mt-3 text-[11px] tracking-[.3em] text-sky-300 uppercase">Estética Visual</div>
        <div className="flex flex-wrap gap-1.5 mt-2">
          {(["solar", "gta4", "cinematic", "natural", "noir"] as Exclude<VisualPresetId, "custom">[]).map((p) => (
            <Chip key={p} active={visualPreset === p} onClick={() => setVisualPreset(p)}>{VISUAL_PRESET_LABEL[p]}</Chip>
          ))}
          {visualPreset === "custom" && <Chip active>{VISUAL_PRESET_LABEL.custom}</Chip>}
        </div>
        <div className="grid grid-cols-3 gap-3 mt-4 text-xs uppercase tracking-widest text-white/60">
          <div>Voltas<div className="mt-1"><Select value={laps} options={[1, 2, 3, 5, 8, 10].map((n) => [n, String(n)] as [number, string])} onChange={(v) => setState({ laps: v })} /></div></div>
          <div>Adversários<div className="mt-1"><Select value={ai} options={[0, 1, 2, 3, 5, 7].map((n) => [n, String(n)] as [number, string])} onChange={(v) => setState({ aiCount: v })} /></div></div>
          <div>Modo<div className="mt-1"><Select value={mode} options={[["quick", "Corrida rápida"], ["championship", "Campeonato"], ["timetrial", "Contra o relógio"], ["free", "Livre"], ["drift", "Drift"], ["explore", "Exploração"]] as [Mode, string][]} onChange={(v) => setState({ mode: v })} /></div></div>
        </div>
        <div className="flex gap-3 mt-5"><Btn kind="primary" className="flex-1 py-3.5 text-base" onClick={() => nav.startRace({})}>Iniciar · {specOf(car, []).name}</Btn><Btn onClick={() => nav.go("menu")}>Confirmar</Btn></div>
      </div>
    </div>
  );
}
