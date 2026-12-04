import * as THREE from "three";
import { getState } from "./store";
import { clamp, lerp } from "./noise";
import type { SoundSpec } from "./cars";

let ctx: AudioContext | null = null;
let master: GainNode, busEngine: GainNode, busFx: GainNode, busAmb: GainNode, busMusic: GainNode, busUi: GainNode, cabinLP: BiquadFilterNode, ambLP: BiquadFilterNode;
let tunnelWet: GainNode, tunnelDelay: DelayNode, tunnelFb: GainNode;
let noiseBuf: AudioBuffer;
let musicNodes: { stop: () => void } | null = null;

export function ensureAudio() {
  if (ctx) { if (ctx.state === "suspended") ctx.resume(); return ctx; }
  const AC = (window as any).AudioContext || (window as any).webkitAudioContext; if (!AC) return null;
  ctx = new AC() as AudioContext;
  master = ctx.createGain(); master.gain.value = 0.92; master.connect(ctx.destination);
  cabinLP = ctx.createBiquadFilter(); cabinLP.type = "lowpass"; cabinLP.frequency.value = 20000; cabinLP.connect(master);
  ambLP = ctx.createBiquadFilter(); ambLP.type = "lowpass"; ambLP.frequency.value = 20000; ambLP.connect(master);
  // Reverberação acústica real de túnel e cânions
  tunnelDelay = ctx.createDelay(0.5); tunnelDelay.delayTime.value = 0.044;
  const tunnelLP = ctx.createBiquadFilter(); tunnelLP.type = "lowpass"; tunnelLP.frequency.value = 2400;
  tunnelFb = ctx.createGain(); tunnelFb.gain.value = 0.0;
  tunnelWet = ctx.createGain(); tunnelWet.gain.value = 0.0;
  cabinLP.connect(tunnelDelay);
  tunnelDelay.connect(tunnelLP); tunnelLP.connect(tunnelFb); tunnelFb.connect(tunnelDelay);
  tunnelLP.connect(tunnelWet); tunnelWet.connect(master);
  busEngine = ctx.createGain();
  const engineComp = ctx.createDynamicsCompressor();
  engineComp.threshold.value = -14;
  engineComp.knee.value = 18;
  engineComp.ratio.value = 4;
  engineComp.attack.value = 0.004;
  engineComp.release.value = 0.14;
  busEngine.connect(engineComp); engineComp.connect(cabinLP);
  busFx = ctx.createGain(); busFx.connect(cabinLP); busAmb = ctx.createGain(); busAmb.connect(ambLP);
  busMusic = ctx.createGain(); busMusic.connect(master); busUi = ctx.createGain(); busUi.connect(master);
  const len = ctx.sampleRate * 2; noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate); const d = noiseBuf.getChannelData(0); let b = 0;
  for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = (b + 0.02 * w) / 1.02; d[i] = w * 0.5 + b * 3.5; }
  applyVolumes(); return ctx;
}
export function setTunnel(t: number) {
  if (!ctx || !tunnelWet) return;
  const k = clamp(t, 0, 1);
  tunnelWet.gain.setTargetAtTime(k * 0.48, ctx.currentTime, 0.08);
  tunnelFb.gain.setTargetAtTime(k * 0.36, ctx.currentTime, 0.08);
}
export function setPaused(p: boolean) {
  if (!ctx) return;
  const s = getState().settings;
  const now = ctx.currentTime;
  busEngine.gain.setTargetAtTime(p ? 0.0001 : s.vEngine, now, 0.04);
  busFx.gain.setTargetAtTime(p ? 0.0001 : s.vFx, now, 0.04);
  busAmb.gain.setTargetAtTime(p ? 0.0001 : s.vAmbient, now, 0.04);
}
export function applyVolumes() {
  if (!ctx) return; const s = getState().settings;
  busEngine.gain.value = s.vEngine; busFx.gain.value = s.vFx; busAmb.gain.value = s.vAmbient; busMusic.gain.value = s.vMusic * 0.5; busUi.gain.value = s.vUi;
}
const noiseSrc = (loop = true) => { const n = ctx!.createBufferSource(); n.buffer = noiseBuf; n.loop = loop; n.loopStart = Math.random(); return n; };

export function uiClick(freq = 880, dur = 0.06) {
  if (!ensureAudio() || !ctx) return; const o = ctx.createOscillator(), g = ctx.createGain(); o.type = "sine"; o.frequency.value = freq; o.frequency.exponentialRampToValueAtTime(freq * 1.5, ctx.currentTime + dur);
  g.gain.value = 0.15; g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur); o.connect(g); g.connect(busUi); o.start(); o.stop(ctx.currentTime + dur + 0.02);
}
export function setCabin(inCabin: boolean, openFactor = 0, camDist = 5) {
  if (!ctx) return;
  // Som dinâmico abafado na cabine (abre mais quando portas/vidros quebram ou ao aproximar do escapamento)
  const open = clamp(openFactor, 0, 1);
  const extCutoff = clamp(18000 - clamp(camDist - 4.5, 0, 14) * 520, 7200, 18000);
  const targetEngineLP = inCabin ? 720 + open * 3800 : extCutoff;
  const targetAmbLP = inCabin ? 1400 + open * 5500 : 18500;
  cabinLP.frequency.setTargetAtTime(targetEngineLP, ctx.currentTime, 0.08);
  ambLP.frequency.setTargetAtTime(targetAmbLP, ctx.currentTime, 0.08);
}
export function setListener(pos: THREE.Vector3, fwd: THREE.Vector3) {
  if (!ctx) return; const l = ctx.listener as any;
  if (l.positionX) { l.positionX.value = pos.x; l.positionY.value = pos.y; l.positionZ.value = pos.z; l.forwardX.value = fwd.x; l.forwardY.value = fwd.y; l.forwardZ.value = fwd.z; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; }
  else { l.setPosition?.(pos.x, pos.y, pos.z); l.setOrientation?.(fwd.x, fwd.y, fwd.z, 0, 1, 0); }
}

