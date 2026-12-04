import React, { useEffect, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { CATALOG, CarSpec } from "../game/cars";
import { loadCar, releaseUnusedGlbs } from "../game/importer";
import { Custom, ImportedMeta, getState, idbGet, idbPut, idbDel } from "../game/store";
import { uiClick } from "../game/audio";
import type { ShowMode, ShowView, ShowCar } from "../game/showroom";

// ---- showroom / menu 3D host singleton
export interface ShowcaseHost {
  setMode(m: ShowMode): void;
  setCars(cars: ShowCar[], focus?: number): void;
  setView(v: ShowView): void;
  setDoors(open: boolean): void;
}
let sr: ShowcaseHost | null = null;
export const setShowroom = (s: ShowcaseHost | null) => { sr = s; };
export const getShowroom = () => sr;

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

// ---- spec helper (inclui importados)
export function specOf(id: string, imported: ImportedMeta[]): CarSpec & { importedMeta?: ImportedMeta } {
  const c = CATALOG.find((x) => x.id === id); if (c) return c;
  const m = imported.find((x) => x.id === id);
  const base = CATALOG[0];
  if (!m) return base;
  const drag = 0.33, ratio = m.mass / m.hp;
  return { ...base, id: m.id, name: m.name, maker: m.maker, cat: m.cat, hp: m.hp, mass: m.mass, drive: m.drive, topSpeed: Math.min(380, Math.cbrt((2 * m.hp * 745.7 * 0.82) / (1.2 * drag * 2.4)) * 3.6), accel: Math.max(2.3, 1.55 * Math.pow(ratio, 0.9)), imported: true, importedMeta: m };
}

// ---- miniaturas 3D sob demanda com cache em memória + IndexedDB (evita carregar todos GLBs juntos)
let thumbR: THREE.WebGLRenderer | null = null; let thumbScene: THREE.Scene; let thumbCam: THREE.PerspectiveCamera;
const thumbCache = new Map<string, string>(); let queue: Promise<any> = Promise.resolve();
function initThumb() {
  if (thumbR) return; const c = document.createElement("canvas"); c.width = 280; c.height = 160;
  thumbR = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true }); thumbR.toneMapping = THREE.ACESFilmicToneMapping; thumbR.setPixelRatio(1); thumbR.setSize(280, 160, false);
  thumbScene = new THREE.Scene(); thumbScene.environment = new THREE.PMREMGenerator(thumbR).fromScene(new RoomEnvironment(), 0.03).texture;
  const d = new THREE.DirectionalLight(0xffffff, 2.2); d.position.set(-3, 5, 4); thumbScene.add(d); thumbScene.add(new THREE.HemisphereLight(0xaabbdd, 0x222222, 0.5));
  thumbCam = new THREE.PerspectiveCamera(30, 280 / 160, 0.1, 60);
}
export function invalidateThumb(id: string) {
  for (const k of [...thumbCache.keys()]) if (k.startsWith(id + "{") || k.startsWith(id + "0")) thumbCache.delete(k);
  idbDel("thumb:" + id).catch(() => {});
}
export function thumb(id: string, custom?: Custom): Promise<string> {
  const key = id + JSON.stringify(custom ?? getState().customs[id] ?? 0) + (getState().imported.find((i) => i.id === id)?.flip ? "f" : "");
  if (thumbCache.has(key)) return Promise.resolve(thumbCache.get(key)!);
  const p = queue.then(async () => {
    if (thumbCache.has(key)) return thumbCache.get(key)!;
    // tenta ler miniatura persistida antes de tocar em qualquer .glb
    try {
      const saved = await idbGet("thumb:" + id);
      if (saved && saved.key === key && saved.url) { thumbCache.set(key, saved.url); return saved.url as string; }
    } catch { /* ignore */ }
    initThumb(); let model;
    try { model = (await loadCar(id, custom, { skipPanels: true })).model; } catch { return ""; }
    const g = new THREE.Group(); g.add(model.root); g.rotation.y = Math.PI * 0.75; thumbScene.add(g);
    const len = model.length; thumbCam.position.set(len * 0.9, len * 0.32, len * 1.15); thumbCam.lookAt(0, model.height * 0.4, 0);
    thumbR!.setClearColor(0x000000, 0); thumbR!.render(thumbScene, thumbCam); const url = thumbR!.domElement.toDataURL("image/webp", 0.85);
    thumbScene.remove(g); model.dispose(); thumbCache.set(key, url);
    idbPut("thumb:" + id, { key, url }).catch(() => {});
    const curSel = getState().selectedCar;
    releaseUnusedGlbs(curSel ? [`/cars/${curSel}.glb`] : []);
    return url;
  }).catch(() => "");
  queue = p; return p;
}
export function Thumb({ id, custom, className }: { id: string; custom?: Custom; className?: string }) {
  const [u, setU] = useState("");
  const elRef = React.useRef<HTMLDivElement>(null);
  const [vis, setVis] = useState(false);
  const key = id + JSON.stringify(custom ?? 0);
  useEffect(() => {
    const el = elRef.current; if (!el) { setVis(true); return; }
    if (typeof IntersectionObserver === "undefined") { setVis(true); return; }
    const io = new IntersectionObserver((ents) => { if (ents.some((e) => e.isIntersecting)) { setVis(true); io.disconnect(); } }, { rootMargin: "160px" });
    io.observe(el); return () => io.disconnect();
  }, [key]);
  useEffect(() => {
    if (!vis) return;
    let ok = true; thumb(id, custom).then((x) => ok && setU(x)); return () => { ok = false; };
  }, [key, vis]); // eslint-disable-line
  return u ? <img src={u} alt="" className={cx("object-contain", className)} draggable={false} /> : <div ref={elRef} className={cx("animate-pulse bg-white/5 rounded", className)} />;
}

