import { useEffect, useReducer, useRef, useState } from "react";
import { NetSession, NetPlayer, RoomSettings } from "../game/net";
import { getState } from "../game/store";
import { TRACKS, getTrack } from "../game/tracks";
import { WEATHER_LABEL, TIME_LABEL } from "../game/atmosphere";
import { WEATHERS, TIMES } from "./Tracks";
import { CATALOG } from "../game/cars";
import { Btn, BackBtn, Chip, Select, Title, getShowroom, specOf, cx, Thumb } from "./kit";
import type { Nav } from "./nav";

const KINDS: { id: RoomSettings["kind"]; name: string; desc: string }[] = [
  { id: "2v2", name: "Modo 2v2", desc: "Azul × Vermelho — 4 pilotos, pontuação por equipe" },
  { id: "competitive", name: "Corrida competitiva", desc: "Clima real, sem assistências de estabilidade" },
  { id: "casual", name: "Corrida casual", desc: "Relaxada, com todas as assistências" },
  { id: "free", name: "Corrida livre com amigos", desc: "Sem voltas — explore juntos" },
];
export const AVATARS = ["#38bdf8", "#f472b6", "#facc15", "#34d399", "#a78bfa", "#fb923c"];

function myProfile() {
  const s = getState(); const catalog = CATALOG.find((c) => c.id === s.selectedCar); const car = catalog ? catalog.id : CATALOG[0].id;
  return { name: s.profile.name, car, paint: s.customs[car]?.paint || catalog?.color, level: s.profile.level, wins: s.profile.wins, races: s.profile.races };
}
const defaults = (kind: RoomSettings["kind"]): RoomSettings => ({ track: getState().track, weather: getState().weather, time: getState().time, laps: kind === "free" ? 1 : getState().laps, kind, private: kind !== "quick" });

export function MpMenu({ nav }: { nav: Nav }) {
  const [code, setCode] = useState(""); const [busy, setBusy] = useState(""); const [err, setErr] = useState("");
  useEffect(() => { getShowroom()?.setMode("menu"); const r = new URLSearchParams(location.search).get("room"); if (r) setCode(r.toUpperCase()); }, []);
  const host = async (kind: RoomSettings["kind"], pub = false) => { setBusy("Criando sala…"); const s = await NetSession.host(myProfile(), { ...defaults(kind), private: !pub }); nav.setMp(s); nav.go("lobby"); };
  const join = async (c: string) => {
    if (c.length < 4) { setErr("Digite o código da sala."); return; } setBusy("Conectando…"); setErr("");
    const s = await NetSession.join(c, myProfile()); const t0 = Date.now();
    const iv = setInterval(() => { if (s.joined) { clearInterval(iv); nav.setMp(s); nav.go("lobby"); } else if (Date.now() - t0 > 4500) { clearInterval(iv); s.leave(); setBusy(""); setErr("Sala não encontrada. Verifique o código (mesmo navegador/rede ou internet)."); } }, 150);
  };
  const quick = async () => {
    setBusy("Procurando partida…"); setErr(""); const s = await NetSession.join("QUICK1", myProfile()); const t0 = Date.now();
    const iv = setInterval(async () => { if (s.joined) { clearInterval(iv); nav.setMp(s); nav.go("lobby"); } else if (Date.now() - t0 > 2600) { clearInterval(iv); s.leave(); const h = await NetSession.host(myProfile(), { ...defaults("2v2"), private: false }, "QUICK1"); nav.setMp(h); nav.go("lobby"); } }, 150);
  };
  return (
    <div className="absolute inset-0 fade-in"><div className="vignette" /><BackBtn onClick={() => nav.go("menu")} />
      <div className="absolute right-10 top-20 bottom-10 w-[560px] glass rounded-sm p-7 overflow-auto slide-in">
        <Title sub="Corra com amigos">Multiplayer</Title>
        <div className="text-xs text-white/50 mb-4 leading-relaxed">Sincronização de posição, velocidade, direção, colisões e animações com interpolação e previsão de movimento. Funciona entre abas/janelas do mesmo navegador e pela internet (WebRTC) usando o código da sala.</div>
        <div className="grid gap-2">
          <Btn kind="primary" className="py-3.5" onClick={quick}>⚡ Partida rápida</Btn>
          <Btn onClick={() => host("2v2")}>🔒 Criar sala privada</Btn>
          {KINDS.map((k) => <button key={k.id} onClick={() => host(k.id)} className="text-left p-3 border border-white/10 hover:border-sky-400/60 bg-white/[.03] rounded-sm transition"><b className="uppercase tracking-widest">{k.name}</b><div className="text-xs text-white/55">{k.desc}</div></button>)}
        </div>
        <div className="mt-5 text-[11px] tracking-[.3em] text-sky-300 uppercase">Entrar por código</div>
        <div className="flex gap-2 mt-2"><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={6} placeholder="CÓDIGO" className="flex-1 bg-black/40 border border-white/15 px-3 py-2.5 text-2xl tracking-[.4em] text-center outline-none focus:border-sky-400" /><Btn kind="primary" onClick={() => join(code)}>Entrar</Btn></div>
        {busy && <div className="mt-3 text-sm text-sky-300 animate-pulse">{busy}</div>}{err && <div className="mt-3 text-sm text-red-300">{err}</div>}
      </div>
    </div>
  );
}