const CYL: Record<string, number> = { i4: 2, v6: 3, flat6: 3, v8: 4, v10: 5, v12: 6, w16: 8, ev: 0 };

const bufCache = new Map<string, Promise<AudioBuffer | null>>();
function trimSilence(c: AudioContext, buf: AudioBuffer): AudioBuffer {
  const ch = buf.getChannelData(0); const thr = 0.004; let s = 0, e = ch.length;
  while (s < e - 1024 && Math.abs(ch[s]) < thr) s++;
  while (e > s + 1024 && Math.abs(ch[e - 1]) < thr) e--;
  const sTrim = Math.max(0, s - 32), eTrim = Math.min(ch.length, e + 32);
  if (eTrim - sTrim < 1024 || (sTrim < 120 && ch.length - eTrim < 120)) return buf;
  const out = c.createBuffer(buf.numberOfChannels, eTrim - sTrim, buf.sampleRate);
  for (let k = 0; k < buf.numberOfChannels; k++) out.copyToChannel(buf.getChannelData(k).subarray(sTrim, eTrim), k);
  return out;
}
function loadClip(c: AudioContext, url: string, trim = true): Promise<AudioBuffer | null> {
  let p = bufCache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((ab) => (ab ? c.decodeAudioData(ab) : null))
      .then((b) => (b && trim && !url.endsWith(".ogg") ? trimSilence(c, b) : b))
      .catch(() => null);
    bufCache.set(url, p);
  }
  return p;
}
function loadPackClip(c: AudioContext, pack: string, slot: string): Promise<AudioBuffer | null> {
  return loadClip(c, `/sounds/${pack}/${slot}.ogg`, false).then((b) => b || loadClip(c, `/sounds/${pack}/${slot}.mp3`, slot !== "start"));
}
const triBand = (x: number, a: number, b: number, c: number) => (x <= a || x >= c ? 0 : x < b ? (x - a) / (b - a) : (c - x) / (c - b));

interface LoopLayer { src: AudioBufferSourceNode; gain: GainNode }
export class EngineVoice {
  nodes: AudioNode[] = []; o1!: OscillatorNode; o2!: OscillatorNode; o3!: OscillatorNode; f!: BiquadFilterNode; g!: GainNode; ng!: GainNode; nf!: BiquadFilterNode; turbo!: OscillatorNode; tg!: GainNode;
  scOsc: OscillatorNode | null = null; scG: GainNode | null = null; bassFilter!: BiquadFilterNode;
  lopeAmt = 0; bassGain = 0; pitchMul = 1; scAmt = 0; flutterAmt = 0; prevBoost = 0; lastFlutter = 0;
  tire!: GainNode; tireF!: BiquadFilterNode; crunch!: GainNode; panner: PannerNode | null = null; distLP: BiquadFilterNode | null = null; formant!: BiquadFilterNode; pitchTrim = 1;
  out: GainNode; type: string; ev: boolean; ws!: WaveShaperNode; running = true; noises: AudioBufferSourceNode[] = []; lastPop = 0;
  nitroGain: GainNode | null = null; nitroBP: BiquadFilterNode | null = null; nitroHiss: GainNode | null = null; nitroHissF: BiquadFilterNode | null = null; nitroOsc: OscillatorNode | null = null; nitroOscG: GainNode | null = null; wasNitro = false; loadSmooth = 0;
  fbGain!: GainNode; layers: Partial<Record<"idle" | "low" | "mid" | "high" | "off", LoopLayer>> = {}; tireLayers: Partial<Record<"low" | "med" | "high", LoopLayer>> = {}; sampMix = 0; sampReady = false;
  startBuf: AudioBuffer | null = null; burbleBuf: AudioBuffer | null = null; private packName?: string;
  constructor(type: string, spatial: boolean, pack?: string, carKey = "", profile?: SoundSpec) {
    const c = ensureAudio()!; this.type = type; this.ev = type === "ev"; this.packName = pack;
    this.pitchMul = profile?.pitchMul ?? 1;
    this.lopeAmt = profile?.lope ?? 0;
    this.scAmt = profile?.supercharger ?? 0;
    this.flutterAmt = profile?.turboFlutter ?? 0;
    this.bassGain = profile?.bassBoost ?? 0;
    // Identidade sonora única por veículo: ressonância de coletor/escape (formant), graves e afinação individual
    let h = 2166136261;
    const idStr = (carKey || pack || type);
    for (let i = 0; i < idStr.length; i++) h = Math.imul(h ^ idStr.charCodeAt(i), 16777619);
    const uHash = ((h >>> 0) % 1000) / 1000;
    this.pitchTrim = (0.955 + uHash * 0.095) * this.pitchMul;

    const out = c.createGain(); this.out = out;
    this.bassFilter = c.createBiquadFilter();
    this.bassFilter.type = "lowshelf";
    this.bassFilter.frequency.value = 185;
    this.bassFilter.gain.value = this.ev ? 0 : (1.2 + this.bassGain * 5.2);
    out.connect(this.bassFilter);

    this.formant = c.createBiquadFilter();
    this.formant.type = "peaking";
    const baseF = type === "w16" ? 960 : type === "v12" ? 1320 : type === "v10" ? 1120 : type === "flat6" ? 780 : type === "v8" ? 420 : type === "i6" ? 640 : 520;
    this.formant.frequency.value = baseF * (0.86 + uHash * 0.30);
    this.formant.Q.value = 1.35 + uHash * 0.65;
    this.formant.gain.value = this.ev ? 0 : (2.2 + (uHash - 0.5) * 1.6);
    this.bassFilter.connect(this.formant);

    if (spatial) {
      const dlp = c.createBiquadFilter(); dlp.type = "lowpass"; dlp.frequency.value = 6000; this.distLP = dlp;
      const p = c.createPanner(); p.panningModel = "HRTF"; p.distanceModel = "inverse"; p.refDistance = 1.6; p.rolloffFactor = 2.2; p.maxDistance = 85;
      this.formant.connect(dlp); dlp.connect(p); p.connect(busEngine); this.panner = p;
    } else {
      this.formant.connect(busEngine);
    }
    this.fbGain = c.createGain(); this.fbGain.gain.value = 1; this.fbGain.connect(out);
    this.o1 = c.createOscillator(); this.o1.type = this.ev ? "sine" : "sawtooth"; this.o2 = c.createOscillator(); this.o2.type = this.ev ? "triangle" : "sawtooth"; this.o3 = c.createOscillator(); this.o3.type = this.ev ? "sine" : "square";
    const mix = c.createGain(); mix.gain.value = 0.4; this.o1.connect(mix); const m2 = c.createGain(); m2.gain.value = 0.28; this.o2.connect(m2); m2.connect(mix); const m3 = c.createGain(); m3.gain.value = 0.35; this.o3.connect(m3); m3.connect(mix);
    this.ws = c.createWaveShaper(); const cur = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = (i / 128) - 1; cur[i] = Math.tanh(x * (this.ev ? 1 : 2.6)); } this.ws.curve = cur;
    this.f = c.createBiquadFilter(); this.f.type = "lowpass"; this.f.Q.value = 2; this.g = c.createGain(); this.g.gain.value = 0;
    mix.connect(this.ws); this.ws.connect(this.f); this.f.connect(this.g); this.g.connect(this.fbGain);
    const n = noiseSrc(); this.noises.push(n); this.nf = c.createBiquadFilter(); this.nf.type = "bandpass"; this.nf.Q.value = 0.8; this.ng = c.createGain(); this.ng.gain.value = 0; n.connect(this.nf); this.nf.connect(this.ng); this.ng.connect(this.fbGain);
    this.turbo = c.createOscillator(); this.turbo.type = "sine"; this.tg = c.createGain(); this.tg.gain.value = 0; this.turbo.connect(this.tg); this.tg.connect(out);
    const tn = noiseSrc(); this.noises.push(tn); this.tireF = c.createBiquadFilter(); this.tireF.type = "bandpass"; this.tireF.Q.value = 4; this.tire = c.createGain(); this.tire.gain.value = 0; tn.connect(this.tireF); this.tireF.connect(this.tire); this.tire.connect(this.panner || busFx);
    const cn = noiseSrc(); this.noises.push(cn); const cf = c.createBiquadFilter(); cf.type = "lowpass"; cf.frequency.value = 900; this.crunch = c.createGain(); this.crunch.gain.value = 0; cn.connect(cf); cf.connect(this.crunch); this.crunch.connect(this.panner || busFx);
    [this.o1, this.o2, this.o3, this.turbo].forEach((o) => o.start()); this.noises.forEach((n) => n.start());
    if (this.scAmt > 0 && !this.ev) {
      const sc = c.createOscillator(), scg = c.createGain();
      sc.type = "triangle"; sc.frequency.value = 1200; scg.gain.value = 0;
      sc.connect(scg); scg.connect(out); sc.start();
      this.scOsc = sc; this.scG = scg;
    }

