import Peer from "peerjs";
import type { TimeId, WeatherId } from "./store";

export interface EntityState { id: string; p: number[]; q: number[]; v: number[]; s: number; r: number; th: number; br: number; lap: number; idx: number; fin: number; t: number; rpm: number; g: number; best: number }
export interface NetPlayer { id: string; name: string; car: string; paint?: string; team: number; ready: boolean; connected: boolean; level: number; wins: number; races: number; host?: boolean; last?: number; avatar: number }
export interface RoomSettings { track: string; weather: WeatherId; time: TimeId; laps: number; kind: "quick" | "competitive" | "casual" | "2v2" | "free"; private: boolean }
type Msg = { t: string; from: string; [k: string]: any };

export const myPid = () => { let id = localStorage.getItem("apex-pid"); if (!id) { id = "p" + Math.random().toString(36).slice(2, 9); localStorage.setItem("apex-pid", id); } return id; };
const genCode = () => Array.from({ length: 5 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");

export class NetSession {
  myId = myPid(); code = ""; isHost = false; players: NetPlayer[] = []; settings: RoomSettings; status: "lobby" | "racing" = "lobby"; startAt = 0; seed = 1;
  conn: "connecting" | "connected" | "disconnected" = "connecting"; transport = "local"; chat: { from: string; text: string }[] = [];
  onChange?: () => void; onState?: (id: string, s: EntityState) => void; onStart?: () => void; onClosed?: () => void;
  private bc: BroadcastChannel | null = null; private peer: Peer | null = null; private conns: any[] = []; private hostConn: any = null; private timers: any[] = []; joined = false; private profile!: NetPlayer; private closed = false; peerOk = false;

  constructor(settings: RoomSettings) { this.settings = settings; }

  static async host(profile: Omit<NetPlayer, "id" | "team" | "ready" | "connected" | "host" | "avatar">, settings: RoomSettings, code?: string) {
    const s = new NetSession(settings); s.isHost = true; s.code = code || genCode(); s.profile = { ...profile, id: s.myId, team: 1, ready: true, connected: true, host: true, avatar: Math.floor(Math.random() * 6) };
    s.players = [s.profile]; s.open(); s.conn = "connected"; return s;
  }
  static async join(code: string, profile: Omit<NetPlayer, "id" | "team" | "ready" | "connected" | "host" | "avatar">) {
    const s = new NetSession({ track: "emerald", weather: "random", time: "cycle", laps: 3, kind: "quick", private: true }); s.code = code.toUpperCase().trim();
    s.profile = { ...profile, id: s.myId, team: 0, ready: false, connected: true, avatar: Math.floor(Math.random() * 6) }; s.open();
    const sendJoin = () => { if (s.joined || s.closed) return; s.send({ t: "join", player: s.profile }); };
    sendJoin(); const iv = setInterval(sendJoin, 700); s.timers.push(iv); setTimeout(() => { if (!s.joined && !s.closed) { s.conn = "disconnected"; s.onChange?.(); } }, 9000);
    return s;
  }

  private open() {
    try { this.bc = new BroadcastChannel("apex-roam-" + this.code); this.bc.onmessage = (e) => this.recv(e.data); } catch { /* sem BroadcastChannel */ }
    try {
      const id = "apexroam-" + this.code;
      if (this.isHost) {
        this.peer = new Peer(id); this.peer.on("open", () => { this.peerOk = true; this.transport = "internet + local"; this.onChange?.(); });
        this.peer.on("connection", (c: any) => { this.conns.push(c); c.on("data", (m: any) => { this.recv(m); for (const o of this.conns) if (o !== c && o.open) o.send(m); }); c.on("close", () => { this.conns = this.conns.filter((x) => x !== c); }); });
        this.peer.on("error", () => { /* offline */ });
      } else {
        this.peer = new Peer(); this.peer.on("open", () => { const c = this.peer!.connect(id, { reliable: false }); this.hostConn = c; c.on("open", () => { this.peerOk = true; this.transport = "internet"; this.send({ t: "join", player: this.profile }); }); c.on("data", (m: any) => this.recv(m)); c.on("close", () => { this.hostConn = null; }); });
        this.peer.on("error", () => { /* offline */ });
      }
    } catch { /* peerjs indisponível */ }
    this.timers.push(setInterval(() => this.heartbeat(), 1500));
  }

  private raw(m: Msg) {
    try { this.bc?.postMessage(m); } catch { /* */ }
    if (this.isHost) { for (const c of this.conns) if (c.open) { try { c.send(m); } catch { /* */ } } }
    else if (this.hostConn?.open) { try { this.hostConn.send(m); } catch { /* */ } }
  }
  send(m: Omit<Msg, "from">) { this.raw({ ...m, from: this.myId } as Msg); }

  private heartbeat() {
    if (this.closed) return; this.send({ t: "ping" });
    if (this.isHost) {
      const now = Date.now(); let ch = false;
      for (const p of this.players) { if (p.id === this.myId) continue; const c = now - (p.last || now) < 6000; if (c !== p.connected) { p.connected = c; ch = true; } }
      if (this.status === "lobby") { const n = this.players.length; this.players = this.players.filter((p) => p.connected || now - (p.last || now) < 20000); if (this.players.length !== n) ch = true; }
      if (ch) this.broadcastLobby();
    } else { const alive = this.joined; if (alive && this.conn === "disconnected") { this.conn = "connected"; this.onChange?.(); } }
  }

  private recv(m: Msg) {
    if (!m || m.from === this.myId) return;
    if (this.isHost) {
      const p = this.players.find((x) => x.id === m.from); if (p) { p.last = Date.now(); if (!p.connected) { p.connected = true; this.broadcastLobby(); } }
      if (m.t === "join") {
        let pl = this.players.find((x) => x.id === m.from);
        if (!pl) { if (this.players.length >= 4) { this.send({ t: "full", to: m.from }); return; } const blue = this.players.filter((x) => x.team === 1).length, red = this.players.filter((x) => x.team === 2).length; pl = { ...m.player, team: blue <= red ? 1 : 2, ready: false, connected: true, last: Date.now() }; this.players.push(pl!); }
        else { pl.connected = true; pl.last = Date.now(); Object.assign(pl, { name: m.player.name, car: m.player.car, paint: m.player.paint }); }
        this.broadcastLobby();
      } else if (m.t === "upd") { const pl = this.players.find((x) => x.id === m.from); if (pl) { if (m.patch.team && this.players.filter((x) => x.team === m.patch.team && x.id !== pl.id).length >= 2 && this.settings.kind === "2v2") delete m.patch.team; Object.assign(pl, m.patch); this.broadcastLobby(); } }
      else if (m.t === "leave") { this.players = this.players.filter((x) => x.id !== m.from); this.broadcastLobby(); }
      else if (m.t === "chat") { this.chat.push({ from: m.name, text: m.text }); this.send({ t: "chat", name: m.name, text: m.text }); this.onChange?.(); }
    } else {
      if (m.t === "lobby") {
        this.players = m.players; this.settings = m.settings; this.seed = m.seed; const was = this.status; this.status = m.status; this.startAt = m.startAt || 0;
        if (m.players.some((x: NetPlayer) => x.id === this.myId)) { if (!this.joined) { this.joined = true; this.conn = "connected"; } }
        this.onChange?.(); if (was === "lobby" && this.status === "racing") this.onStart?.();
      } else if (m.t === "full" && m.to === this.myId) { this.conn = "disconnected"; this.onChange?.(); }
      else if (m.t === "chat") { this.chat.push({ from: m.name, text: m.text }); this.onChange?.(); }
      else if (m.t === "closed") { this.closed = true; this.onClosed?.(); }
    }
    if (m.t === "st" && this.onState) for (const s of m.states as EntityState[]) if (s.id !== this.myId) this.onState(s.id, s);
  }

  broadcastLobby() {
    this.send({ t: "lobby", players: this.players, settings: this.settings, seed: this.seed, status: this.status, startAt: this.startAt }); this.onChange?.();
  }
  sendStates(list: EntityState[]) { this.send({ t: "st", states: list }); }
  update(patch: Partial<NetPlayer>) { if (this.isHost) { const me = this.players.find((p) => p.id === this.myId)!; Object.assign(me, patch); this.broadcastLobby(); } else { Object.assign(this.profile, patch); this.send({ t: "upd", patch }); } }
  setSettings(s: Partial<RoomSettings>) { if (!this.isHost) return; this.settings = { ...this.settings, ...s }; this.broadcastLobby(); }
  sendChat(name: string, text: string) { this.chat.push({ from: name, text }); this.send({ t: "chat", name, text }); this.onChange?.(); }
  startRace() { if (!this.isHost) return; this.seed = Math.floor(Math.random() * 1e9); this.status = "racing"; this.startAt = Date.now() + 5000; this.broadcastLobby(); this.onStart?.(); }
  backToLobby() { if (this.isHost) { this.status = "lobby"; this.startAt = 0; this.players.forEach((p) => { if (p.id !== this.myId) p.ready = false; }); this.broadcastLobby(); } }
  leave() {
    if (this.closed) return; this.closed = true; this.send({ t: this.isHost ? "closed" : "leave" }); this.timers.forEach(clearInterval);
    try { this.bc?.close(); } catch { /* */ } try { this.peer?.destroy(); } catch { /* */ }
  }
  get me() { return this.players.find((p) => p.id === this.myId); }
}

export function teamPoints(rows: { team: number; pos: number }[]) {
  const pts = [10, 6, 3, 1]; const t = { 1: 0, 2: 0 } as Record<number, number>; rows.forEach((r) => { if (r.team === 1 || r.team === 2) t[r.team] += pts[r.pos - 1] || 0; }); return t;
}
export const POINTS = [10, 6, 3, 1];
