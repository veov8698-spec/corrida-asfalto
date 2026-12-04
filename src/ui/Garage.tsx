import { useEffect, useMemo, useRef, useState } from "react";
import { CATALOG, CATEGORIES } from "../game/cars";
import { useStore, setState, getState, setCustom, defaultCustom, idbDel, Custom } from "../game/store";
import { importCar, updateImported, releaseUnusedGlbs } from "../game/importer";
import { Btn, BackBtn, Chip, Row, Select, Slider, Stat, Thumb, Title, Toggle, getShowroom, specOf, cx, invalidateThumb } from "./kit";
import type { Nav } from "./nav";
import { uiClick } from "../game/audio";

type View = "orbit" | "front" | "rear" | "side" | "top" | "wheel" | "interior";

export function Garage({ nav }: { nav: Nav }) {
  const imported = useStore((s) => s.imported); const removed = useStore((s) => s.removed); const sel = useStore((s) => s.selectedCar); const customs = useStore((s) => s.customs);
  const [focus, setFocus] = useState(sel); const [q, setQ] = useState(""); const [cat, setCat] = useState("Todos"); const [sort, setSort] = useState<"name" | "hp" | "speed">("name");
  const [info, setInfo] = useState(false); const [view, setView] = useState<View>("orbit"); const [doors, setDoors] = useState(false); const [busy, setBusy] = useState(""); const [err, setErr] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const all = useMemo(() => [...CATALOG.filter((c) => !removed.includes(c.id)).map((c) => specOf(c.id, imported)), ...imported.map((m) => specOf(m.id, imported))], [imported, removed]);
  const list = all.filter((c) => (cat === "Todos" || c.cat === cat || (cat === "Carros importados" && c.imported) || (cat === "Veículos personalizados" && !!customs[c.id])) && (c.name + " " + c.maker).toLowerCase().includes(q.toLowerCase())).sort((a, b) => sort === "hp" ? b.hp - a.hp : sort === "speed" ? b.topSpeed - a.topSpeed : (a.maker + a.name).localeCompare(b.maker + b.name));
  const cur = specOf(focus, imported); const meta = imported.find((m) => m.id === focus);
  useEffect(() => { const sr = getShowroom(); sr?.setMode("garage"); return () => { releaseUnusedGlbs([]); }; }, []);
  useEffect(() => { const sr = getShowroom(); sr?.setCars([{ id: focus }], 0); setDoors(false); sr?.setDoors(false); }, [focus, imported, customs[focus]]);
  useEffect(() => { getShowroom()?.setView(view); }, [view]);

  const onFiles = async (fl: FileList | null) => {
    if (!fl || !fl.length) return; setBusy("Analisando geometria e materiais…"); setErr("");
    try { const m = await importCar(Array.from(fl)); setFocus(m.id); setInfo(true); } catch (e: any) { setErr(e?.message || "Falha ao importar o modelo."); }
    setBusy(""); if (file.current) file.current.value = "";
  };
  const remove = async () => {
    if (all.length <= 1) return;
    if (!confirm(`Remover ${cur.name} da garagem?`)) return;
    invalidateThumb(cur.id);
    if (meta) { await idbDel("car:" + meta.id); setState((s) => ({ imported: s.imported.filter((m) => m.id !== meta.id), selectedCar: s.selectedCar === meta.id ? CATALOG[0].id : s.selectedCar })); }
    else setState((s) => ({ removed: [...s.removed, cur.id], selectedCar: s.selectedCar === cur.id ? CATALOG.find((c) => !s.removed.includes(c.id) && c.id !== cur.id)!.id : s.selectedCar }));
    releaseUnusedGlbs([]);
    setFocus(CATALOG.find((c) => c.id !== cur.id && !getState().removed.includes(c.id))!.id);
  };
  const views: [View, string][] = [["orbit", "360°"], ["front", "Frente"], ["rear", "Traseira"], ["side", "Lateral"], ["wheel", "Rodas"], ["interior", "Interior"]];
  const isSel = sel === focus;
  const scrollStrip = (dir: number) => { uiClick(); strip.current?.scrollBy({ left: dir * 320, behavior: "smooth" }); };
  const nextSort = () => { uiClick(); setSort((s) => s === "name" ? "hp" : s === "hp" ? "speed" : "name"); };

  return (
    <div className="absolute inset-0 fade-in overflow-hidden select-none">
      <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/70 to-transparent pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/80 to-transparent pointer-events-none" />
      <input ref={file} type="file" multiple accept=".glb,.gltf,.fbx,.obj,.mtl,.bin,.png,.jpg,.jpeg,.webp" className="hidden" onChange={(e) => onFiles(e.target.files)} />

      {/* Cabeçalho único ultrafino sem colisão ou estouro horizontal */}
      <header className="absolute top-3.5 left-5 right-5 h-11 flex items-center justify-between gap-3 z-20 slide-in">
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={() => { uiClick(); nav.go("menu"); }} className="px-3 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-[.16em] text-white/80 hover:text-white bg-black/45 hover:bg-white/12 border border-white/12 transition-colors shrink-0 cursor-pointer">
            ← Menu
          </button>
          <div className="hidden sm:flex items-center gap-2 pr-2 border-r border-white/10 shrink-0">
            <span className="text-[11px] font-black uppercase tracking-[.22em] text-white">Garagem</span>
            <span className="text-[10px] font-bold text-amber-300 tabular-nums">{list.length}</span>
          </div>
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 min-w-0">
            {["Todos", ...CATEGORIES].map((c) => {
              const active = cat === c;
              const shortLabel = c === "Carros de Corrida" ? "Corrida" : c === "Carros importados" ? "Importados" : c;
              return (
                <button
                  key={c}
                  onClick={() => { uiClick(500, 0.03); setCat(c); }}
                  className={cx(
                    "px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-[.14em] whitespace-nowrap shrink-0 transition-colors cursor-pointer",
                    active ? "bg-white text-black" : "text-white/60 hover:text-white hover:bg-white/8"
                  )}
                >
                  {shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar…"
            className="w-24 focus:w-40 transition-all bg-black/45 border border-white/12 rounded-full px-3 py-1 text-[11px] text-white placeholder:text-white/40 outline-none focus:border-amber-300/60"
          />
          <button onClick={nextSort} className="px-2.5 py-1 rounded-full bg-black/45 hover:bg-white/12 border border-white/12 text-[10px] font-bold uppercase tracking-wider text-white/75 shrink-0 cursor-pointer" title="Alterar ordem">
            {sort === "name" ? "A–Z" : sort === "hp" ? "CV" : "KM/H"}
          </button>
          {removed.length > 0 && (
            <button onClick={() => setState({ removed: [] })} className="px-2.5 py-1 rounded-full bg-white/8 hover:bg-white/15 border border-white/15 text-[10px] font-bold uppercase text-white/80 shrink-0 cursor-pointer">
              +{removed.length}
            </button>
          )}
          <button onClick={() => file.current?.click()} className="px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-[10px] font-bold uppercase tracking-wider text-white shrink-0 cursor-pointer" title="Importar GLB/FBX/OBJ">
            + 3D
          </button>
        </div>
      </header>

      {/* Cartão leve à esquerda mantendo o carro inteiro livre no estúdio */}
      <aside className="absolute left-5 top-[66px] w-[262px] max-h-[calc(100vh-190px)] bg-zinc-950/52 backdrop-blur-md border border-white/10 rounded-2xl p-4 overflow-y-auto z-10 slide-in">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] tracking-[.26em] text-amber-300 uppercase font-bold truncate">{cur.maker} · {cur.cat}</span>
          {isSel && <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" title="Selecionado" />}
        </div>
        <h2 className="text-xl font-black uppercase leading-tight mt-0.5 tracking-tight text-white">{cur.name}</h2>

        <div className="mt-3 flex flex-col gap-2">
          <Stat label="Potência" value={`${Math.round(cur.hp)} cv`} pct={cur.hp / 1500} />
          <Stat label="Vel. Máx" value={`${Math.round(cur.topSpeed)} km/h`} pct={cur.topSpeed / 440} />
          <Stat label="0–100" value={`${cur.accel.toFixed(1)} s`} pct={1 - (cur.accel - 1.8) / 8} />
          <div className="flex items-center justify-between text-[10px] uppercase tracking-[.18em] text-white/60 pt-1.5 border-t border-white/10">
            <span>{cur.drive} · {cur.gears.length}M{cur.turbo ? " Turbo" : ""}</span>
            <span className="text-white/85 font-bold tabular-nums">{Math.round(cur.mass)} kg</span>
          </div>
        </div>

        <div className="flex gap-1.5 mt-3.5">
          <button
            onClick={() => { uiClick(680, 0.04); setState({ selectedCar: focus }); }}
            className={cx("flex-1 py-2 rounded-lg text-[11px] font-black uppercase tracking-[.16em] transition-all cursor-pointer", isSel ? "bg-emerald-400/20 text-emerald-300 border border-emerald-400/40" : "bg-white text-black hover:bg-amber-300")}
          >
            {isSel ? "✓ Em uso" : "Escolher"}
          </button>
          <button
            onClick={() => { uiClick(700, 0.05); setState({ selectedCar: focus, mode: "free" }); nav.startRace({ mode: "free", carId: focus }); }}
            className="flex-1 py-2 rounded-lg text-[11px] font-bold uppercase tracking-[.16em] bg-white/10 hover:bg-white/20 text-white border border-white/15 cursor-pointer"
          >
            ▶ Pista
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-white/10">
          <button onClick={() => { uiClick(); setState({ selectedCar: focus }); nav.go("custom"); }} className="text-[10px] font-bold uppercase tracking-[.16em] text-white/75 hover:text-amber-300 cursor-pointer">
            Personalizar
          </button>
          <button onClick={() => setInfo(!info)} className="text-[10px] font-bold uppercase tracking-[.16em] text-white/55 hover:text-white cursor-pointer">
            {info ? "Ocultar −" : "Detalhes +"}
          </button>
          {(meta || all.length > 1) && (
            <button onClick={remove} className="text-[10px] uppercase tracking-wider text-white/35 hover:text-red-400 cursor-pointer">
              Remover
            </button>
          )}
        </div>

        {busy && <div className="mt-2 text-[11px] text-sky-300 animate-pulse">{busy}</div>}
        {err && <div className="mt-2 text-[11px] text-red-300">{err}</div>}
        {info && (
          <div className="mt-3 pt-2.5 border-t border-white/10 text-[11px] text-white/75 fade-in">
            {meta ? (
              <>
                <div className="grid grid-cols-2 gap-1 text-[10px]"><span>Rodas</span><b>{meta.report.wheels}/4</b><span>Interior</span><b>{meta.report.hasInterior ? "Sim" : "Não"}</b></div>
                <Row label="Inverter frente"><Toggle value={meta.flip} onChange={(v) => updateImported(meta.id, { flip: v })} /></Row>
                <Row label="Potência"><Slider value={meta.hp} min={60} max={1500} step={10} w="w-28" onChange={(v) => updateImported(meta.id, { hp: v })} fmt={(v) => String(Math.round(v))} /></Row>
                <Row label="Massa"><Slider value={meta.mass} min={700} max={3000} step={10} w="w-28" onChange={(v) => updateImported(meta.id, { mass: v })} fmt={(v) => String(Math.round(v))} /></Row>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-y-1 text-[10px] text-white/65">
                <span>Torque</span><b className="text-right text-white">{Math.round(cur.tq)} N·m</b>
                <span>Redline</span><b className="text-right text-white">{cur.redline} rpm</b>
                <span>Aero Cx</span><b className="text-right text-white">{cur.cd}</b>
                <span>Balanço</span><b className="text-right text-white">{Math.round(cur.front * 100)}/{Math.round((1 - cur.front) * 100)}</b>
              </div>
            )}
          </div>
        )}
      </aside>

      {/* Ângulos de câmera posicionados acima da barra inferior — ZERO sobreposição */}
      <div className="absolute bottom-[112px] right-5 bg-zinc-950/55 backdrop-blur-md border border-white/10 px-2 py-1 rounded-full flex items-center gap-0.5 z-10 max-w-[calc(100vw-40px)] overflow-x-auto">
        {views.map(([v, l]) => (
          <button
            key={v}
            onClick={() => { uiClick(500, 0.03); setView(v); }}
            className={cx("px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider whitespace-nowrap cursor-pointer transition-colors", view === v ? "bg-white text-black" : "text-white/65 hover:text-white")}
          >
            {l}
          </button>
        ))}
        <span className="w-px h-3.5 bg-white/15 mx-1" />
        <button
          onClick={() => { uiClick(500, 0.03); const n = !doors; setDoors(n); getShowroom()?.setDoors(n); }}
          className={cx("px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider whitespace-nowrap cursor-pointer transition-colors", doors ? "bg-amber-400 text-black" : "text-white/65 hover:text-white")}
        >
          Portas
        </button>
      </div>

      {/* Carrossel inferior elegante e compacto */}
      <div className="absolute bottom-3.5 left-5 right-5 h-[88px] flex items-center gap-1.5 z-20 slide-in">
        <button onClick={() => scrollStrip(-1)} className="h-full w-8 bg-zinc-950/55 backdrop-blur-md rounded-xl flex items-center justify-center text-base font-bold text-white/60 hover:text-white border border-white/10 shrink-0 cursor-pointer" aria-label="Anterior">‹</button>
        <div ref={strip} className="flex-1 h-full flex items-stretch gap-2 overflow-x-auto no-scrollbar scroll-smooth">
          {list.map((c) => {
            const active = focus === c.id;
            return (
              <button
                key={c.id}
                onClick={() => { uiClick(); setFocus(c.id); if (nav.garageSelect) setState({ selectedCar: c.id }); }}
                className={cx(
                  "w-[154px] shrink-0 text-left px-2.5 py-1.5 rounded-xl border transition-all backdrop-blur-md flex flex-col justify-between relative cursor-pointer",
                  active ? "bg-white/12 border-white/75" : "bg-zinc-950/50 border-white/10 hover:border-white/30"
                )}
              >
                <div className="flex justify-between items-center gap-1">
                  <span className="text-[8px] tracking-[.2em] text-white/50 uppercase truncate">{c.maker}</span>
                  {sel === c.id && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />}
                </div>
                <Thumb id={c.id} className="w-full h-[40px] rounded" />
                <div className="flex items-baseline justify-between gap-1">
                  <span className="font-bold text-[10px] uppercase leading-tight truncate text-white">{c.name}</span>
                  <span className="text-[9px] text-amber-300/90 font-bold tabular-nums shrink-0">{Math.round(c.hp)}</span>
                </div>
              </button>
            );
          })}
        </div>
        <button onClick={() => scrollStrip(1)} className="h-full w-8 bg-zinc-950/55 backdrop-blur-md rounded-xl flex items-center justify-center text-base font-bold text-white/60 hover:text-white border border-white/10 shrink-0 cursor-pointer" aria-label="Próximo">›</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- personalização
const SW = ["#b3121d", "#e86a10", "#f2c200", "#2d8a4a", "#1f4fa8", "#2fb6c8", "#6a4fd0", "#e84a8a", "#f2f2f2", "#9aa0a8", "#3a3d44", "#111418", "#6b4a2a", "#0e3b2e"];
const TABS = ["Pintura", "Rodas", "Aerodinâmica", "Adesivos", "Luzes & interior", "Suspensão"];
export function Customize({ nav }: { nav: Nav }) {
  const id = useStore((s) => s.selectedCar); const imp = useStore((s) => s.imported); const customs = useStore((s) => s.customs); const spec = specOf(id, imp);
  const c: Custom = customs[id] || defaultCustom(spec.color); const [tab, setTab] = useState("Pintura"); const set = (p: Partial<Custom>) => setCustom(id, { ...c, ...p });
  const isImp = !!spec.imported;
  useEffect(() => { getShowroom()?.setMode("custom"); }, []);
  useEffect(() => { getShowroom()?.setCars([{ id }], 0); }, [id, JSON.stringify(c)]);
  const seg = (arr: string[], key: keyof Custom) => <div className="flex flex-wrap gap-1.5">{arr.map((l, i) => <Chip key={l} active={(c[key] as number) === i} onClick={() => set({ [key]: i } as any)}>{l}</Chip>)}</div>;
  return (
    <div className="absolute inset-0 fade-in"><BackBtn onClick={() => nav.go("menu")} />
      <div className="absolute right-6 top-16 bottom-6 w-[min(390px,92vw)] bg-zinc-950/60 backdrop-blur-xl border border-white/12 rounded-2xl p-5 overflow-auto slide-in">
        <Title sub={`${spec.maker} ${spec.name}`}>Personalização</Title>
        <div className="flex flex-wrap gap-1.5 mb-3">{TABS.map((t) => <Chip key={t} active={tab === t} onClick={() => setTab(t)}>{t}</Chip>)}</div>
        {isImp && <div className="text-[11px] text-amber-300/90 mb-2">Carros importados aceitam cor, acabamento, rodas, suspensão e faróis.</div>}
        {tab === "Pintura" && <div>
          <div className="grid grid-cols-7 gap-2">{SW.map((s) => <button key={s} onClick={() => set({ paint: s })} className={cx("aspect-square rounded-full border-2 transition-transform hover:scale-110 cursor-pointer", c.paint === s ? "border-white scale-110" : "border-white/20")} style={{ background: s }} />)}</div>
          <Row label="Cor personalizada"><input type="color" value={c.paint} onChange={(e) => set({ paint: e.target.value })} className="w-12 h-8 bg-transparent" /></Row>
          <Row label="Acabamento"><Select value={c.finish} options={[["gloss", "Brilhante"], ["metallic", "Metálico"], ["pearl", "Perolizado"], ["matte", "Fosco"], ["satin", "Acetinado"]]} onChange={(v) => set({ finish: v as any })} /></Row>
          {c.finish === "pearl" && <Row label="Cor da pérola"><input type="color" value={c.pearl} onChange={(e) => set({ pearl: e.target.value })} className="w-12 h-8 bg-transparent" /></Row>}
          <Row label="Verniz" hint="Intensidade do clear-coat"><Slider value={c.clearcoat} onChange={(v) => set({ clearcoat: v })} /></Row>
        </div>}
        {tab === "Rodas" && <div>
          <Row label="Modelo">{seg(["5 raios", "Malha", "Deep dish", "Turbina", "Disco aero"], "wheelStyle")}</Row>
          <Row label="Cor das rodas"><input type="color" value={c.wheelColor} onChange={(e) => set({ wheelColor: e.target.value })} className="w-12 h-8 bg-transparent" /></Row>
          <Row label="Tamanho do aro"><Slider value={c.wheelSize} min={-1} max={2} step={1} onChange={(v) => set({ wheelSize: v })} fmt={(v) => (v > 0 ? "+" : "") + v + '"'} /></Row>
          <Row label="Pneus" hint="Altera o grip na física"><Select value={c.tire} options={[["street", "Rua"], ["sport", "Esportivo"], ["offroad", "Off-road"], ["slick", "Slick"]]} onChange={(v) => set({ tire: v as any })} /></Row>
          <Row label="Pinças de freio"><input type="color" value={c.caliper.length === 4 ? "#dd1111" : c.caliper} onChange={(e) => set({ caliper: e.target.value })} className="w-12 h-8 bg-transparent" /></Row>
        </div>}
        {tab === "Aerodinâmica" && <div>
          <Row label="Aerofólio">{seg(["Original", "Lip", "Ducktail", "GT Wing"], "spoiler")}</Row>
          <Row label="Para-choques">{seg(["Original", "Esportivo", "Corrida"], "bumper")}</Row>
          <Row label="Capô">{seg(["Original", "Entrada de ar", "Fibra de carbono"], "hood")}</Row>
        </div>}
        {tab === "Adesivos" && <div>
          <Row label="Faixas">{seg(["Nenhuma", "Duplas", "Central", "Triplas", "Largas"], "sticker")}</Row>
          <Row label="Cor do adesivo"><input type="color" value={c.stickerColor} onChange={(e) => set({ stickerColor: e.target.value })} className="w-12 h-8 bg-transparent" /></Row>
          <Row label="Número de corrida"><input value={c.number} maxLength={2} onChange={(e) => set({ number: e.target.value })} className="w-16 bg-black/40 border border-white/15 rounded px-2 py-1 text-center text-lg" /><Toggle value={c.showNumber} onChange={(v) => set({ showNumber: v })} /></Row>
        </div>}
        {tab === "Luzes & interior" && <div>
          <Row label="Faróis"><Select value={c.lights} options={[["white", "Halógeno"], ["xenon", "Xênon"], ["amber", "Âmbar"], ["ice", "Gelo (LED)"]]} onChange={(v) => set({ lights: v as any })} /></Row>
          <Row label="Neon sob o carro"><div className="flex gap-2 items-center"><Toggle value={!!c.underglow} onChange={(v) => set({ underglow: v ? "#22d3ee" : "" })} />{c.underglow && <input type="color" value={c.underglow} onChange={(e) => set({ underglow: e.target.value })} className="w-12 h-8 bg-transparent" />}</div></Row>
          <Row label="Cor do interior"><input type="color" value={c.interior} onChange={(e) => set({ interior: e.target.value })} className="w-12 h-8 bg-transparent" /></Row>
          <Btn className="mt-3" onClick={() => { getShowroom()?.setView("interior"); }}>Ver interior</Btn>
        </div>}
        {tab === "Suspensão" && <div>
          <Row label="Altura" hint="Muda o centro de gravidade e o visual"><Slider value={c.ride} min={-0.07} max={0.07} step={0.005} onChange={(v) => set({ ride: v })} fmt={(v) => (v * 100).toFixed(1) + " cm"} /></Row>
        </div>}
        <div className="flex gap-2 mt-6"><Btn kind="primary" className="rounded-lg" onClick={() => nav.go("garage")}>Salvar e voltar</Btn><Btn kind="danger" className="rounded-lg" onClick={() => setState((s) => { const n = { ...s.customs }; delete n[id]; return { customs: n }; })}>Original</Btn></div>
      </div>
      <div className="absolute bottom-6 left-1/2 -translate-x-1/2 bg-zinc-950/55 backdrop-blur-md border border-white/10 px-3 py-1.5 rounded-full flex gap-1.5">
        {(["orbit", "front", "rear", "side", "wheel", "interior"] as View[]).map((v) => <Chip key={v} onClick={() => getShowroom()?.setView(v)}>{{ orbit: "360°", front: "Frente", rear: "Traseira", side: "Lateral", wheel: "Roda", interior: "Interior", top: "Topo" }[v]}</Chip>)}
      </div>
    </div>
  );
}
void uiClick;