    if (!spatial) {
      // Gás de Nitro N₂O realista: sopro pressurizado em alta pressão + injeção fria sibilante + purga ao soltar
      const nn = noiseSrc(); this.noises.push(nn);
      const nbp = c.createBiquadFilter(); nbp.type = "bandpass"; nbp.frequency.value = 1850; nbp.Q.value = 0.85;
      const ng = c.createGain(); ng.gain.value = 0;
      nn.connect(nbp); nbp.connect(ng); ng.connect(busFx); nn.start();
      this.nitroBP = nbp; this.nitroGain = ng;

      const nh = noiseSrc(); this.noises.push(nh);
      const nhf = c.createBiquadFilter(); nhf.type = "highpass"; nhf.frequency.value = 3900;
      const nhg = c.createGain(); nhg.gain.value = 0;
      nh.connect(nhf); nhf.connect(nhg); nhg.connect(busFx); nh.start();
      this.nitroHissF = nhf; this.nitroHiss = nhg;

      const no = c.createOscillator(); no.type = "triangle"; no.frequency.value = 340;
      const nlf = c.createBiquadFilter(); nlf.type = "lowpass"; nlf.frequency.value = 1100;
      const nog = c.createGain(); nog.gain.value = 0;
      no.connect(nlf); nlf.connect(nog); nog.connect(busFx); no.start();
      this.nitroOsc = no; this.nitroOscG = nog;
    }

