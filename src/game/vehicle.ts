import * as THREE from "three";
import { CarSpec, CarModel } from "./cars";
import { World, SURF, RoadQ } from "./world";
import { clamp, lerp, smoothstep } from "./noise";
import { puddleMask } from "./atmosphere";

const V = THREE.Vector3, Q = THREE.Quaternion;
const _vA = new V(), _vB = new V(), _vC = new V(), _vD = new V(), _vE = new V(), _vF = new V();
const _qA = new Q();
const _qFlatX = new Q().setFromAxisAngle(new V(1, 0, 0), -Math.PI / 2);
const _qLeanInv = new Q();
const _m4A = new THREE.Matrix4();
const _m3R = new THREE.Matrix3(), _m3RT = new THREE.Matrix3(), _m3I = new THREE.Matrix3();
export interface Inputs { throttle: number; brake: number; steer: number; handbrake: boolean; shiftUp: boolean; shiftDown: boolean; nitro?: boolean }
export const noInput = (): Inputs => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, shiftUp: false, shiftDown: false, nitro: false });
export interface Assists { abs: boolean; tcs: boolean; esc: boolean; assist: number; auto: boolean }
export interface Env { world: World; wet: number; pud: number; temp: number }

const MU = [1.54, 0.94, 0.76, 0.65, 0.90, 0.48, 1.10, 0.50]; // asfalto de alta aderência, cascalho, grama, areia, terra, neve, rocha, lama
const CRR = [0.011, 0.028, 0.055, 0.145, 0.042, 0.058, 0.024, 0.13];
const G = 9.81;

export interface WheelState {
  mount: THREE.Vector3; front: boolean; left: boolean; r: number; omega: number; L: number; comp: number; contact: boolean; center: THREE.Vector3; cp: THREE.Vector3; n: THREE.Vector3;
  slipR: number; slipA: number; fz: number; fx: number; fy: number; temp: number; wear: number; surf: number; pm: number; sliding: number; steer: number; rot: number; visRot: number; hg: number; sprayK: number; skid: number; lastCompVel: number; camber: number;
}

export class Vehicle {
  spec: CarSpec; model: CarModel | null = null;
  pos = new V(); quat = new Q(); vel = new V(); ang = new V();
  mass: number; I: THREE.Vector3; zcom: number; ride = 0;
  wheels: WheelState[] = [];
  gear = 1; rpm = 1000; steerAngle = 0; throttle = 0; brake = 0; boost = 0; shiftT = 0; shiftCut = 0;
  speed = 0; speedKmh = 0; fuel = 1; engTemp = 70; lateralG = 0; longG = 0; slipDeg = 0; yawRate = 0; drifting = false; driftScore = 0;
  absActive = false; tcsActive = false; escActive = false; absT = 0; collisionPower = 0; offroad = 0; surface = 0; airborne = false;
  fwd = new V(0, 0, -1); right = new V(1, 0, 0); upv = new V(0, 1, 0); prevVel = new V(); selfAlign = 0; inContactCount = 4;
  kS = [0, 0, 0, 0]; cS = [0, 0, 0, 0]; k: number[] = []; Lmax = 0; Lmin = 0; restL = 0.16; maxBump = 0.07; maxDrop = 0.095; wheelI = 1.45;
  wheelBump = [0, 0, 0, 0]; wheelBent = [0, 0, 0, 0]; escWheelBrake = [0, 0, 0, 0];
  nitro = 1; nitroActive = false; nitroSurge = 0; visRoll = 0; visPitch = 0; visHeave = 0; shiftImpulse = 0; tireType: "street" | "sport" | "offroad" | "slick" = "sport";
  dirt = 0; landingPower = 0; private airTime = 0; private airDropVel = 0;
  engineOn = true; cranking = 0; startFlare = 0;
  hist = { lat: 0 }; popT = 0; popping = false; revLimiter = false; flipped = 0; nextGear = 0; progress = 0; lap = 0; idx = 0; lastIdx = 0; lapStart = 0; lapTimes: number[] = []; finished = false; name = "Piloto"; team = 0; isPlayer = false; id = 0;
  private prevThr = 0; private highThrT = 0; private popBurst = 0;
  private tmpq: RoadQ = { d: 0, lat: 0, idx: 0, i: -1, t: 0, y: 0 };

  constructor(spec: CarSpec, ride = 0) {
    this.spec = spec; this.mass = spec.mass; this.ride = ride;
    const L = spec.body.L, W = spec.body.W, H = spec.body.H;
    const vc = spec.vclass || "super";
    // Inércia polar individual: motor central/fibra de carbono gira mais rápido; sedãs e dianteiros pesados têm mais momento polar
    const midEng = Math.abs(spec.front - 0.44) < 0.045 ? -0.08 : spec.front >= 0.50 ? 0.09 : 0;
    const massNorm = clamp((this.mass - 900) / 1100, -0.15, 0.85);
    const yawK = clamp(0.78 + massNorm * 0.16 + midEng, 0.68, 1.04);
    this.I = new V((this.mass * (L * L + H * H)) / 12 * 1.14, (this.mass * (L * L + W * W)) / 12 * yawK, (this.mass * (W * W + H * H)) / 12 * 1.22);
    const wb = spec.wheelbase; this.zcom = -wb / 2 + (1 - spec.front) * wb;
    const clsStiff = vc === "gt" || vc === "hyper" ? 1.52 : vc === "super" ? 1.32 : vc === "offroad" ? 0.92 : 1.15;
    const f = 1.15 + 0.65 * spec.stiff * clsStiff;
    const mFront = (this.mass * spec.front) / 2, mRear = (this.mass * (1 - spec.front)) / 2;
    this.maxBump = vc === "offroad" ? 0.14 : vc === "sedan" || vc === "classic" ? 0.082 : vc === "gt" ? 0.056 : 0.068;
    this.maxDrop = vc === "offroad" ? 0.165 : vc === "sedan" || vc === "classic" ? 0.105 : 0.088;
    this.restL = vc === "offroad" ? 0.24 : 0.17;
    this.Lmax = this.restL + this.maxDrop;
    this.Lmin = this.restL - this.maxBump;
    for (let i = 0; i < 4; i++) {
      const front = i < 2, left = i % 2 === 0; const mw = front ? mFront : mRear;
      const k = mw * Math.pow(2 * Math.PI * (f + (front ? 0.16 : 0)), 2); this.k.push(k);
      const dampRatio = vc === "offroad" ? 0.34 : 0.42;
      const c = 2 * dampRatio * Math.sqrt(k * mw); this.cS[i] = c;
      const comp0 = clamp((mw * G) / k, 0.02, this.maxDrop * 0.75);
      this.wheels.push({ mount: new V((left ? -1 : 1) * spec.track / 2, spec.wheelR + this.restL - ride - spec.cgH, (front ? -wb / 2 : wb / 2) - this.zcom), front, left, r: spec.wheelR, omega: 0, L: this.restL, comp: comp0, contact: true, center: new V(), cp: new V(), n: new V(0, 1, 0), slipR: 0, slipA: 0, fz: mw * G, fx: 0, fy: 0, temp: 40, wear: 0, surf: 0, pm: 0, sliding: 0, steer: 0, rot: 0, visRot: 0, hg: 0, sprayK: 0, skid: 0, lastCompVel: 0, camber: 0 });
    }
    this.kS = [0, 0, 0, 0];
  }

  attachModel(m: CarModel) {
    this.model = m;
    for (let i = 0; i < 4; i++) {
      const wn = m.wheels[i];
      if (wn && wn.r > 0.1) {
        this.wheels[i].r = wn.r;
        this.wheels[i].mount.y = wn.r + this.restL - this.ride - this.spec.cgH;
      }
    }
    if (m.archTravel && m.archTravel > 0.025) {
      this.maxBump = Math.min(this.maxBump, m.archTravel);
      this.Lmin = this.restL - this.maxBump;
    }
  }