// ---- componentes
export function Btn({ children, onClick, kind = "ghost", className, disabled, title }: { children: React.ReactNode; onClick?: () => void; kind?: "primary" | "ghost" | "danger" | "solid"; className?: string; disabled?: boolean; title?: string }) {
  const k = { primary: "bg-sky-400 text-black hover:bg-sky-300 shadow-[0_0_24px_rgba(56,189,248,.35)]", ghost: "bg-white/5 text-white/90 border border-white/15 hover:bg-white/10", danger: "bg-red-500/15 text-red-300 border border-red-400/30 hover:bg-red-500/25", solid: "bg-white text-black hover:bg-white/90" }[kind];
  return <button title={title} disabled={disabled} onClick={() => { uiClick(); onClick?.(); }} className={cx("btn px-5 py-2.5 text-sm rounded-sm disabled:opacity-40 disabled:pointer-events-none", k, className)}>{children}</button>;
}
export function Chip({ active, children, onClick, className }: { active?: boolean; children: React.ReactNode; onClick?: () => void; className?: string }) {
  return <button onClick={() => { uiClick(500, 0.03); onClick?.(); }} className={cx("px-3 py-1.5 text-xs uppercase tracking-widest rounded-full border transition-all", active ? "bg-sky-400 text-black border-sky-400" : "bg-white/5 text-white/70 border-white/10 hover:border-white/30", className)}>{children}</button>;
}
export function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <div className="flex items-center justify-between gap-4 py-2.5 border-b border-white/5"><div><div className="text-sm uppercase tracking-widest text-white/80">{label}</div>{hint && <div className="text-[11px] text-white/40 normal-case tracking-normal">{hint}</div>}</div><div className="flex items-center gap-2">{children}</div></div>;
}
export function Slider({ value, min = 0, max = 1, step = 0.01, onChange, w = "w-44", fmt }: { value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; w?: string; fmt?: (v: number) => string }) {
  return <div className="flex items-center gap-3"><input type="range" className={w} min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} /><span className="w-12 text-right text-xs text-white/60 tabular-nums">{fmt ? fmt(value) : Math.round(value * 100) + "%"}</span></div>;
}
export function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <button onClick={() => { uiClick(700, 0.03); onChange(!value); }} className={cx("w-12 h-6 rounded-full relative transition-colors", value ? "bg-sky-400" : "bg-white/15")}><i className={cx("absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all", value ? "left-6" : "left-0.5")} /></button>;
}
export function Select<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <select value={value as any} onChange={(e) => { const o = options.find((x) => String(x[0]) === e.target.value)!; onChange(o[0]); }} className="bg-black/50 border border-white/15 rounded-sm px-3 py-1.5 text-sm text-white outline-none focus:border-sky-400 max-w-[220px]">{options.map(([v, l]) => <option key={String(v)} value={v as any} className="bg-neutral-900">{l}</option>)}</select>;
}
export function Stat({ label, value, pct }: { label: string; value: string; pct: number }) {
  return <div><div className="flex justify-between text-xs uppercase tracking-widest text-white/60"><span>{label}</span><b className="text-white tabular-nums">{value}</b></div><div className="stat-bar mt-1"><i style={{ width: `${Math.max(3, Math.min(100, pct * 100))}%` }} /></div></div>;
}
export function Title({ children, sub }: { children: React.ReactNode; sub?: string }) {
  return <div className="mb-5"><div className="text-[11px] tracking-[.4em] text-sky-300/80 uppercase">{sub || "APEX ROAM"}</div><h2 className="text-4xl font-bold uppercase tracking-wide text-white leading-none mt-1">{children}</h2></div>;
}
export function BackBtn({ onClick }: { onClick: () => void }) {
  return <button onClick={() => { uiClick(500); onClick(); }} className="absolute top-6 left-6 z-20 flex items-center gap-2 text-white/70 hover:text-white uppercase text-sm tracking-widest"><span className="text-xl">‹</span> Voltar</button>;
}
export const fmtTime = (t: number) => { if (!t || t <= 0) return "--:--.---"; const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(3).padStart(6, "0")}`; };