    if (pack) {
      const slots: ("idle" | "low" | "mid" | "high" | "off")[] = spatial ? ["idle", "mid", "high"] : ["idle", "low", "mid", "high", "off"];
      Promise.all(slots.map((k) => loadPackClip(c, pack, k).then((b) => [k, b] as const))).then((res) => {
        if (!this.running) return;
        let ok = 0;
        for (const [k, b] of res) {
          if (!b) continue;
          const src = c.createBufferSource(); src.buffer = b; src.loop = true;
          const g = c.createGain(); g.gain.value = 0;
          src.connect(g); g.connect(out); src.start(0);
          this.layers[k] = { src, gain: g }; ok++;
        }
        if (ok > 0) this.sampReady = true;
      });
      if (!spatial) {
        loadPackClip(c, pack, "start").then((b) => {
          if (!this.running || !b) return;
          this.startBuf = b;
        });
        loadClip(c, "/sounds/fx/burble.ogg", false).then((b) => {
          if (!this.running || !b) return;
          this.burbleBuf = b;
        });
        (["low", "med", "high"] as const).forEach((tk) => {
          loadClip(c, `/sounds/tires/${tk}.mp3`, true).then((b) => {
            if (!this.running || !b) return;
            const src = c.createBufferSource(); src.buffer = b; src.loop = true;
            const g = c.createGain(); g.gain.value = 0;
            src.connect(g); g.connect(this.panner || busFx); src.start();
            this.tireLayers[tk] = { src, gain: g };
          });
        });
      }
    }
  }
  playStart() {
    const c = ensureAudio(); if (!c || !this.running) return;
    const t = c.currentTime;
    // 1. Clique mecânico real de girar a chave no miolo de ignição
    burst(0.18, 3600, 0.026, busUi, "bandpass");
    setTimeout(() => { if (ctx) burst(0.14, 2400, 0.022, busUi, "bandpass"); }, 55);

    if (this.ev) {
      // Contator de alta tensão + sinal sonoro de prontidão EV
      const o = c.createOscillator(), g = c.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(520, t + 0.06); o.frequency.exponentialRampToValueAtTime(780, t + 0.24);
      g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.12, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      o.connect(g); g.connect(busUi); o.start(t + 0.05); o.stop(t + 0.36);
      return;
    }

    // 2. Motor de arranque elétrico girando o virabrequim com pulsos de compressão (rrr-rrr-rrr)
    const crankDur = 0.56;
    const stOsc = c.createOscillator(), stMod = c.createOscillator(), stModG = c.createGain(), stBP = c.createBiquadFilter(), stG = c.createGain();
    stOsc.type = "sawtooth"; stOsc.frequency.setValueAtTime(165 * this.pitchTrim, t + 0.06);
    stOsc.frequency.linearRampToValueAtTime(215 * this.pitchTrim, t + 0.06 + crankDur);
    stMod.type = "sine"; stMod.frequency.setValueAtTime(13.5, t + 0.06); // pulsos dos cilindros sob compressão
    stModG.gain.value = 38;
    stMod.connect(stModG); stModG.connect(stOsc.frequency);
    stBP.type = "bandpass"; stBP.frequency.value = 880; stBP.Q.value = 1.6;
    stG.gain.setValueAtTime(0.0001, t);
    stG.gain.linearRampToValueAtTime(0.24, t + 0.09);
    for (let p = 0; p < 4; p++) {
      const tp = t + 0.11 + p * 0.105;
      stG.gain.setValueAtTime(0.26, tp);
      stG.gain.linearRampToValueAtTime(0.13, tp + 0.05);
    }
    stG.gain.exponentialRampToValueAtTime(0.001, t + 0.06 + crankDur);
    stOsc.connect(stBP); stBP.connect(stG); stG.connect(this.out);
    stOsc.start(t + 0.06); stMod.start(t + 0.06);
    stOsc.stop(t + 0.08 + crankDur); stMod.stop(t + 0.08 + crankDur);

    // Engrenagem metálica aguda do bendix do motor de partida
    const wh = c.createOscillator(), whG = c.createGain();
    wh.type = "triangle"; wh.frequency.setValueAtTime(1420 * this.pitchTrim, t + 0.06);
    wh.frequency.linearRampToValueAtTime(1760 * this.pitchTrim, t + 0.06 + crankDur);
    whG.gain.setValueAtTime(0.0001, t); whG.gain.linearRampToValueAtTime(0.055, t + 0.10);
    whG.gain.exponentialRampToValueAtTime(0.0008, t + 0.06 + crankDur);
    wh.connect(whG); whG.connect(this.out); wh.start(t + 0.06); wh.stop(t + 0.08 + crankDur);

    // 3. Pega da combustão + rugido gravado do escapamento (start.mp3 do próprio carro + corpo grave)
    const fireAt = t + 0.48;
    const playRecorded = (buf: AudioBuffer) => {
      if (!this.running) return;
      const src = c.createBufferSource(); src.buffer = buf;
      src.playbackRate.value = this.pitchTrim;
      const g = c.createGain();
      const now = c.currentTime;
      const startWhen = Math.max(now, t + 0.22);
      g.gain.setValueAtTime(0.78, startWhen);
      src.connect(g); g.connect(this.out); src.start(startWhen);
    };
    if (this.startBuf) {
      playRecorded(this.startBuf);
    } else if (this.packName) {
      loadClip(c, `/sounds/${this.packName}/start.ogg`, false)
      .then((b) => b || loadClip(c, `/sounds/${this.packName}/start.mp3`, false))
      .then((b) => {
        if (b) { this.startBuf = b; playRecorded(b); }
      });
    }
    // Pulso grave de ignição dos cilindros ao pegar (garante impacto visceral em qualquer veículo)
    const cyl = CYL[this.type] || 3;
    const bark = c.createOscillator(), barkLP = c.createBiquadFilter(), barkG = c.createGain();
    bark.type = "sawtooth";
    const catchF = (1450 / 60) * cyl * this.pitchTrim;
    bark.frequency.setValueAtTime(catchF * 0.65, fireAt);
    bark.frequency.exponentialRampToValueAtTime(catchF * 1.18, fireAt + 0.14);
    bark.frequency.exponentialRampToValueAtTime(catchF * 0.58, fireAt + 0.52);
    barkLP.type = "lowpass"; barkLP.frequency.setValueAtTime(1900, fireAt); barkLP.frequency.exponentialRampToValueAtTime(620, fireAt + 0.52);
    barkG.gain.setValueAtTime(0.0001, fireAt - 0.02);
    barkG.gain.linearRampToValueAtTime(this.startBuf ? 0.18 : 0.34, fireAt + 0.06);
    barkG.gain.exponentialRampToValueAtTime(0.001, fireAt + 0.55);
    bark.connect(barkLP); barkLP.connect(barkG); barkG.connect(this.out);
    bark.start(fireAt - 0.02); bark.stop(fireAt + 0.58);
  }
  playStop() {
    const c = ensureAudio(); if (!c || !this.running) return;
    const t = c.currentTime;
    burst(0.15, 2900, 0.024, busUi, "bandpass");
    if (!this.ev) {
      const o = c.createOscillator(), g = c.createGain();
      o.type = "triangle"; o.frequency.setValueAtTime(115 * this.pitchTrim, t); o.frequency.exponentialRampToValueAtTime(26, t + 0.22);
      g.gain.setValueAtTime(0.20, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      o.connect(g); g.connect(this.out); o.start(t); o.stop(t + 0.26);
    }
  }
  update(rpm: number, redline: number, throttle: number, boost: number, slide: number, surface: number, wet: number, speed: number, pos?: THREE.Vector3, vol = 1, dist = 0, revLim = false, brakeSlip = 0, engineOn = true, cranking = false) {
    const c = ctx!; const t = c.currentTime; const tc = 0.04;
    const engGate = engineOn ? 1 : (cranking ? 0.04 : 0);
    const engVol = vol * engGate;
    const r01 = clamp(rpm / redline, 0, 1.04);
    this.loadSmooth = this.loadSmooth + (throttle - this.loadSmooth) * 0.25;
    if (this.distLP) this.distLP.frequency.setTargetAtTime(clamp(8500 - dist * 95, 750, 8500), t, 0.08);
    // Ressonância dinâmica do coletor/escapamento conforme o giro sobe
    if (!this.ev) {
      const baseF = this.type === "w16" ? 960 : this.type === "v12" ? 1320 : this.type === "v10" ? 1120 : this.type === "flat6" ? 780 : this.type === "v8" ? 420 : this.type === "i6" ? 640 : 520;
      const lopeM = this.lopeAmt > 0 ? 1 + this.lopeAmt * clamp(1 - r01 * 3.8, 0, 1) * 0.22 * Math.sin(t * 27 + Math.sin(t * 8.5) * 1.4) : 1;
      this.formant.frequency.setTargetAtTime(baseF * this.pitchTrim * (0.88 + 0.28 * r01) * lopeM, t, 0.06);
    }
    // Corte rápido de ignição no limitador de giro (redline bounce realista)
    const limMod = revLim ? (Math.sin(t * 138) > -0.15 ? 1.04 : 0.28) : 1.0;

    if (this.sampReady && this.sampMix < 1) {
      this.sampMix = 1;
    }
    if (this.sampReady) {
      // Silencia osciladores sintéticos ásperos (sawtooth/square) quando há gravações reais 48kHz — áudio puro do motor!
      this.g.gain.setTargetAtTime(0, t, 0.04);
      this.ng.gain.setTargetAtTime(0, t, 0.04);
      this.fbGain.gain.setTargetAtTime(0, t, 0.04);

      const m = this.sampMix * engVol * limMod;
      const pt = this.pitchTrim;
      const e = clamp((rpm - 780) / Math.max(1800, redline - 780), 0, 1.05);
      const hasLow = !!this.layers.low;
      const bandSin = (a: number, b: number) => Math.sin(clamp((e - a) / Math.max(0.01, b - a), 0, 1) * Math.PI * 0.5);
      const bandOut = (a: number, b: number) => Math.cos(clamp((e - a) / Math.max(0.01, b - a), 0, 1) * Math.PI * 0.5);
      const wIdle = e < 0.06 ? 1 : bandOut(0.06, 0.20);
      const wLow = hasLow ? (e < 0.20 ? bandSin(0.06, 0.20) : bandOut(0.32, 0.48)) : 0;
      const wMid = hasLow
        ? (e < 0.48 ? bandSin(0.32, 0.48) : bandOut(0.62, 0.78))
        : (e < 0.24 ? bandSin(0.06, 0.24) : bandOut(0.54, 0.74));
      const wHigh = hasLow ? bandSin(0.62, 0.78) : bandSin(0.54, 0.74);
      const onLoad = 0.26 + 0.74 * this.loadSmooth;
      const offDecel = this.layers.off && throttle < 0.14 && e > 0.18
        ? (1 - throttle / 0.14) * clamp((e - 0.18) / 0.25, 0, 1) * 0.78
        : 0;
      const loadDuck = 1 - offDecel * 0.72;
      if (this.layers.idle) {
        this.layers.idle.gain.gain.setTargetAtTime(wIdle * (0.48 + 0.16 * this.loadSmooth) * m, t, 0.05);
        this.layers.idle.src.playbackRate.setTargetAtTime((0.92 + clamp(e * 1.4, 0, 0.35)) * pt, t, 0.05);
      }
      if (this.layers.low) {
        this.layers.low.gain.gain.setTargetAtTime(wLow * onLoad * loadDuck * 0.85 * m, t, 0.04);
        this.layers.low.src.playbackRate.setTargetAtTime((0.84 + clamp((e - 0.12) * 0.95, 0, 0.42)) * pt, t, 0.04);
      }
      if (this.layers.mid) {
        this.layers.mid.gain.gain.setTargetAtTime(wMid * onLoad * loadDuck * 0.90 * m, t, 0.04);
        this.layers.mid.src.playbackRate.setTargetAtTime((0.84 + clamp((e - (hasLow ? 0.38 : 0.16)) * 0.75, 0, 0.44)) * pt, t, 0.04);
      }
      if (this.layers.high) {
        this.layers.high.gain.gain.setTargetAtTime(wHigh * onLoad * loadDuck * 0.96 * m, t, 0.03);
        this.layers.high.src.playbackRate.setTargetAtTime((0.86 + clamp((e - 0.62) * 0.68, 0, 0.42)) * pt, t, 0.03);
      }
      if (this.layers.off) {
        this.layers.off.gain.gain.setTargetAtTime(offDecel * engVol, t, 0.05);
        this.layers.off.src.playbackRate.setTargetAtTime((0.82 + clamp(e * 0.45, 0, 0.38)) * pt, t, 0.05);
      }
    }
    if (!this.sampReady) {
      if (this.ev) {
        const f = (120 + r01 * 1500) * this.pitchTrim; this.o1.frequency.setTargetAtTime(f, t, tc); this.o2.frequency.setTargetAtTime(f * 2.01, t, tc); this.o3.frequency.setTargetAtTime(f * 0.5, t, tc);
        this.f.frequency.setTargetAtTime(2500 + r01 * 6000, t, tc); this.g.gain.setTargetAtTime((0.04 + 0.1 * throttle) * (0.3 + r01) * engVol, t, tc);
      } else {
        const cyl = CYL[this.type] || 2; const f0 = (Math.max(rpm, 120) / 60) * cyl * this.pitchTrim;
        this.o1.frequency.setTargetAtTime(f0, t, tc); this.o2.frequency.setTargetAtTime(f0 * 2.004, t, tc); this.o3.frequency.setTargetAtTime(f0 * 0.5, t, tc);
        this.f.frequency.setTargetAtTime(350 + (1500 + 7000 * throttle) * (0.2 + 0.8 * r01), t, tc);
        this.g.gain.setTargetAtTime((0.10 + 0.22 * throttle + 0.1 * r01) * engVol * limMod, t, tc);
        this.nf.frequency.setTargetAtTime(600 + r01 * 2400, t, tc); this.ng.gain.setTargetAtTime((0.02 + 0.12 * throttle * r01) * engVol * limMod, t, tc);
      }
    }
    this.turbo.frequency.setTargetAtTime(2100 + boost * 6800, t, 0.05); this.tg.gain.setTargetAtTime(boost * (0.014 + 0.014 * throttle + this.flutterAmt * 0.012) * engVol, t, 0.06);
    if (this.scOsc && this.scG) {
      this.scOsc.frequency.setTargetAtTime((980 + r01 * 5600) * this.pitchMul, t, 0.04);
      this.scG.gain.setTargetAtTime(this.scAmt * (0.14 + 0.86 * this.loadSmooth) * Math.pow(r01, 0.85) * 0.038 * engVol, t, 0.04);
    }
    if (this.flutterAmt > 0.25 && this.prevBoost > 0.44 && throttle < 0.14 && t - this.lastFlutter > 0.28) {
      this.lastFlutter = t;
      for (let k = 0; k < 3; k++) {
        const dt = k * 0.065;
        setTimeout(() => { if (this.running && ctx) burst(0.11 * this.flutterAmt * (1 - k * 0.25) * vol, (2950 - k * 340) * this.pitchMul, 0.055, this.out, "bandpass"); }, dt * 1000);
      }
    }
    this.prevBoost = this.prevBoost * 0.85 + boost * 0.15;
    // Som de pneus diferenciado: atrito sob limite de frenagem (scrub grave) vs derrapagem lateral / drift progressivo
    const asphalt = surface === 0; const sl = clamp(slide, 0, 1); const bSl = clamp(brakeSlip, 0, 1);
    const hasTireSamples = !!(this.tireLayers.low || this.tireLayers.med || this.tireLayers.high);
    if (hasTireSamples && asphalt) {
      const ts = sl * (0.30 + 0.08 * clamp(speed / 120, 0, 1)) * vol;
      const pitchTire = lerp(0.96 + sl * 0.16, 0.84, bSl * 0.75);
      if (this.tireLayers.low) {
        this.tireLayers.low.gain.gain.setTargetAtTime(Math.max(triBand(sl, 0.04, 0.28, 0.62), bSl * 0.65) * ts, t, 0.04);
        this.tireLayers.low.src.playbackRate.setTargetAtTime(pitchTire, t, 0.05);
      }
      if (this.tireLayers.med) {
        this.tireLayers.med.gain.gain.setTargetAtTime(triBand(sl, 0.28, 0.60, 0.92) * ts, t, 0.04);
        this.tireLayers.med.src.playbackRate.setTargetAtTime(pitchTire * 1.02, t, 0.05);
      }
      if (this.tireLayers.high) {
        this.tireLayers.high.gain.gain.setTargetAtTime(clamp((sl - 0.56) * 2.4, 0, 1) * (1 - bSl * 0.35) * ts, t, 0.04);
        this.tireLayers.high.src.playbackRate.setTargetAtTime(pitchTire * 1.04, t, 0.05);
      }
      this.tireF.frequency.setTargetAtTime(620 + bSl * 420, t, 0.05);
      this.tire.gain.setTargetAtTime(bSl * 0.07 * vol, t, 0.04);
    } else {
      this.tireF.frequency.setTargetAtTime((wet > 0.4 ? 680 : 1020) + sl * 860 - bSl * 240, t, 0.05);
      this.tire.gain.setTargetAtTime(asphalt ? sl * 0.16 * vol : 0, t, 0.05);
      if (this.tireLayers.low) this.tireLayers.low.gain.gain.setTargetAtTime(0, t, 0.05);
      if (this.tireLayers.med) this.tireLayers.med.gain.gain.setTargetAtTime(0, t, 0.05);
      if (this.tireLayers.high) this.tireLayers.high.gain.gain.setTargetAtTime(0, t, 0.05);
    }
    this.crunch.gain.setTargetAtTime(!asphalt ? clamp(speed / 30, 0, 1) * (0.12 + sl * 0.22) * vol : 0, t, 0.08);
    if (this.panner && pos) { const p = this.panner as any; if (p.positionX) { p.positionX.setTargetAtTime(pos.x, t, 0.05); p.positionY.setTargetAtTime(pos.y, t, 0.05); p.positionZ.setTargetAtTime(pos.z, t, 0.05); } else p.setPosition(pos.x, pos.y, pos.z); }
  }
  updateNitro(active: boolean, level: number, speedKmh = 0) {
    if (!ctx || !this.nitroGain || !this.nitroBP || !this.nitroOsc || !this.nitroOscG || !this.nitroHiss || !this.nitroHissF) return;
    const t = ctx.currentTime;
    const on = active && level > 0.02;
    const spK = Math.min(1.4, Math.max(0, speedKmh / 240));
    if (on && !this.wasNitro) {
      // Abertura instantânea da válvula solenoide + ignição rica de gás N₂O
      burst(0.32, 3400, 0.11, busFx, "bandpass");
      burst(0.38, 280, 0.18, this.out, "lowpass");
      const ignOsc = ctx.createOscillator(), ignG = ctx.createGain();
      ignOsc.type = "triangle"; ignOsc.frequency.setValueAtTime(145, t);
      ignOsc.frequency.exponentialRampToValueAtTime(52, t + 0.19);
      ignG.gain.setValueAtTime(0.28, t); ignG.gain.exponentialRampToValueAtTime(0.001, t + 0.20);
      ignOsc.connect(ignG).connect(this.out); ignOsc.start(t); ignOsc.stop(t + 0.21);
    } else if (!on && this.wasNitro) {
      // Purga dupla de gás pressurizado ao soltar o nitro ("psshhh!")
      burst(0.26, 4800, 0.26, busFx, "highpass");
      burst(0.18, 1950, 0.16, busFx, "bandpass");
    }
    this.wasNitro = on;
    const str = on ? 1 : 0;
    const flutter = 1 + Math.sin(t * 28) * 0.075 + Math.sin(t * 71) * 0.03;
    this.nitroBP.frequency.setTargetAtTime(on ? (1580 + level * 920 + spK * 680) * flutter : 900, t, 0.05);
    this.nitroGain.gain.setTargetAtTime(str * (0.28 + spK * 0.08), t, on ? 0.035 : 0.11);
    this.nitroHissF.frequency.setTargetAtTime(on ? 3700 + level * 1400 + spK * 1100 : 2800, t, 0.05);
    this.nitroHiss.gain.setTargetAtTime(str * (0.17 + spK * 0.06), t, on ? 0.035 : 0.10);
    this.nitroOsc.frequency.setTargetAtTime(on ? 240 + level * 180 + spK * 240 : 180, t, 0.06);
    this.nitroOscG.gain.setTargetAtTime(str * (0.044 + spK * 0.022), t, on ? 0.04 : 0.12);
  }
  pop(tunnel = 0) {
    if (!ctx) return; const t = ctx.currentTime; if (t - this.lastPop < 0.068) return; this.lastPop = t;
    const jit = 0.86 + Math.random() * 0.28;
    const tail = 1 + tunnel * 0.72;
    if (this.burbleBuf && this.burbleBuf.duration > 0.2) {
      const bs = ctx.createBufferSource();
      bs.buffer = this.burbleBuf;
      bs.playbackRate.value = (0.85 + Math.random() * 0.32) * (0.94 + this.pitchMul * 0.08);
      const dur = Math.min(0.28 * tail, this.burbleBuf.duration * 0.55);
      const off = Math.random() * Math.max(0.01, this.burbleBuf.duration - dur - 0.02);
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.001, t);
      bg.gain.linearRampToValueAtTime(0.55 + tunnel * 0.18, t + 0.012);
      bg.gain.exponentialRampToValueAtTime(0.001, t + dur);
      bs.connect(bg); bg.connect(this.out);
      bs.start(t, off, dur + 0.02);
    } else {
      burst(0.26, 2100 * jit, 0.055 * tail, this.out, "bandpass");
    }
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "triangle"; o.frequency.setValueAtTime(145 * jit, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.085);
    g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.095 * tail);
    o.connect(g); g.connect(this.out); o.start(); o.stop(t + 0.105 * tail);
  }
  stop() { this.running = false; try { [this.o1, this.o2, this.o3, this.turbo, this.scOsc, this.nitroOsc].forEach((o) => o?.stop()); this.noises.forEach((n) => n.stop()); Object.values(this.layers).forEach((l) => l?.src.stop()); Object.values(this.tireLayers).forEach((l) => l?.src.stop()); this.out.disconnect(); this.panner?.disconnect(); } catch { /* */ } }
}