  place(x: number, y: number, z: number, heading: number) {
    this.quat.setFromAxisAngle(new V(0, 1, 0), heading);
    this.pos.set(x, y + this.spec.cgH + this.ride + 0.02, z); this.vel.set(0, 0, 0); this.ang.set(0, 0, 0);
    this.updateAxes();
    this.wheels.forEach((w) => {
      w.omega = 0; w.rot = 0; w.visRot = 0; w.temp = 40;
      w.L = this.restL; w.hg = y; w.n.set(0, 1, 0); w.contact = true;
      w.center.copy(w.mount).applyQuaternion(this.quat).add(this.pos).addScaledVector(this.upv, -w.L);
      w.cp.copy(w.center).addScaledVector(w.n, -w.r);
    });
    this.dirt = 0; this.landingPower = 0; this.airTime = 0; this.airDropVel = 0;
    this.wheelBent = [0, 0, 0, 0];
    this.gear = 1; this.rpm = this.engineOn ? (this.spec.idle || 0) : 0;
  }
  setEngineOff() {
    this.engineOn = false; this.cranking = 0; this.startFlare = 0;
    this.rpm = 0; this.throttle = 0; this.boost = 0; this.nitroActive = false; this.revLimiter = false; this.popping = false;
  }
  startEngine() {
    if (this.engineOn || this.cranking > 0) return;
    this.cranking = this.spec.sound === "ev" ? 0.24 : 0.64;
    this.startFlare = 0;
  }
  updateAxes() { this.fwd.set(0, 0, -1).applyQuaternion(this.quat); this.right.set(1, 0, 0).applyQuaternion(this.quat); this.upv.set(0, 1, 0).applyQuaternion(this.quat); }
  get ratio() { const s = this.spec; if (s.sound === "ev") return s.final; const g = this.gear; if (g === 0) return 0; if (g < 0) return -3.2 * s.final; return s.gears[Math.min(g, s.gears.length) - 1] * s.final; }
  gearLabel() { return this.spec.sound === "ev" ? (this.gear < 0 ? "R" : "D") : this.gear < 0 ? "R" : this.gear === 0 ? "N" : String(this.gear); }
  torqueAt(rpm: number) {
    const s = this.spec; const x = rpm / s.peakRpm;
    if (s.sound === "ev") { const base = 0.32 * (s.redline / s.peakRpm); const t = x < base ? 1 : base / x; return s.tq * 1.15 * t * (rpm > s.redline ? 0 : 1); }
    // Curva de torque individual conforme arquitetura do motor (aspirado V10/V12 de giro alto vs biturbo encorpado em baixa)
    const lowFloor = s.turbo ? 0.86 : (s.sound === "v12" || s.sound === "v10" ? 0.72 : 0.78);
    let t = x < 0.78 ? lerp(lowFloor, 1.0, smoothstep(0.06, 0.68, x)) : lerp(1.0, s.turbo ? 0.80 : 0.88, smoothstep(0.78, 1.24, x));
    if (s.turbo) t *= 0.82 + 0.18 * this.boost;
    if (rpm > s.redline) t = 0; return s.tq * t;
  }