export function Lobby({ nav }: { nav: Nav }) {
  const s = nav.mp; const [, force] = useReducer((x) => x + 1, 0); const [focus, setFocus] = useState(0); const [msg, setMsg] = useState(""); const chatEnd = useRef<HTMLDivElement>(null); const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!s) { nav.go("mp"); return; }
    s.onChange = () => force();
    s.onStart = () => { const st = s.settings; nav.startRace({ mode: st.kind === "free" ? "free" : "quick", trackId: st.track, weather: st.weather, time: st.time, laps: st.laps, carId: getState().selectedCar, mp: s, teams: st.kind === "2v2", seed: s.seed }); };
    s.onClosed = () => { nav.setMp(null); nav.go("mp"); };
    getShowroom()?.setMode("lobby");
    const iv = setInterval(force, 1000); return () => { clearInterval(iv); };
  }, [s]); // eslint-disable-line
  const players = s?.players || [];
  useEffect(() => {
    const sr = getShowroom(); if (!sr) return;
    sr.setCars(players.map((p) => ({ id: CATALOG.some((c) => c.id === p.car) ? p.car : CATALOG[0].id, custom: p.paint ? { ...(getState().customs[p.car] || ({} as any)), paint: p.paint, finish: "metallic", clearcoat: 1, pearl: "#fff", wheelStyle: 0, wheelColor: "#c9ccd1", wheelSize: 0, tire: "sport", caliper: "#d11", ride: 0, spoiler: 0, bumper: 0, hood: 0, sticker: 0, stickerColor: "#fff", number: "07", showNumber: false, lights: "white", underglow: "", interior: "#1b1b1f" } as any : undefined, team: p.team, label: p.name })), Math.min(focus, Math.max(0, players.length - 1)));
  }, [JSON.stringify(players.map((p) => [p.id, p.car, p.paint, p.team])), focus]);
  useEffect(() => { chatEnd.current?.scrollIntoView(); }, [s?.chat.length]);
  if (!s) return null;
  const me = s.me; const st = s.settings; const isHost = s.isHost; const link = `${location.origin}${location.pathname}?room=${s.code}`;
  const ready = players.filter((p) => p.ready || p.host).length;
  const slots: (NetPlayer | null)[] = [0, 1, 2, 3].map((i) => players[i] || null);
  const share = async () => { try { if (navigator.share) await navigator.share({ title: "APEX ROAM", text: `Entre na minha sala: ${s.code}`, url: link }); else { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); } } catch { /* */ } };
  const kindName = KINDS.find((k) => k.id === st.kind)?.name || "Partida rápida";
  const leave = () => { s.leave(); nav.setMp(null); nav.go("mp"); };
  const connLabel = (p: NetPlayer) => (p.connected ? "Conectado" : "Reconectando…");
  return (
    <div className="absolute inset-0 fade-in"><div className="vignette" />
      <button onClick={leave} className="absolute top-6 left-6 z-20 text-white/70 hover:text-white uppercase text-sm tracking-widest">‹ Sair da sala</button>
      <div className="absolute top-6 left-1/2 -translate-x-1/2 text-center"><div className="text-[11px] tracking-[.5em] text-sky-300 uppercase">{kindName} · {getTrack(st.track).name}</div><div className="flex items-center gap-3 justify-center mt-1"><span className="text-xs text-white/50 uppercase tracking-widest">Código</span><span className="text-4xl font-bold tracking-[.35em]">{s.code}</span><span className={cx("text-[10px] px-2 py-0.5 rounded-full border tracking-widest", s.conn === "connected" ? "border-emerald-400/50 text-emerald-300" : "border-amber-400/50 text-amber-300")}>{s.conn === "connected" ? "● ONLINE" : "● OFFLINE"}</span></div><div className="text-[10px] text-white/40 tracking-widest uppercase">via {s.transport}</div></div>
      {/* jogadores */}
      <div className="absolute left-6 top-24 bottom-6 w-[400px] glass rounded-sm p-4 slide-in flex flex-col">
        <div className="flex justify-between items-end mb-2"><Title sub="Sala de espera">Pilotos {players.length}/4</Title><div className="text-xs text-white/50 pb-5">{ready}/{players.length} prontos</div></div>
        <div className="flex flex-col gap-2">
          {slots.map((p, i) => p ? (
            <button key={p.id} onClick={() => setFocus(i)} className={cx("text-left p-3 border rounded-sm flex gap-3 items-center transition-all", focus === i ? "border-sky-400 bg-sky-400/10" : "border-white/10 bg-white/[.03] hover:border-white/30")}>
              <div className="w-12 h-12 rounded-full grid place-items-center text-lg font-bold text-black relative" style={{ background: AVATARS[p.avatar % 6] }}>{p.name.slice(0, 1)}<i className={cx("absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-black", p.connected ? "bg-emerald-400" : "bg-amber-400 animate-pulse")} /></div>
              <div className="flex-1 min-w-0"><div className="flex items-center gap-2"><b className="uppercase tracking-widest truncate">{p.name}</b>{p.host && <span className="text-[9px] bg-white/15 px-1.5 rounded-sm">ANFITRIÃO</span>}{p.id === s.myId && <span className="text-[9px] bg-sky-400 text-black px-1.5 rounded-sm">VOCÊ</span>}</div>
                <div className="text-[11px] text-white/55">{specOf(p.car, []).maker} {specOf(p.car, []).name}</div><div className="text-[10px] text-white/40 tracking-widest uppercase">Nv {p.level} · {p.wins} vitórias · {p.races} corridas · {connLabel(p)}</div></div>
              <div className="text-right"><div className={cx("text-xs font-bold tracking-widest px-2 py-0.5 rounded-sm", p.team === 1 ? "bg-blue-500/30 text-blue-200" : p.team === 2 ? "bg-red-500/30 text-red-200" : "bg-white/10")}>{p.team === 1 ? "AZUL" : p.team === 2 ? "VERMELHA" : "—"}</div><div className={cx("text-[11px] mt-1 tracking-widest", p.ready || p.host ? "text-emerald-300" : "text-white/40")}>{p.ready || p.host ? "PRONTO" : "AGUARDANDO"}</div></div>
            </button>) : <div key={i} className="p-3 border border-dashed border-white/10 rounded-sm text-center text-xs text-white/35 tracking-widest uppercase h-[78px] grid place-items-center">Vaga aberta — {st.kind === "2v2" ? "IA preencherá se vazio" : "convide um amigo"}</div>)}
        </div>
        <div className="mt-3 flex gap-2"><Btn onClick={() => s.update({ team: me?.team === 1 ? 2 : 1 })}>⇄ Trocar equipe</Btn><Btn kind={me?.ready ? "ghost" : "primary"} className="flex-1" onClick={() => s.update({ ready: !me?.ready })}>{me?.ready || me?.host ? "✓ Pronto" : "Marcar pronto"}</Btn></div>
        <div className="mt-3 flex-1 min-h-[90px] flex flex-col"><div className="text-[10px] tracking-[.3em] text-sky-300 uppercase">Chat</div><div className="flex-1 overflow-auto text-xs text-white/70 mt-1 space-y-0.5">{s.chat.map((c, i) => <div key={i}><b className="text-sky-200">{c.from}:</b> {c.text}</div>)}<div ref={chatEnd} /></div>
          <form className="flex gap-2 mt-1" onSubmit={(e) => { e.preventDefault(); if (msg.trim()) { s.sendChat(getState().profile.name, msg.trim()); setMsg(""); } }}><input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Mensagem…" className="flex-1 bg-black/40 border border-white/15 px-2 py-1.5 text-sm outline-none focus:border-sky-400" /></form></div>
      </div>
      {/* configuração */}
      <div className="absolute right-6 top-24 bottom-6 w-[360px] glass rounded-sm p-5 slide-in overflow-auto">
        <Title sub={isHost ? "Você é o anfitrião" : "Configuração do anfitrião"}>Partida</Title>
        <div className="flex gap-2 mb-4"><Btn kind="primary" className="flex-1" onClick={share}>{copied ? "Link copiado!" : "Convidar amigos"}</Btn><Btn onClick={() => navigator.clipboard?.writeText(s.code)}>Copiar código</Btn></div>
        <div className="space-y-3 text-xs uppercase tracking-widest text-white/60">
          <div>Tipo<div className="mt-1"><Select value={st.kind} options={[["quick", "Partida rápida"], ...KINDS.map((k) => [k.id, k.name])] as any} onChange={(v) => isHost && s.setSettings({ kind: v as any })} /></div></div>
          <div>Pista<div className="mt-1"><Select value={st.track} options={TRACKS.map((t) => [t.id, t.name] as [string, string])} onChange={(v) => isHost && s.setSettings({ track: v })} /></div></div>
          <div>Clima<div className="mt-1"><Select value={st.weather} options={WEATHERS.map((w) => [w, WEATHER_LABEL[w]] as any)} onChange={(v) => isHost && s.setSettings({ weather: v as any })} /></div></div>
          <div>Horário<div className="mt-1"><Select value={st.time} options={TIMES.map((w) => [w, TIME_LABEL[w]] as any)} onChange={(v) => isHost && s.setSettings({ time: v as any })} /></div></div>
          <div>Voltas<div className="mt-1 flex gap-1.5">{[1, 2, 3, 5, 8].map((n) => <Chip key={n} active={st.laps === n} onClick={() => isHost && s.setSettings({ laps: n })}>{n}</Chip>)}</div></div>
        </div>
        {!isHost && <div className="text-[11px] text-white/40 mt-3">Somente o anfitrião altera as configurações.</div>}
        <div className="mt-4 glass-soft p-3 flex items-center gap-3"><Thumb id={me?.car || CATALOG[0].id} className="w-24 h-14" /><div className="text-xs text-white/60">Seu carro<div className="text-white text-sm font-bold uppercase">{specOf(me?.car || CATALOG[0].id, []).name}</div><button className="text-sky-300 underline" onClick={() => { nav.setGarageSelect(true); nav.go("garage"); }}>trocar</button></div></div>
        {st.kind === "2v2" && <div className="mt-3 text-[11px] text-white/50">Pontuação: 1º 10 · 2º 6 · 3º 3 · 4º 1. A soma dos pontos da dupla decide a equipe vencedora.</div>}
        {isHost ? <Btn kind="primary" className="w-full mt-5 py-4 text-lg" onClick={() => s.startRace()}>Iniciar corrida</Btn> : <div className="mt-5 text-center text-sm text-white/50 tracking-widest uppercase animate-pulse">Aguardando o anfitrião iniciar…</div>}
      </div>
    </div>
  );
}