function burst(gain: number, cutoff: number, dur: number, dest: AudioNode, type: BiquadFilterType = "lowpass") {
  if (!ctx) return; const n = noiseSrc(false); const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = cutoff; const g = ctx.createGain(); g.gain.value = gain; g.gain.exponentialRampToValueAtTime(0.0005, ctx.currentTime + dur);
  n.connect(f); f.connect(g); g.connect(dest); n.start(); n.stop(ctx.currentTime + dur + 0.05);
}
export function sfxCollision(power: number) { if (!ensureAudio() || !ctx) return; burst(0.6 * power + 0.1, 1200, 0.35, busFx); const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 120; o.frequency.exponentialRampToValueAtTime(40, ctx.currentTime + 0.3); g.gain.value = 0.5 * power; g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35); o.connect(g); g.connect(busFx); o.start(); o.stop(ctx.currentTime + 0.4); }
export function sfxBump(power: number) { if (!ensureAudio()) return; burst(0.18 * power, 300, 0.18, busFx); }
export function sfxThunder(delay: number, power: number) { if (!ensureAudio() || !ctx) return; setTimeout(() => { burst(0.9 * power, 220, 3.2, busAmb); burst(0.5 * power, 90, 4.5, busAmb); }, delay * 1000); }
export function sfxShift(up = true, turbo = false, rpmRatio = 0.8) {
  if (!ensureAudio() || !ctx) return;
  const t = ctx.currentTime;
  const jit = 0.92 + Math.random() * 0.16;
  // Corte rápido de dupla embreagem (DCT bark) na subida + punta-tacco visceral na reduzida
  burst((up ? 0.12 : 0.095) * (0.7 + 0.35 * rpmRatio), (up ? 2450 : 1550) * jit, 0.058, busFx, "bandpass");
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = up ? "sawtooth" : "triangle";
  o.frequency.setValueAtTime((up ? 155 : 210) * jit, t);
  o.frequency.exponentialRampToValueAtTime(48, t + 0.055);
  g.gain.setValueAtTime(up ? 0.11 * rpmRatio : 0.10, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.062);
  o.connect(g); g.connect(busFx); o.start(t); o.stop(t + 0.068);
  if (up && turbo && rpmRatio > 0.50) {
    burst(0.14 * rpmRatio, 3400 * jit, 0.15, busFx, "bandpass");
  } else if (!up && rpmRatio > 0.40) {
    burst(0.10 * rpmRatio, 1080 * jit, 0.095, busFx, "bandpass");
  }
}
export function sfxHorn() { if (!ensureAudio() || !ctx) return; const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(); o.type = o2.type = "square"; o.frequency.value = 420; o2.frequency.value = 530; g.gain.value = 0.08; o.connect(g); o2.connect(g); g.connect(busFx); o.start(); o2.start(); o.stop(ctx.currentTime + 0.4); o2.stop(ctx.currentTime + 0.4); }