  step(dt: number, inp: Inputs, env: Env, as: Assists) {
    const s = this.spec; const n = 4; const h = dt / n; const world = env.world;
    const vc = s.vclass || "super";
    // Direção progressiva e precisa no asfalto: limita o ângulo máximo ao envelope real de aderência em alta velocidade (evita esterçar além do pico do pneu e passar reto)
    const vFwd = this.vel.dot(this.fwd); const spd = Math.abs(vFwd); const vl = this.vel.dot(this.right);
    const massAgile = clamp(1.06 - (this.mass - 1350) / 4500, 0.92, 1.08);
    let maxSteer = lerp(vc === "offroad" ? 0.64 : 0.60, (vc === "gt" || vc === "hyper" ? 0.16 : 0.14) * massAgile, Math.pow(smoothstep(4, 90, spd), 0.86));
    if (!inp.handbrake && Math.abs(this.slipDeg) < 16.5 && spd > 11) {
      const muSurf = MU[this.surface] * s.grip * (1 - 0.15 * env.wet);
      const aeroG = (0.5 * 1.225 * s.down * 1.45 * s.area * spd * spd) / Math.max(800, this.mass);
      const aLatMax = (muSurf * G + aeroG) * 1.22;
      const kinSteer = Math.atan((aLatMax * s.wheelbase) / Math.max(spd * spd, 25));
      const optSlip = lerp(0.185, 0.108, smoothstep(14, 72, spd)) * massAgile;
      maxSteer = Math.min(maxSteer, clamp(kinSteer + optSlip, 0.090, 0.62));
    } else if (inp.handbrake || Math.abs(this.slipDeg) >= 16.5) {
      maxSteer = Math.max(maxSteer, 0.45);
    }
    const steerAbs = Math.abs(inp.steer);
    const steerCurve = Math.sign(inp.steer) * (steerAbs < 0.35 ? Math.pow(steerAbs / 0.35, 1.32) * 0.35 : 0.35 + Math.pow((steerAbs - 0.35) / 0.65, 1.08) * 0.65);
    const frontBendAvg = (Math.abs(this.wheelBent[0]) + Math.abs(this.wheelBent[1])) * 0.5;
    const bendPull = clamp((this.wheelBent[0] - this.wheelBent[1]) * 0.14 + (this.wheelBent[2] - this.wheelBent[3]) * 0.05, -0.22, 0.22);
    let target = steerCurve * maxSteer * (1 - frontBendAvg * 0.36) + bendPull * (0.30 + 0.70 * smoothstep(2, 16, spd));
    // Assistência dinâmica em velocidade: mantém pneus dianteiros perto do ângulo ótimo de aderência e facilita contra-esterço fluido
    if (spd > 10 && !inp.handbrake && as.assist > 0) {
      const avgSlipF = (this.wheels[0].slipA + this.wheels[1].slipA) * 0.5;
      const optFrontSlip = (this.offroad > 0.25 ? 0.26 : 0.175) * (1 - 0.15 * env.wet);
      if (Math.abs(avgSlipF) > optFrontSlip && Math.sign(avgSlipF) === Math.sign(target || 1)) {
        const trim = clamp((Math.abs(avgSlipF) - optFrontSlip) * (0.48 + as.assist * 0.55), 0, 0.52);
        target *= 1 - trim;
      }
      const beta = Math.atan2(vl, Math.max(spd, 1.5)) * Math.sign(vFwd || 1);
      const permitBeta = inp.handbrake ? 0.45 : (Math.abs(inp.steer) > 0.7 && this.throttle > 0.85 && spd < 24 ? 0.16 : 0.055);
      const bd = Math.sign(beta) * Math.max(0, Math.abs(beta) - permitBeta);
      target += clamp(bd * (0.54 + as.assist * 0.84), -0.36, 0.36);
    }
    const counterSteer = Math.abs(this.slipDeg) > 10 && Math.sign(inp.steer) === Math.sign(this.slipDeg);
    const returning = Math.abs(inp.steer) < 0.05 || Math.sign(inp.steer) !== Math.sign(this.steerAngle) || counterSteer;
    const rate = (returning ? 16.5 : 11.6) * lerp(1.0, 0.82, smoothstep(14, 88, spd));
    this.steerAngle = lerp(this.steerAngle, target, 1 - Math.exp(-rate * dt)); this.steerAngle = clamp(this.steerAngle, -0.64, 0.64);
    // marchas
    this.updateGears(dt, inp, as);
    const rev = this.gear < 0;
    const drive = rev ? inp.brake : inp.throttle; let brakeIn = rev ? inp.throttle : inp.brake;
    if (as.auto || s.sound === "ev") {
      if (this.gear >= 0 && inp.brake > 0.1 && inp.throttle < 0.05 && spd < 1.2 && vFwd < 0.8) { this.gear = -1; }
      if (this.gear < 0 && inp.throttle > 0.1 && inp.brake < 0.05 && spd < 1.5) { this.gear = 1; }
    }
    this.throttle = lerp(this.throttle, drive, 1 - Math.exp(-(drive > this.throttle ? 18 : 22) * dt));
    this.brake = lerp(this.brake, brakeIn, 1 - Math.exp(-(brakeIn > this.brake ? 32 : 24) * dt)); brakeIn = this.brake;
    // ambiente por roda + decaimento de solavancos em pedras pequenas
    const wheelPos = new V();
    let anyContact = 0; let tcsCut = 1; let absAny = false;
    for (let i = 0; i < 4; i++) {
      this.wheelBump[i] = Math.max(0, this.wheelBump[i] - dt * 0.45);
      this.escWheelBrake[i] = 0;
      const w = this.wheels[i]; wheelPos.copy(w.mount).applyQuaternion(this.quat).add(this.pos);
      w.surf = world.surfaceAt(wheelPos.x, wheelPos.z); w.pm = 0;
      if (w.surf === SURF.asphalt) { const q = world.query(wheelPos.x, wheelPos.z, this.tmpq); if (q.i >= 0) { const pool = lerp(world.road.pool[q.i], world.road.pool[q.i + 1], q.t); w.pm = puddleMask(wheelPos.x, wheelPos.z, pool, env.pud, (q.lat / world.road.hw + 1) / 2); } }
    }
    this.offroad = this.wheels.filter((w) => w.surf !== SURF.asphalt).length / 4; this.surface = this.wheels.reduce((a, w) => Math.max(a, w.surf), 0);
    const preVel = this.vel.clone();
    const pitchSin = this.fwd.y; // > 0 subindo barranco
    const climbing = pitchSin > 0.09 && vFwd >= -1.5;
    // TCS inteligente & 4x4 EDL + modulação gradual em curvas críticas
    if (as.tcs && !inp.handbrake) {
      const drv = this.wheels.filter((w) => (s.drive === "AWD" ? true : s.drive === "FWD" ? w.front : !w.front));
      const slipThresh = (this.offroad > 0.25 ? 4.2 : 2.6) + 0.09 * spd + (vc === "hyper" || vc === "super" ? 1.0 : 0);
      const ex = Math.max(...drv.map((w) => w.omega * s.wheelR - spd * Math.sign(vFwd || 1) - slipThresh));
      const allowClimb = climbing && s.drive === "AWD" && spd < 12;
      if (ex > 0 && !allowClimb) { tcsCut = clamp(1 - ex * 0.10, 0.62, 1); this.tcsActive = true; } else this.tcsActive = false;
      const permitDrift = Math.abs(inp.steer) > 0.45 && this.throttle > 0.6 && vc !== "sedan";
      const slipTrigger = permitDrift ? 22 : 13;
      if (as.esc && Math.abs(this.slipDeg) > slipTrigger && spd > 12) { tcsCut = Math.min(tcsCut, clamp(1 - (Math.abs(this.slipDeg) - slipTrigger) * 0.032, 0.48, 1)); this.tcsActive = true; }
    } else this.tcsActive = false;
    // Redução progressiva suave em curva de alta se assist > 0.25 e estiver entrando muito acima do limite lateral
    if (as.esc && as.assist > 0.25 && spd > 22 && Math.abs(this.steerAngle) > 0.06 && !inp.handbrake) {
      const muEst = MU[this.surface] * s.grip * (1 - 0.15 * env.wet);
      const latDemand = Math.abs((spd * spd * Math.sin(Math.abs(this.steerAngle))) / s.wheelbase) / G;
      if (latDemand > muEst * 1.12 && Math.abs(this.slipDeg) > 9) {
        tcsCut = Math.min(tcsCut, clamp(1 - (latDemand - muEst * 1.12) * 0.35 * as.assist, 0.55, 1));
      }
    }
    this.absT += dt * 18; this.absActive = false;
    // motor + ignição (chave/partida) + crawl 4x4 para subidas
    if (this.cranking > 0) {
      this.cranking = Math.max(0, this.cranking - dt);
      this.rpm = s.sound === "ev" ? 0 : 250 + Math.sin(performance.now() * 0.046) * 52;
      this.visRoll += Math.sin(performance.now() * 0.058) * 0.0028;
      if (this.cranking <= 0) {
        this.engineOn = true;
        this.startFlare = s.sound === "ev" ? 0.12 : 0.62;
        this.rpm = s.sound === "ev" ? 0 : Math.min(s.redline * 0.36, s.idle * 1.95);
        if (s.popping) this.popT = 0;
      }
    }
    const driven = this.wheels.filter((w) => (s.drive === "AWD" ? true : s.drive === "FWD" ? w.front : !w.front));
    const wAvg = driven.reduce((a, w) => a + w.omega, 0) / driven.length; const ratio = this.ratio;
    const rpmWheel = Math.abs(wAvg * ratio) * 60 / (2 * Math.PI);
    const idle = s.idle;
    if (!this.engineOn) {
      this.throttle = 0;
      if (spd < 0.85 && inp.brake < 0.05) { this.brake = Math.max(this.brake, 0.45); brakeIn = this.brake; }
      if (this.cranking <= 0) {
        this.rpm = lerp(this.rpm, 0, 1 - Math.exp(-8 * dt));
        if (this.rpm < 15) this.rpm = 0;
      }
      this.boost = lerp(this.boost, 0, 1 - Math.exp(-6 * dt));
      this.popT = 0; this.popping = false; this.nitroActive = false; this.revLimiter = false;
      this.highThrT = 0; this.popBurst = 0;
    } else {
      let rpmE = s.sound === "ev" ? rpmWheel : Math.max(idle + this.throttle * 850, rpmWheel);
      if (this.startFlare > 0) {
        this.startFlare = Math.max(0, this.startFlare - dt);
        rpmE = Math.max(rpmE, idle + idle * 0.92 * Math.pow(this.startFlare / 0.62, 1.35));
      }
      if (this.gear === 0) rpmE = lerp(this.rpm, idle + this.throttle * (s.redline - idle) * 0.9, 1 - Math.exp(-8 * dt));
      this.rpm = lerp(this.rpm, rpmE, 1 - Math.exp(-(rpmE > this.rpm ? 22 : 9) * dt));
      if (s.turbo) { const tgt = clamp(this.throttle * smoothstep(0.25, 0.65, this.rpm / s.peakRpm), 0, 1); this.boost = lerp(this.boost, tgt, 1 - Math.exp(-(tgt > this.boost ? 2.4 : 5) * dt)); }
      if (s.sound !== "ev") {
        if (drive > 0.65 && spd > 16 && this.rpm > s.redline * 0.54) this.highThrT = 0.90;
        else this.highThrT = Math.max(0, this.highThrT - dt * 1.4);
        if ((this.prevThr > 0.58 && drive < 0.14 && this.highThrT > 0.15 && spd > 16 && this.rpm > s.redline * 0.48) || (this.shiftCut > 0.03 && spd > 18 && this.rpm > s.peakRpm * 0.78)) {
          this.popBurst = Math.max(this.popBurst, (s.popping ? 0.46 : 0.30) + Math.random() * 0.18);
        }
        this.popBurst = Math.max(0, this.popBurst - dt);
        this.popT = Math.max(0, this.popT - dt);
        if (this.popBurst > 0 && spd > 12 && this.rpm > s.redline * 0.42) {
          if (this.popT <= 0) {
            this.popping = !this.popping;
            this.popT = this.popping ? (0.032 + Math.random() * 0.035) : (0.065 + Math.random() * 0.11);
          }
        } else {
          this.popping = false;
        }
        this.prevThr = drive;
      } else {
        this.popping = false;
        this.popT = 0;
      }
    }
    const prevNitro = this.nitroActive;
    const wantNitro = !!inp.nitro && this.nitro > 0.01 && this.engineOn && this.gear > 0 && this.fuel > 0;
    this.nitroActive = wantNitro;
    if (wantNitro && !prevNitro) this.nitroSurge = 1.0;
    this.nitroSurge = wantNitro ? Math.max(0, this.nitroSurge - dt * 1.15) : Math.max(0, this.nitroSurge - dt * 3.5);
    if (wantNitro) this.nitro = Math.max(0, this.nitro - dt * s.nitro.drain);
    else this.nitro = Math.min(1, this.nitro + dt * (this.speed > 5 ? s.nitro.regen : s.nitro.regen * 0.54));
    const clutchRpm = (this.gear === 1 || this.gear === -1) && s.sound !== "ev" ? Math.max(this.rpm, s.peakRpm * 0.68 * Math.min(1, this.throttle * 1.6)) : this.rpm;
    this.revLimiter = this.engineOn && this.rpm > s.redline * 0.988 && this.throttle > 0.45;
    const revCut = this.revLimiter ? (Math.sin(performance.now() * 0.14) > 0 ? 0.15 : 0.85) : 1;
    const shiftMod = this.shiftCut > 0 ? lerp(0.22, 1.0, clamp(1 - this.shiftCut / 0.08, 0, 1)) : 1;
    const nitroMul = wantNitro ? (s.nitro.power * 1.28 + this.nitroSurge * ((s.nitro.power - 1) * 0.45)) : 1;
    let Te = !this.engineOn ? 0 : this.torqueAt(clutchRpm) * shiftMod * revCut * this.throttle * tcsCut * (this.gear === 0 ? 0 : 1) * nitroMul;
    if (this.fuel <= 0) Te = 0;
    // Multiplicador 4x4 reduzida automática em subidas fortes em baixa velocidade
    const crawlMul = (s.drive === "AWD" && (climbing || this.offroad > 0.4) && spd < 9) ? (vc === "offroad" ? 1.55 : 1.28) : (climbing && spd < 7 ? 1.14 : 1.0);
    const wheelTqTotal = Te * Math.abs(ratio) * 0.92 * Math.sign(ratio) * crawlMul;
    // Distribuição ativa de torque entre as rodas (EDL 4x4 + Torque Vectoring em curva)
    const totalTractFz = Math.max(100, driven.reduce((a, w) => a + (w.contact ? w.fz * MU[w.surf] : 50), 0));
    const torqueShares = [0, 0, 0, 0];
    const tvAmt = (Math.abs(this.steerAngle) > 0.03 && spd > 6) ? clamp(this.steerAngle * 0.45, -0.22, 0.22) : 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      if (!driven.includes(w)) continue;
      const tractionShare = (w.contact ? w.fz * MU[w.surf] : 50) / totalTractFz;
      const baseShare = 1 / driven.length;
      const lockMix = s.drive === "AWD" ? (this.offroad > 0.2 || climbing ? 0.85 : 0.45) : 0.35;
      const tvSide = w.left ? -tvAmt : tvAmt; // mais força na roda de fora da curva
      torqueShares[i] = lerp(baseShare, tractionShare, lockMix) * (1 + tvSide);
    }
    // ESC seletivo + Torque Vectoring / Brake-Steer ativo no asfalto (aponta o bico na curva sem deixar passar reto nem destracionar à toa)
    let escM = 0; this.escActive = false;
    if (as.esc && spd > 7 && !inp.handbrake) {
      const yaw = this.ang.y;
      const desired = -(vFwd / s.wheelbase) * Math.tan(this.steerAngle);
      const muSafe = MU[this.surface] * s.grip * (1 - 0.14 * env.wet);
      const lim = (G * muSafe * 1.24 + s.down * 0.14 * spd) / Math.max(spd, 5);
      const des = clamp(desired, -lim, lim);
      const err = yaw - des;
      const slipRad = THREE.MathUtils.degToRad(this.slipDeg);
      const intentional = Math.abs(this.slipDeg) > 16.5;
      const slipBand = intentional ? 0.28 : 0.065;
      const slipExcess = Math.sign(slipRad) * Math.max(0, Math.abs(slipRad) - slipBand);
      if (Math.abs(err) > 0.035 || Math.abs(slipExcess) > 0.008) {
        const gain = 0.78 + as.assist * 0.82;
        escM = (-err * 5.8 + slipExcess * 4.2) * this.I.y * gain;
        this.escActive = Math.abs(err) > 0.09 || Math.abs(slipExcess) > 0.02;
        // Frenagem seletiva por roda: aponta na entrada da curva (subesterço) ou segura a traseira (sobresterço)
        if (Math.abs(slipExcess) > 0.02) {
          const outerFront = slipRad > 0 ? 1 : 0;
          this.escWheelBrake[outerFront] = clamp(Math.abs(slipExcess) * 2.6 * gain, 0, 0.62);
        } else if (Math.abs(err) > 0.075 && Math.abs(this.steerAngle) > 0.04) {
          const innerRear = this.steerAngle < 0 ? 2 : 3;
          this.escWheelBrake[innerRear] = clamp(Math.abs(err) * 1.15 * gain, 0, 0.45);
        }
      }
      // Controle suave apenas em entrada extrema acima do envelope físico (sem frear sozinho em curvas fluidas de alta velocidade)
      if (this.offroad < 0.25 && spd > 36 && Math.abs(inp.steer) > 0.85 && inp.brake < 0.1) {
        const cornerNeed = (spd * spd * Math.tan(Math.abs(this.steerAngle) * 1.18)) / s.wheelbase;
        const maxGripAcc = (muSafe * G + 0.5 * 1.225 * s.down * 1.45 * s.area * spd * spd / this.mass) * 1.08;
        if (cornerNeed > maxGripAcc) {
          const over = clamp((cornerNeed - maxGripAcc) / Math.max(8, maxGripAcc), 0, 1);
          const autoBrk = over * (0.04 + 0.07 * as.assist);
          brakeIn = Math.max(brakeIn, autoBrk);
          for (let wi = 0; wi < 4; wi++) this.escWheelBrake[wi] = Math.max(this.escWheelBrake[wi], autoBrk);
        }
      }
    }
    const totalFz = Math.max(100, this.wheels.reduce((a, w) => a + Math.max(80, w.fz), 0));
    // --- sub-passos (zero alocações de vetores/matrizes no loop de 240Hz para eliminar engasgos de GC)
    let sumFyF = 0;
    const R = _m4A;
    const F = _vE, T = _vF;
    for (let sub = 0; sub < n; sub++) {
      this.updateAxes();
      F.set(0, 0, 0); T.set(0, 0, 0);
      R.makeRotationFromQuaternion(this.quat);
      let maxPen = 0;
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        const wRad = w.r || s.wheelR;
        const r = _vA.copy(w.mount).applyQuaternion(this.quat);
        const mountW = _vB.copy(r).add(this.pos);
        const up = this.upv;
        const cxz = _vC.copy(mountW).addScaledVector(up, -w.L);
        const hg = world.heightAt(cxz.x, cxz.z) + this.wheelBump[i]; w.hg = hg;
        // Em rampas inclinadas (n.y < 1), o centro vertical da roda de raio wRad tangente ao plano fica em hg + wRad / n.y
        const groundCenterY = hg + wRad / Math.max(0.45, w.n.y);
        let Lc = (mountW.y - groundCenterY) / Math.max(0.45, up.y);
        const LcRaw = Lc;
        let comp = 0, extra = 0; w.contact = false;
        if (Lc < this.Lmax) {
          w.contact = true;
          if (Lc < this.Lmin) {
            extra = Math.min(0.18, this.Lmin - Lc);
            if (LcRaw < this.Lmin - 0.004) {
              maxPen = Math.max(maxPen, (this.Lmin - 0.004 - LcRaw) * Math.max(0.45, up.y));
            }
            Lc = this.Lmin;
          }
          comp = this.Lmax - Lc;
        } else Lc = this.Lmax;
        w.L = Lc; w.center.copy(mountW).addScaledVector(up, -Lc);
        const comp01 = clamp((this.restL - Lc) / Math.max(0.03, this.maxBump), -0.6, 1);
        w.camber = (w.left ? 1 : -1) * (vc === "gt" || vc === "hyper" ? -0.025 : -0.014) * Math.max(0, comp01);
        if (!w.contact) { w.fz = 0; w.fx = 0; w.fy = 0; w.omega *= 1 - 0.1 * h; w.sliding = 0; w.skid = 0; this.applyWheelBrakeSpin(w, i, brakeIn, inp, as, h, 0, 0, null, 0, totalFz); continue; }
        anyContact++;
        if (sub === 0) { const e = 0.6; const hx = world.heightAt(w.center.x + e, w.center.z) - world.heightAt(w.center.x - e, w.center.z), hz = world.heightAt(w.center.x, w.center.z + e) - world.heightAt(w.center.x, w.center.z - e); const gx = clamp(-hx / (2 * e), -0.9, 0.9), gz = clamp(-hz / (2 * e), -0.9, 0.9); w.n.set(gx, 1, gz).normalize(); }
        const n = w.n; w.cp.copy(w.center).addScaledVector(n, -wRad);
        const vm = _vD.crossVectors(this.ang, r).add(this.vel);
        const compVel = -(vm.dot(up));
        // Amortecedor progressivo assimétrico + batente hidráulico antes do fim do curso
        const strokeProg = Math.max(0, comp01);
        const bumpStop = strokeProg > 0.72 ? this.k[i] * Math.pow((strokeProg - 0.72) / 0.28, 2) * 0.22 : 0;
        const dampRate = compVel > 0 ? this.cS[i] * (0.78 + 0.55 * strokeProg) : this.cS[i] * 1.45;
        let Fs = this.k[i] * comp + dampRate * compVel + bumpStop + this.k[i] * 2.6 * extra;
        // Barra estabilizadora equilibrada para manter mordida dianteira sem sobrecarregar o pneu externo
        const other = this.wheels[i ^ 1]; if (other.contact !== false) { const dc = comp - Math.max(0, this.Lmax - other.L); Fs += this.k[i] * (w.front ? (vc === "offroad" ? 0.36 : 0.56) : (vc === "offroad" ? 0.34 : 0.58)) * dc; }
        const df = 0.5 * 1.2 * this.vel.lengthSq() * s.down * 1.95 * (w.front ? 0.24 : 0.26);
        Fs = clamp(Fs, 0, this.mass * G * 2.4); w.fz = Fs;
        F.addScaledVector(up, Fs); F.y -= df;
        T.add(_vC.crossVectors(r, up).multiplyScalar(Fs));
        // pneu
        const steer = w.front ? this.steerAngle : 0;
        let st = steer; if (w.front && Math.abs(steer) > 1e-4) { const Lw = s.wheelbase, Tw = s.track; const inner = (w.left ? steer < 0 : steer > 0); const ta = Math.tan(Math.abs(steer)); st = Math.sign(steer) * Math.atan((Lw * ta) / (Lw + (inner ? -1 : 1) * (Tw / 2) * ta)); }
        w.steer = st;
        const fdir = _vB.copy(this.fwd).applyAxisAngle(this.upv, -st); fdir.addScaledVector(n, -fdir.dot(n)).normalize();
        const rdir = _vC.crossVectors(fdir, n).normalize();
        const cr = _vD.copy(w.cp).sub(this.pos);
        const vc2 = _vA.crossVectors(this.ang, cr).add(this.vel);
        const vlong = vc2.dot(fdir), vlat = vc2.dot(rdir);
        const den = Math.max(Math.abs(vlong), 1.4);
        const wr = w.omega * s.wheelR; w.slipR = clamp((wr - vlong) / den, -1.5, 1.5); const tanA = vlat / Math.max(Math.abs(vlong), 1.1); w.slipA = Math.atan(tanA);
        // Downforce aerodinâmico progressivo em alta velocidade + aderência firme no asfalto
        const aeroDown = 0.5 * 1.225 * s.down * 1.45 * s.area * spd * spd * (w.front ? 0.24 : 0.26);
        Fs = Math.max(0, Fs + aeroDown); w.fz = Fs;
        let mu = MU[w.surf] * s.grip;
        const tt = this.tireType;
        if (w.surf === SURF.asphalt) {
          const dryMul = tt === "slick" ? 1.10 : tt === "sport" ? 1.04 : tt === "offroad" ? 0.94 : 1.0;
          const wetPen = tt === "slick" ? 0.30 : tt === "offroad" ? 0.12 : 0.16;
          mu *= dryMul * (1 - wetPen * env.wet);
          mu *= 1 - w.pm * (0.14 + 0.2 * smoothstep(25, 70, spd));
        } else {
          mu *= tt === "offroad" ? 1.22 : tt === "slick" ? 0.80 : tt === "street" ? 1.03 : 1.0;
        }
        const tf = 1 - 0.10 * Math.pow((w.temp - 88) / 58, 2); mu *= clamp(tf, 0.85, 1.04); mu *= 1 - 0.12 * w.wear;
        mu *= clamp(1 - 0.000018 * (Fs - this.mass * G * 0.25), 0.90, 1.12);
        const peakF = mu * Fs * (w.front ? 1.18 : (vc === "gt" || vc === "hyper" ? 1.18 : 1.15));
        const latPeak = w.front ? 0.168 : (vc === "offroad" ? 0.22 : 0.192);
        const sx = w.slipR / 0.13, sy = tanA / latPeak; const sT = Math.hypot(sx, sy);
        const plat = inp.handbrake ? 0.76 : 0.97;
        const D = sT < 1 ? Math.sin((sT * Math.PI) / 2) : plat + (1 - plat) * Math.exp(-(sT - 1) * 0.85);
        let Fx = 0, Fy = 0;
        if (sT > 1e-4) {
          const sLat = Math.max(Math.hypot(sx * (inp.handbrake ? 1 : 0.52), sy), 1e-4);
          Fx = peakF * D * (sx / sT);
          Fy = -peakF * D * (sy / sLat);
        }
        const mEff = this.mass * 0.25;
        const fyMax = (mEff * Math.abs(vlat)) / h * 0.92; Fy = clamp(Fy, -Math.max(fyMax, 1), Math.max(fyMax, 1));
        const Iw = this.wheelI * (driven.includes(w) ? 2.4 : 1);
        const Td = wheelTqTotal * torqueShares[i] * (inp.handbrake && !w.front ? 0.15 : 1);
        const wFree = w.omega + (Td / Iw) * h;
        const wTarget = vlong / s.wheelR; const FxZero = ((wFree - wTarget) * Iw) / (s.wheelR * h);
        if (Math.abs(Fx) > Math.abs(FxZero) && Math.sign(Fx) === Math.sign(FxZero)) Fx = FxZero;
        // resistência ao rolamento reduzida durante escalada 4x4 e acrescida se a roda estiver torta pelo dano
        const crrEff = CRR[w.surf] * (climbing && Math.abs(vlong) < 8 ? 0.55 : 1) + Math.abs(this.wheelBent[i]) * 0.095;
        const roll = -crrEff * Fs * Math.sign(vlong) * clamp(Math.abs(vlong) / 1.2, 0, 1); Fx += roll;
        w.omega = wFree - (Fx - roll) * s.wheelR * h / Iw;
        this.applyWheelBrakeSpin(w, i, brakeIn, inp, as, h, Fx, vlong, fdir, wTarget, totalFz);
        const Ft = _vA.copy(fdir).multiplyScalar(Fx).addScaledVector(rdir, Fy);
        cr.y = Math.max(-s.cgH * 0.48, cr.y);
        F.add(Ft); T.add(_vB.crossVectors(cr, Ft));
        w.fx = Fx; w.fy = Fy;
        if (w.front) sumFyF += Fy;
        const slipSpeed = Math.hypot(wr - vlong, vlat);
        // Só gera derrapagem/fumaça/canto de pneu quando há perda real de aderência (freio de mão, burnout, travamento ou escorregamento intenso)
        const slideOnset = w.surf === SURF.asphalt && !inp.handbrake ? 1.42 : 1.08;
        const slideAmt = clamp((sT - slideOnset) * 0.78, 0, 1) * smoothstep(2.8, 7.5, slipSpeed); w.sliding = lerp(w.sliding, slideAmt, 0.28);
        w.temp += (Math.abs(Fx * (wr - vlong)) + Math.abs(Fy * vlat)) * 0.0000028 * h * 60 * 5 - (w.temp - (env.temp + 8)) * (0.012 + spd * 0.0004) * h; w.temp = clamp(w.temp, env.temp, 160);
        w.wear = clamp(w.wear + slipSpeed * Math.abs(Fx + Fy) * 2.5e-12 * h * 60, 0, 1);
        const wetRoadK = env.wet > 0.16 ? (w.pm > 0.25 ? 1.0 : Math.pow(clamp(env.wet, 0, 1), 0.85) * 0.88) : 0;
        w.sprayK = lerp(w.sprayK, w.contact && wetRoadK > 0 ? wetRoadK * clamp((spd - 3.5) / 16, 0, 1) : 0, 0.24);
      }
      const vlen = this.vel.length(); if (vlen > 0.01) { const drag = 0.5 * 1.2 * s.cd * s.body.W * s.body.H * 0.8 * vlen; F.addScaledVector(this.vel, -drag); }
      if (wantNitro) {
        // Empuxo direto adicional de N2O no chassi para aceleração e velocidade final claramente maiores
        F.addScaledVector(this.fwd, this.mass * (5.4 + this.nitroSurge * 3.8));
      }
      F.y -= this.mass * G;
      const pitchRate = this.ang.dot(this.right), rollRate = this.ang.dot(this.fwd);
      T.addScaledVector(this.fwd, -rollRate * 2350);
      T.addScaledVector(this.right, -pitchRate * 2050);
      if (this.upv.y < 0.88 && anyContact > 0) {
        const tilt = _vA.crossVectors(this.upv, _vB.set(0, 1, 0));
        const rec = this.upv.y < 0.55 ? 3.2 : 1.75;
        T.addScaledVector(tilt, this.mass * G * rec);
      }
      T.y += escM - this.ang.y * (520 + (as.esc && !inp.handbrake ? 460 : 0));
      this.vel.addScaledVector(F, h / this.mass);
      const Iinv = _m3I.set(1 / this.I.x, 0, 0, 0, 1 / this.I.y, 0, 0, 0, 1 / this.I.z);
      const Rm = _m3R.setFromMatrix4(R); const RmT = _m3RT.copy(Rm).transpose();
      const tb = _vA.copy(T).applyMatrix3(RmT).applyMatrix3(Iinv).applyMatrix3(Rm);
      this.ang.addScaledVector(tb, h);
      if (this.ang.lengthSq() > 900) this.ang.setLength(30); if (this.vel.lengthSq() > 19600) this.vel.setLength(140);
      this.pos.addScaledVector(this.vel, h);
      if (maxPen > 0) {
        const pushY = Math.min(maxPen, 0.25);
        this.pos.y += pushY;
        if (this.vel.y < 0) this.vel.y *= 0.25;
        for (let i = 0; i < 4; i++) this.wheels[i].center.y += pushY;
      }
      const dq = _qA.set(this.ang.x * h * 0.5, this.ang.y * h * 0.5, this.ang.z * h * 0.5, 0).multiply(this.quat);
      this.quat.set(this.quat.x + dq.x, this.quat.y + dq.y, this.quat.z + dq.z, this.quat.w + dq.w).normalize();
    }
    this.updateAxes();
    this.airborne = anyContact === 0; this.inContactCount = anyContact;
    if (anyContact < 2) {
      this.airTime += dt;
      if (this.vel.y < -0.5) this.airDropVel = Math.max(this.airDropVel, -this.vel.y);
    } else {
      if (this.airTime > 0.20 && this.airDropVel > 4.2) {
        const lp = clamp((this.airDropVel - 3.8) / 13.5, 0.16, 1.0);
        this.landingPower = Math.max(this.landingPower, lp);
        this.collisionPower = Math.max(this.collisionPower, lp);
      }
      this.airTime = 0; this.airDropVel = 0;
    }
    this.landingPower = Math.max(0, this.landingPower - dt * 2.5);
    // Acúmulo natural de areia/terra ao rodar fora do asfalto (mantendo transição sutil nas bordas sem exagerar)
    let dustyW = 0;
    for (let wi = 0; wi < 4; wi++) {
      const ws = this.wheels[wi].surf;
      if (ws === SURF.sand || ws === SURF.dirt || ws === SURF.gravel || ws === SURF.mud) dustyW += ws === SURF.sand || ws === SURF.dirt ? 1.0 : 0.7;
    }
    const dustyFrac = dustyW * 0.25;
    if (dustyFrac > 0.05 && spd > 1.2) {
      const slideAdd = clamp(Math.abs(this.slipDeg) / 28, 0, 1) * 0.55;
      const gainRate = dustyFrac * clamp(spd / 16, 0.18, 1.2) * (0.048 + 0.045 * slideAdd);
      this.dirt = clamp(this.dirt + gainRate * dt, 0, 0.78);
    } else if (this.offroad < 0.1 && (env.wet > 0.25 || env.pud > 0.15) && spd > 6) {
      this.dirt = Math.max(0, this.dirt - dt * (0.04 + 0.08 * env.wet));
    }
    const vf = this.vel.dot(this.fwd), vr = this.vel.dot(this.right);
    this.speed = vf; this.speedKmh = Math.abs(vf) * 3.6; this.yawRate = this.ang.y;
    this.slipDeg = Math.abs(vf) > 3 ? THREE.MathUtils.radToDeg(Math.atan2(vr, Math.abs(vf))) : 0;
    const acc = this.vel.clone().sub(preVel).divideScalar(dt); this.lateralG = lerp(this.lateralG, acc.dot(this.right) / G, 0.22); this.longG = lerp(this.longG, acc.dot(this.fwd) / G, 0.22);
    this.shiftImpulse = lerp(this.shiftImpulse, 0, 1 - Math.exp(-13 * dt));
    const vertG = clamp(acc.y / G, -1.2, 1.2);
    this.visHeave = lerp(this.visHeave, clamp(-vertG * 0.012, -0.022, 0.022), 1 - Math.exp(-11 * dt));
    this.visRoll = lerp(this.visRoll, clamp(this.lateralG * 0.038, -0.060, 0.060), 1 - Math.exp(-10.5 * dt));
    this.visPitch = lerp(this.visPitch, clamp(this.longG * 0.024 + this.shiftImpulse * 0.018, -0.042, 0.042), 1 - Math.exp(-11 * dt));
    this.drifting = Math.abs(this.slipDeg) > 15 && this.speedKmh > 32;
    this.selfAlign = lerp(this.selfAlign, clamp(-sumFyF / (this.mass * G * 0.8), -1, 1), 0.2);
    this.collisionPower = Math.max(0, this.collisionPower - dt * 3);
    this.fuel = clamp(this.fuel - dt * (0.0004 + this.throttle * this.rpm / s.redline * 0.0006) * (this.gear === 0 ? 0.3 : 1), 0, 1);
    const heat = 0.02 + this.rpm / s.redline * this.throttle * 0.9 - (spd * 0.012); this.engTemp = clamp(this.engTemp + (heat * 8 - (this.engTemp - 88) * 0.05) * dt * 1.0, 60, 118);
    const MAX_VIS_STEP = 0.46; // giro rápido e progressivo para o olho humano com blur em alta velocidade
    this.wheels.forEach((w) => {
      const step = w.omega * dt;
      w.rot += step;
      w.visRot += Math.sign(step) * MAX_VIS_STEP * Math.tanh(Math.abs(step) / MAX_VIS_STEP);
    });
    this.wheels.forEach((w) => { w.skid = w.contact ? w.sliding : 0; });
    void absAny;
  }

  private applyWheelBrakeSpin(w: WheelState, i: number, brakeIn: number, inp: Inputs, as: Assists, h: number, _Fx: number, vlong: number, _fd: THREE.Vector3 | null, wTarget = 0, totalFz = this.mass * G) {
    const s = this.spec; const Iw = this.wheelI + 0.45;
    const escB = this.escWheelBrake[i] || 0;
    const totB = Math.max(brakeIn, escB);
    if (totB <= 0.001 && !inp.handbrake) return;
    // EBD dinâmico + torque realista de frenagem com resposta imediata
    const fzShare = w.contact ? clamp(w.fz / Math.max(100, totalFz), 0.14, 0.48) : 0.25;
    const surfGain = w.surf === SURF.asphalt ? 1.68 : w.surf === SURF.mud || w.surf === SURF.snow ? 1.15 : 1.38;
    let Tb = totB * fzShare * this.mass * s.wheelR * G * surfGain;
    // ABS inteligente mantendo escorregamento ótimo (~ -0.11 a -0.15) sem matar a desaceleração
    if (as.abs && w.contact && Math.abs(vlong) > 2.0 && brakeIn > 0.1) {
      if (w.slipR < -0.17) {
        const pulse = 0.55 + 0.30 * Math.sin(this.absT * 1.6 + i);
        Tb *= clamp(pulse, 0.42, 0.85);
        this.absActive = true;
      } else if (w.slipR < -0.12) {
        Tb *= 0.82;
      }
    }
    if (inp.handbrake && !w.front) {
      Tb = Math.max(Tb, this.mass * s.wheelR * G * 2.4);
    }
    if (Tb <= 0) return;
    // evita escorregamento residual em baixíssima velocidade ao parar
    if (Math.abs(vlong) < 1.2 && brakeIn > 0.25 && !inp.handbrake) {
      w.omega = lerp(w.omega, 0, Math.min(1, h * 35));
      return;
    }
    const d = (Tb / Iw) * h; const sg = Math.sign(w.omega - (w.contact ? wTarget * 0 : 0));
    if (Math.abs(w.omega) <= d) w.omega = 0; else w.omega -= sg * d;
  }

  private updateGears(dt: number, inp: Inputs, as: Assists) {
    const s = this.spec; if (s.sound === "ev") return;
    this.shiftT -= dt; this.shiftCut = Math.max(0, this.shiftCut - dt);
    const n = s.gears.length;
    const blipDown = (newGear: number) => {
      if (newGear < 1) return;
      const newRatio = s.gears[newGear - 1] * s.final;
      const matchRpm = clamp((Math.abs(this.speed) / Math.max(0.2, s.wheelR)) * newRatio * 60 / (2 * Math.PI), s.idle, s.redline * 0.96);
      this.rpm = Math.max(this.rpm, matchRpm * 0.95);
    };
    if (!as.auto) {
      if (inp.shiftUp && this.shiftT <= 0 && this.gear < n && this.gear >= 0) { this.popT = 0; this.gear++; this.shiftT = 0.14; this.shiftCut = 0.055; this.shiftImpulse = 0.85 * this.throttle; }
      if (inp.shiftDown && this.shiftT <= 0 && this.gear > -1) { this.popT = 0; this.gear--; this.shiftT = 0.14; this.shiftCut = 0.04; this.shiftImpulse = -0.45; if (this.gear === 0) this.gear = this.speed < 1 ? -1 : 1; else blipDown(this.gear); }
      return;
    }
    if (this.gear <= 0) { if (this.gear === 0) this.gear = 1; return; }
    if (this.shiftT > 0) return;
    const up = s.redline * (0.89 + 0.08 * this.throttle), down = s.redline * (0.47 + 0.17 * this.throttle);
    if (this.rpm > up && this.gear < n && !this.wheels.some((w) => w.slipR > 0.9 && w.omega * s.wheelR > Math.abs(this.speed) + 8)) { this.popT = 0; this.gear++; this.shiftT = 0.13; this.shiftCut = 0.048; this.shiftImpulse = 0.80 * this.throttle; }
    else if (this.rpm < down && this.gear > 1) { this.popT = 0; this.gear--; this.shiftT = 0.13; this.shiftCut = 0.035; this.shiftImpulse = -0.40; blipDown(this.gear); }
  }

  // impulso de colisão inelástico realista (absorve impacto na carroceria/suspensão sem nunca arremessar/quicar o carro para longe)
  bump(point: THREE.Vector3, normal: THREE.Vector3, e = 0.02, invMassOther = 0, velOther?: THREE.Vector3) {
    const horiz = Math.abs(normal.y) < 0.35;
    const r = point.clone().sub(this.pos);
    if (horiz) r.y = 0;
    const vp = this.vel.clone().add(new V().crossVectors(this.ang, r)); if (velOther) vp.sub(velOther);
    const vn = vp.dot(normal); if (vn >= 0) return 0;
    const Rm = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(this.quat)); const RmT = Rm.clone().transpose();
    const rn = new V().crossVectors(r, normal);
    const tmp = rn.clone().applyMatrix3(RmT); tmp.set(tmp.x / this.I.x, tmp.y / this.I.y, tmp.z / this.I.z); tmp.applyMatrix3(Rm);
    const denom = 1 / this.mass + invMassOther + new V().crossVectors(tmp, r).dot(normal);
    const eClean = invMassOther === 0 ? 0.0 : clamp(e, 0.0, 0.05);
    const j = (-(1 + eClean) * vn) / denom; const imp = normal.clone().multiplyScalar(j);
    if (horiz) imp.y = Math.min(imp.y, 0);
    this.vel.addScaledVector(imp, 1 / this.mass);
    const vnPost = this.vel.dot(normal);
    if (invMassOther === 0) {
      // Obstáculo fixo (pedra, árvore, parede, mureta): impacto seco parando no obstáculo sem quicar ou arremessar para longe
      if (vnPost < 0) this.vel.addScaledVector(normal, -vnPost);
      else if (vnPost > 0.02) this.vel.addScaledVector(normal, -(vnPost - 0.02));
      const vt = this.vel.clone().addScaledVector(normal, -this.vel.dot(normal));
      const headOn = clamp(-vn / Math.max(4, Math.hypot(vn, vt.length())), 0.28, 1.0);
      const loss = clamp((-vn / 16) * (0.42 + 0.58 * headOn), 0.20, 0.78);
      this.vel.addScaledVector(vt, -loss);
      if (-vn > 16) this.vel.multiplyScalar(clamp(1 - (-vn - 16) / 68, 0.45, 0.92));
    } else if (vnPost > 1.6) {
      this.vel.addScaledVector(normal, -(vnPost - 1.6));
    }
    if (horiz) this.vel.y = Math.min(this.vel.y, 0.04);
    const dL = new V().crossVectors(r, imp).applyMatrix3(RmT); dL.set(dL.x / this.I.x, dL.y / this.I.y, dL.z / this.I.z); dL.applyMatrix3(Rm);
    if (horiz) { dL.x = 0; dL.z = 0; }
    this.ang.add(dL.clampLength(0, horiz ? 0.72 : 1.15));
    if (horiz) this.ang.y = clamp(this.ang.y, -1.55, 1.55);
    // Distribui absorção de choque na suspensão do lado atingido
    const sideDot = r.dot(this.right), fwdDot = r.dot(this.fwd);
    const impactScale = clamp(-vn / 26, 0, 0.08);
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      if ((w.left ? sideDot < 0 : sideDot >= 0) || (w.front ? fwdDot >= 0 : fwdDot < 0)) {
        w.L = Math.max(this.Lmin, w.L - impactScale);
      }
    }
    this.collisionPower = Math.max(this.collisionPower, clamp(-vn / 18, 0, 1));
    return -vn;
  }

  // sincroniza modelo 3D (compensação exata de rolagem/mergulho e garantia rígida para os pneus jamais atravessarem o chão)
  sync(model: CarModel) {
    const s = this.spec; const off = _vA.set(0, -(s.cgH + this.ride) + this.visHeave, -this.zcom).applyQuaternion(this.quat);
    model.root.position.copy(this.pos).add(off);
    const leanQ = _qA.setFromEuler(new THREE.Euler(this.visPitch, 0, this.visRoll, "YXZ"));
    model.root.quaternion.copy(this.quat).multiply(leanQ);
    const rootUpY = Math.max(0.45, _vC.set(0, 1, 0).applyQuaternion(model.root.quaternion).y);
    let sumWheelBottom = 0, wheelCnt = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i]; const wn = model.wheels[i]; if (!wn) continue;
      // Compensa exatamente a rotação de inclinação (leanQ) e visHeave para manter o contato perfeito no solo
      _vB.copy(wn.pos).applyQuaternion(leanQ);
      const leanShiftY = (_vB.y - wn.pos.y) + this.visHeave;
      let dy = clamp((this.restL - w.L) - leanShiftY, -this.maxDrop * 1.15, this.maxBump * 1.45);
      // Verificação em coordenadas mundiais: garante que a sola do pneu jamais afunde no terreno/asfalto
      _vD.set(wn.pos.x, wn.pos.y + dy, wn.pos.z).applyQuaternion(model.root.quaternion).add(model.root.position);
      const minCenterY = w.hg + wn.r / Math.max(0.45, w.n.y) - 0.002;
      if (_vD.y < minCenterY) {
        dy += (minCenterY - _vD.y) / rootUpY;
      }
      wn.steer.position.set(wn.pos.x, wn.pos.y + dy, wn.pos.z);
      const wb = this.wheelBent[i] || 0;
      const wob = Math.abs(wb) > 0.02 ? Math.sin(w.visRot) * Math.abs(wb) * 0.09 : 0;
      wn.steer.rotation.y = -w.steer + wb * 0.16 + wob * 0.72;
      wn.steer.rotation.z = w.camber + Math.abs(wb) * (w.left ? -0.28 : 0.28) + wob - this.visRoll * 0.7;
      wn.spin.rotation.x = -w.visRot;
      if (wn.blurDisc) {
        const blurAmt = smoothstep(24, 68, Math.abs(w.omega)) * 0.72;
        wn.blurDisc.visible = blurAmt > 0.015;
        if (wn.blurDisc.visible) {
          (wn.blurDisc.material as THREE.MeshBasicMaterial).opacity = blurAmt;
          wn.blurDisc.rotation.x = -w.visRot;
        }
      }
      sumWheelBottom += wn.pos.y + dy + leanShiftY - wn.r;
      wheelCnt++;
    }
    if (model.contactShadow) {
      const groundY = (wheelCnt ? sumWheelBottom / wheelCnt : 0) - this.visHeave + 0.004;
      model.contactShadow.position.set(0, groundY, 0);
      _qLeanInv.copy(leanQ).invert().multiply(_qFlatX);
      model.contactShadow.quaternion.copy(_qLeanInv);
      const uOp = (model.contactShadow.material as any)?.uniforms?.uOpacity;
      if (uOp) {
        let onGround = false, minAir = 1e9;
        for (let i = 0; i < 4; i++) {
          if (this.wheels[i].contact) { onGround = true; break; }
          minAir = Math.min(minAir, Math.max(0, (this.pos.y - this.spec.cgH) - this.wheels[i].hg));
        }
        uOp.value = onGround ? 0.92 : clamp(0.92 * (1 - minAir / 1.6), 0.14, 0.92);
      }
    }
  }

  respawn(world: World, idx: number) {
    const r = world.road; const i = ((Math.floor(idx) % r.n) + r.n) % r.n;
    const x = r.x[i], z = r.z[i], y = r.y[i]; const heading = Math.atan2(-r.tx[i], -r.tz[i]);
    this.place(x, y, z, heading); this.flipped = 0;
  }
}