export class Ambient {
  wind!: GainNode; windF!: BiquadFilterNode; rain!: GainNode; road!: GainNode; roadF!: BiquadFilterNode; started = false; nodes: AudioBufferSourceNode[] = []; brake!: GainNode; brakeO!: OscillatorNode; bird!: GainNode;
  start() {
    const c = ensureAudio(); if (!c || this.started) return; this.started = true;
    const mk = (type: BiquadFilterType, f: number, q = 0.7) => { const n = noiseSrc(); const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); g.gain.value = 0; n.connect(fl); fl.connect(g); n.start(); this.nodes.push(n); return { g, fl }; };
    const w = mk("lowpass", 300); w.g.connect(busAmb); this.wind = w.g; this.windF = w.fl;
    const r = mk("highpass", 1800); r.g.connect(busAmb); this.rain = r.g;
    const ro = mk("bandpass", 360, 0.85); ro.g.connect(busFx); this.road = ro.g; this.roadF = ro.fl;
    this.brakeO = c.createOscillator(); this.brakeO.type = "sine"; this.brakeO.frequency.value = 3100; this.brake = c.createGain(); this.brake.gain.value = 0; this.brakeO.connect(this.brake); this.brake.connect(busFx); this.brakeO.start();
  }
  update(speed: number, rain: number, brakeSq: number, cabin: boolean, windy: number, onAsphalt = 1) {
    if (!ctx || !this.started) return; const t = ctx.currentTime; const s = clamp(speed / 78, 0, 1);
    this.windF.frequency.setTargetAtTime(220 + s * 2050, t, 0.1); this.wind.gain.setTargetAtTime(s * s * 0.46 + windy * 0.04, t, 0.1);
    this.rain.gain.setTargetAtTime(rain * (cabin ? 0.1 : 0.22), t, 0.3);
    // Ruído dinâmico de rolagem dos pneus no asfalto
    this.road.gain.setTargetAtTime(Math.pow(s, 0.85) * 0.22 * (0.35 + 0.65 * onAsphalt), t, 0.09);
    this.roadF.frequency.setTargetAtTime(240 + s * 680 + rain * 220, t, 0.09);
    this.brake.gain.setTargetAtTime(brakeSq * 0.008, t, 0.05);
  }
  stop() { this.nodes.forEach((n) => { try { n.stop(); } catch { /* */ } }); try { this.brakeO.stop(); } catch { /* */ } this.started = false; this.nodes = []; }
}