// ----------------------------------------------------------------- IA
export interface AIState { lane: number; offset: number; skill: number; aggr: number; mistakeT: number; nextMistake: number; stuckT: number; name: string; target: number }
export function makeAI(skill: number, lane: number, name: string): AIState { return { lane, offset: lane, skill, aggr: 0.3 + Math.random() * 0.6, mistakeT: 0, nextMistake: 6 + Math.random() * 18, stuckT: 0, name, target: 0 }; }

export function aiDrive(v: Vehicle, ai: AIState, world: World, others: Vehicle[], dt: number, wet: number, pud: number, go: boolean, playerIdx: number): Inputs {
  const r = world.road, N = r.n; const s = v.spec;
  const q = world.query(v.pos.x, v.pos.z); if (q.i < 0) return { ...noInput(), throttle: 0.3 };
  const spd = Math.abs(v.speed);
  const idx = q.idx; const hw = r.hw;
  // erros ocasionais
  ai.nextMistake -= dt; if (ai.nextMistake <= 0) { ai.mistakeT = 0.8 + Math.random() * 1.2; ai.nextMistake = 10 + Math.random() * 25 / Math.max(0.3, ai.skill); }
  ai.mistakeT = Math.max(0, ai.mistakeT - dt);
  // ultrapassagem / defesa
  let wantOff = ai.lane * (hw * 0.45); let slowTo = 1e9;
  for (const o of others) {
    if (o === v) continue; const oq = world.query(o.pos.x, o.pos.z); if (oq.i < 0) continue;
    let ds = (oq.idx - idx) * r.ds; if (ds > r.len / 2) ds -= r.len; if (ds < -r.len / 2) ds += r.len;
    const dl = oq.lat - q.lat;
    if (ds > 0 && ds < 32 && Math.abs(dl) < 2.6) { const side = dl > 0 ? -1 : 1; wantOff = clamp(q.lat + side * 3.0, -hw * 0.75, hw * 0.75); if (ds < 10) slowTo = Math.min(slowTo, Math.max(0, o.speed - 2 + ds * 0.4)); }
    else if (ds < 0 && ds > -16 && o.isPlayer && ai.aggr > 0.55 && Math.abs(dl) < 6) wantOff = clamp(oq.lat * 0.8, -hw * 0.7, hw * 0.7);
  }
  ai.offset = lerp(ai.offset, wantOff, 1 - Math.exp(-1.6 * dt));
  const Ld = 8 + spd * 0.5; const ti = idx + Ld / r.ds; const i0 = Math.floor(ti) % N, i1 = (i0 + 1) % N, f = ti - Math.floor(ti);
  const tx = lerp(r.x[i0], r.x[i1], f), tz = lerp(r.z[i0], r.z[i1], f); const nx = -lerp(r.tz[i0], r.tz[i1], f), nz = lerp(r.tx[i0], r.tx[i1], f);
  const px = tx + nx * ai.offset, pz = tz + nz * ai.offset;
  const dx = px - v.pos.x, dz = pz - v.pos.z; const xr = dx * v.right.x + dz * v.right.z, zf = dx * v.fwd.x + dz * v.fwd.z;
  const alpha = Math.atan2(xr, Math.max(0.5, zf)); const delta = Math.atan((2 * s.wheelbase * Math.sin(alpha)) / Ld);
  const maxSteer = lerp(0.58, 0.07, smoothstep(4, 75, spd));
  const ki = Math.floor(idx + (spd * 0.35) / r.ds) % N; const ff = Math.atan(s.wheelbase * r.curv[ki]) * 1.15;
  let steer = clamp((delta + ff * 0.6) / maxSteer, -1, 1);
  if (ai.mistakeT > 0) steer += Math.sin(performance.now() / 160) * 0.12;
  // velocidade alvo por curvatura
  const gripEst = (1 - 0.3 * wet - 0.25 * pud) * s.grip; const aLat = 4.4 * gripEst * ai.skill * (ai.mistakeT > 0 ? 1.12 : 1) + s.down * 0.7;
  const aBrk = 4.6 * gripEst * ai.skill;
  let vT = s.topSpeed / 3.6 * (0.9 + 0.1 * ai.skill);
  for (let k = 0; k < 28; k++) { const d = k * 8 + 4; const ii = Math.floor(idx + d / r.ds) % N; const kap = Math.abs(r.curv[ii]) * 1.12 + 1e-4; const vc = Math.sqrt(aLat / kap); const va = Math.sqrt(vc * vc + 2 * aBrk * d); vT = Math.min(vT, va); }
  vT = Math.min(vT, slowTo);
  // fora de pista: reduzir
  if (Math.abs(q.lat) > hw + 1) vT = Math.min(vT, 18);
  const err = vT - v.speed; let throttle = clamp(err * 0.4, 0, 1), brake = clamp(-err * 0.45, 0, 1); if (err > -1.0) brake = 0; if (err < 1.5 && err > -1.0) throttle = clamp(0.35 + err * 0.2, 0, 1);
  brake *= 1 - 0.55 * Math.min(1, Math.abs(steer) * 2.5); if (!go) { throttle = 0; brake = 1; }
  // preso?
  if (go && spd < 1.2) ai.stuckT += dt; else ai.stuckT = 0;
  if (Math.abs(q.lat) > hw + 6) (ai as any).offT = ((ai as any).offT || 0) + dt; else (ai as any).offT = 0;
  if (ai.stuckT > 4 || (ai as any).offT > 2.2) { v.respawn(world, idx + 2); ai.stuckT = 0; (ai as any).offT = 0; }
  void playerIdx;
  return { throttle, brake, steer, handbrake: false, shiftUp: false, shiftDown: false };
}