export function startMusic(mood: "menu" | "race" = "menu") {
  stopMusic(); const c = ensureAudio(); if (!c) return;
  // Em corrida não há trilha sintética: os pads graves em dente-de-serra soavam como um motor "fantasma" ao fundo, mesmo parado
  if (mood === "race") return;
  // Menu: pad ambiente suave só com senoides em registro médio/agudo (nada que lembre ronco de motor)
  const chords = [[261.6, 329.6, 392, 523.3], [220, 261.6, 329.6, 440], [246.9, 293.7, 392, 493.9], [196, 246.9, 329.6, 392]];
  const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1500; lp.connect(busMusic);
  const oscs: OscillatorNode[] = []; const gains: GainNode[] = [];
  for (let i = 0; i < 4; i++) { const o = c.createOscillator(); o.type = "sine"; o.detune.value = (i - 1.5) * 4; const g = c.createGain(); g.gain.value = 0.05; o.connect(g); g.connect(lp); o.start(); oscs.push(o); gains.push(g); }
  let k = 0; const set = () => { const ch = chords[k % chords.length]; oscs.forEach((o, i) => o.frequency.setTargetAtTime(ch[i], c.currentTime, 2.2)); k++; }; set();
  const iv = setInterval(set, 8000);
  musicNodes = { stop: () => { clearInterval(iv); oscs.forEach((o) => { try { o.stop(); } catch { /* */ } }); } };
}
export function stopMusic() { musicNodes?.stop(); musicNodes = null; }
