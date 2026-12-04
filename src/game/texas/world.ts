// Mundo procedural gigante: terreno, biomas, cidades, lagos, rios e rede rodoviária.
import { fbm, erodedFbm, ridged, noise, clamp, lerp, smoothstep, octFor, mulberry } from './noise';

export const HX = 12000, HZ = 7000;
export const WORLD_W = HX * 2, WORLD_H = HZ * 2;

export type RoadType = 'interstate' | 'highway' | 'rural' | 'dirt';
export const ROAD_HW: Record<RoadType, number> = { interstate: 13, highway: 6.4, rural: 4.8, dirt: 3.6 };
export const ROAD_CLASS: Record<RoadType, number> = { interstate: 0, highway: 1, rural: 2, dirt: 3 };

export interface Fields { land: number; desert: number; forest: number; swamp: number; dune: number; mount: number; cliff: number }

const MASSIFS = [
  { u: -0.52, v: -0.38, ru: 0.34, rv: 0.40, h: 1.0 },
  { u: -0.72, v: 0.50, ru: 0.20, rv: 0.26, h: 0.85 },
  { u: 0.55, v: -0.58, ru: 0.44, rv: 0.22, h: 1.0 },
  { u: 0.05, v: -0.80, ru: 0.32, rv: 0.12, h: 0.6 },
  { u: 0.88, v: -0.30, ru: 0.12, rv: 0.30, h: 0.55 },
];
const ISLANDS = [
  [0.22, 0.80, 0.10, 0.07], [-0.72, 0.93, 0.07, 0.05], [0.95, -0.72, 0.05, 0.06], [-0.93, 0.62, 0.05, 0.04], [0.52, 0.97, 0.06, 0.03],
];

export function fieldsAt(x: number, z: number, o: Fields) {
  const u = x / HX, v = z / HZ;
  const wu = u + 0.05 * fbm(u * 2.3 + 3.1, v * 2.3, 3, 1);
  const wv = v + 0.07 * fbm(u * 2.3, v * 2.3 + 7.7, 3, 2);
  const p = 3.2;
  const sd = Math.pow(Math.pow(Math.abs(wu), p) + Math.pow(Math.abs(wv), p), 1 / p);
  let land = 0.93 - sd + 0.06 * fbm(u * 7 + 1.7, v * 7 + 2.9, 4, 3);
  const bd = Math.hypot((u - 0.28) / 0.30, (v - 0.90) / 0.44);
  land -= 0.8 * (1 - smoothstep(0.35, 1.0, bd));
  for (let i = 0; i < ISLANDS.length; i++) {
    const I = ISLANDS[i];
    const d2 = ((u - I[0]) / I[2]) ** 2 + ((v - I[1]) / I[3]) ** 2;
    if (d2 < 9) land = Math.max(land, 0.16 * Math.exp(-d2) - 0.02 + 0.05 * fbm(u * 9 + i, v * 9, 3, 11));
  }
  const dn = fbm(u * 3.1 + 5, v * 3.1 + 1, 3, 4);
  let desert = smoothstep(0.12, -0.38, u + 0.14 * dn);
  desert = Math.max(desert, 0.85 * smoothstep(0.55, 0.75, v + 0.1 * dn) * smoothstep(0.5, -0.1, u));
  const fd = Math.hypot((u - 0.5) / 0.62, (v + 0.28) / 0.78) + 0.18 * fbm(u * 3.7 + 2, v * 3.7 + 8, 3, 5);
  let forest = 1 - smoothstep(0.55, 1.0, fd);
  forest = Math.max(forest, 0.8 * smoothstep(0.3, 0.65, u) * smoothstep(0.55, 0.05, v));
  forest *= 1 - desert;
  const sw = Math.hypot((u - 0.8) / 0.22, (v - 0.4) / 0.26) + 0.15 * fbm(u * 6 + 3, v * 6, 3, 12);
  const swamp = (1 - smoothstep(0.35, 1.0, sw)) * (1 - desert);
  let dune = 1 - smoothstep(0.45, 1.0, Math.hypot((u + 0.78) / 0.2, (v - 0.12) / 0.3) + 0.25 * fbm(u * 5, v * 5 + 3, 3, 6));
  dune = Math.max(dune, 1 - smoothstep(0.45, 1.0, Math.hypot((u + 0.32) / 0.18, (v - 0.58) / 0.14) + 0.25 * fbm(u * 5 + 4, v * 5, 3, 7)));
  dune *= smoothstep(0.2, 0.6, desert);
  let m = 0;
  for (let i = 0; i < MASSIFS.length; i++) {
    const M = MASSIFS[i];
    const d = Math.hypot((u - M.u) / M.ru, (v - M.v) / M.rv);
    m = Math.max(m, Math.exp(-d * d * 1.5) * M.h);
  }
  m = clamp(m * (0.85 + 0.8 * fbm(u * 6.5 + 9, v * 6.5 + 4, 3, 8)));
  o.land = land; o.desert = desert; o.forest = forest; o.swamp = swamp; o.dune = dune; o.mount = m;
  o.cliff = smoothstep(0.1, 0.35, fbm(u * 4 + 9, v * 4 + 2, 3, 9));
}

const F0: Fields = { land: 0, desert: 0, forest: 0, swamp: 0, dune: 0, mount: 0, cliff: 0 };

export function baseHeight(x: number, z: number, res = 1): number {
  fieldsAt(x, z, F0);
  const { land, desert, forest, swamp, dune, mount, cliff } = F0;
  if (land < 0) {
    const l = -land;
    const n = fbm(x / 500, z / 500, 2, 30) * 4 * smoothstep(0, 0.05, l);
    return -(10 * smoothstep(0, 0.03, l) + 130 * smoothstep(0.02, 0.4, l)) + n;
  }
  const inland = smoothstep(0, 0.85, land);
  const roll = fbm(x / 1100 + 13, z / 1100 + 5, octFor(1100, res, 5), 20);
  const hillAmp = 7 + 40 * forest + 10 * (1 - desert) * inland + 6 * desert;
  let plain = 6 + 40 * inland + roll * hillAmp + fbm(x / 140, z / 140, octFor(140, res, 3), 21) * 2.2;
  if (dune > 0.01) {
    const ang = 0.55 + 0.6 * fbm(x / 2600 + 1, z / 2600 + 2, 2, 24);
    const p = (x * Math.cos(ang) + z * Math.sin(ang) + 140 * fbm(x / 500, z / 500, 2, 25)) / 120;
    const fr = p - Math.floor(p);
    const prof = fr < 0.72 ? smoothstep(0, 0.72, fr) : 1 - smoothstep(0.72, 1, fr);
    const amp = (5 + 11 * (0.5 + 0.5 * fbm(x / 350, z / 350, 2, 26))) * dune;
    plain += res < 30 ? prof * amp : 0.5 * amp;
  }
  let hm = 0;
  if (mount > 0.012) {
    const e = erodedFbm(x / 3200 + 11, z / 3200 + 5, octFor(3200, res, 9), 41);
    const r = ridged(x / 2400 + 3, z / 2400 + 8, octFor(2400, res, 7), 42);
    const shape = clamp(0.5 * e + 0.62 * r, 0, 1.25);
    hm = Math.pow(mount, 1.1) * (120 + 1150 * shape);
    const dm = desert * smoothstep(60, 260, hm);
    if (dm > 0.02 && res < 90) {
      const s = 36, t = hm / s, f = Math.floor(t), fr = t - f;
      const tt = f + 0.3 * fr + 0.7 * smoothstep(0.72, 1.0, fr);
      hm = lerp(hm, tt * s, 0.7 * dm);
    }
    const cn = Math.abs(fbm(x / 2300 + 3, z / 2300 + 9, 3, 43));
    const canyon = 1 - smoothstep(0, 0.05, cn);
    hm -= canyon * Math.min(hm * 0.75, 240) * smoothstep(100, 260, hm);
  }
  let h = plain + hm;
  if (swamp > 0.01) {
    const hs = 0.7 + 1.2 * fbm(x / 90, z / 90, octFor(90, res, 3), 22) + 0.6 * fbm(x / 600, z / 600, 2, 23);
    h = lerp(h, hs, swamp * smoothstep(0.02, 0.1, land));
  }
  h += cliff * 38 * smoothstep(0.008, 0.03, land) * (1 - 0.5 * smoothstep(0.1, 0.4, land));
  const beach = 3.0 * smoothstep(0, 0.05, land);
  const shore = lerp(smoothstep(0, 0.07, land), smoothstep(0, 0.015, land), cliff);
  return lerp(beach, h, shore);
}

// ---------- Estruturas ----------
export type CityKind = 'metro' | 'city' | 'town' | 'coastal' | 'hamlet' | 'farm' | 'station';
export interface CityDef {
  id: number; name: string; kind: CityKind; x: number; z: number; ang: number; h: number;
  bx: number; bz: number; bw: number; bd: number; sw: number;
  ringKind: 'rect' | 'circle' | 'none'; rx: number; rz: number; cr: number; ringType: RoadType; ringHW: number;
  shape: 'rect' | 'circle'; px: number; pz: number; pr: number; fall: number;
  seed: number;
}
export interface RoadDef {
  id: number; type: RoadType; hw: number; n: number;
  x: Float32Array; z: Float32Array; y: Float32Array; s: Float32Array; wet: Float32Array; bridge: Uint8Array;
  loop: boolean; length: number;
}
export interface RiverDef { id: number; n: number; x: Float32Array; z: Float32Array; hs: Float32Array; w: Float32Array; length: number }
export interface LakeDef { x: number; z: number; R: number; H: number; depth: number; seed: number }
export interface PlayerHomeDef {
  x: number; z: number; y: number; yaw: number;
  roadX: number; roadZ: number; roadY: number; roadHeading: number; roadId: number; roadIdx: number;
  spawnX: number; spawnY: number; spawnZ: number; spawnYaw: number;
  garageInX: number; garageInZ: number;
}
export interface MenuSpotDef {
  x: number; y: number; z: number; yaw: number;
  roadId: number; roadIdx: number;
}
export interface GasStationDef {
  id: number; name: string; x: number; z: number; y: number; yaw: number;
  roadX: number; roadZ: number; roadY: number; radius: number;
}

export interface Sample {
  h: number; roadD: number; roadType: number; roadW: number; riverN: number; riverH: number; cityW: number; lakeQ: number; swamp: number;
}
export const newSample = (): Sample => ({ h: 0, roadD: 1e9, roadType: -1, roadW: 0, riverN: 99, riverH: 0, cityW: 0, lakeQ: 99, swamp: 0 });

const CELL = 128;
const key = (cx: number, cz: number) => (cx + 256) * 1024 + (cz + 256);

class Heap {
  k: number[] = []; v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const k = this.k, v = this.v;
    let i = k.length; k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop(): number {
    const k = this.k, v = this.v;
    const top = v[0];
    const lk = k.pop()!, lv = v.pop()!;
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

const GC = 150;
const GNX = Math.ceil(WORLD_W / GC), GNZ = Math.ceil(WORLD_H / GC);

export class World {
  cities: CityDef[] = [];
  roads: RoadDef[] = [];
  rivers: RiverDef[] = [];
  lakes: LakeDef[] = [];
  gasStations: GasStationDef[] = [];
  playerHome!: PlayerHomeDef;
  menuSpot!: MenuSpotDef;
  private roadGrid = new Map<number, number[]>();
  private segRoad: number[] = [];
  private segIdx: number[] = [];
  private riverGrid = new Map<number, number[]>();
  private rSegRiver: number[] = [];
  private rSegIdx: number[] = [];
  private hC = new Float32Array(GNX * GNZ);
  private blocked = new Uint8Array(GNX * GNZ);
  private coastD = new Float32Array(GNX * GNZ);
  private tmpF: Fields = { land: 0, desert: 0, forest: 0, swamp: 0, dune: 0, mount: 0, cliff: 0 };
  ready = false;

  fields(x: number, z: number, o: Fields = this.tmpF) { fieldsAt(x, z, o); return o; }

  // ----- Coordenadas de ringue/plateau -----
  localOf(c: CityDef, x: number, z: number) {
    const dx = x - c.x, dz = z - c.z, ca = Math.cos(c.ang), sa = Math.sin(c.ang);
    return { lx: dx * ca + dz * sa, lz: -dx * sa + dz * ca };
  }
  toWorld(c: CityDef, lx: number, lz: number) {
    const ca = Math.cos(c.ang), sa = Math.sin(c.ang);
    return { x: c.x + lx * ca - lz * sa, z: c.z + lx * sa + lz * ca };
  }
  ringSigned(c: CityDef, lx: number, lz: number): number {
    if (c.ringKind === 'circle') return Math.hypot(lx, lz) - c.rx;
    const r = c.cr;
    const qx = Math.abs(lx) - (c.rx - r), qz = Math.abs(lz) - (c.rz - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
  }
  plateauW(c: CityDef, x: number, z: number): number {
    const { lx, lz } = this.localOf(c, x, z);
    let q: number;
    if (c.shape === 'circle') q = Math.hypot(lx, lz) - c.pr;
    else {
      const qx = Math.abs(lx) - c.px, qz = Math.abs(lz) - c.pz;
      q = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
    }
    return 1 - smoothstep(0, c.fall, q);
  }

  // ----- Camadas de terreno -----
  private layers(x: number, z: number, res: number, withRiver: boolean, o?: Sample): number {
    let h = baseHeight(x, z, res);
    // lagos
    for (let i = 0; i < this.lakes.length; i++) {
      const L = this.lakes[i];
      const dx = x - L.x, dz = z - L.z, r2 = dx * dx + dz * dz;
      if (r2 > (L.R * 3.4) ** 2) continue;
      const a = Math.atan2(dz, dx), ca = Math.cos(a), sa = Math.sin(a);
      const rr = L.R * (1 + 0.28 * noise(ca * 1.7 + L.seed, sa * 1.7, 51) + 0.12 * noise(ca * 4.1, sa * 4.1 + L.seed, 52));
      const q = Math.sqrt(r2) / rr;
      if (o && q < o.lakeQ) o.lakeQ = q;
      if (q < 2.6) {
        const w = 1 - smoothstep(1.3, 2.6, q);
        const target = q < 1 ? L.H - L.depth * (1 - q * q) : Math.min(L.H + (q - 1) * 7, h);
        h = lerp(h, target, w);
      }
    }
    if (withRiver && this.rivers.length) h = this.riverCarve(x, z, h, o);
    for (let i = 0; i < this.cities.length; i++) {
      const c = this.cities[i];
      const dx = x - c.x, dz = z - c.z;
      const rad = c.shape === 'circle' ? c.pr + c.fall : Math.hypot(c.px, c.pz) + c.fall;
      if (dx * dx + dz * dz > rad * rad) continue;
      const w = this.plateauW(c, x, z);
      if (w > 0) { h = lerp(h, c.h, w); if (o && w > o.cityW) o.cityW = w; }
    }
    if (this.playerHome) {
      const ph = this.playerHome;
      const d = Math.hypot(x - ph.spawnX, z - ph.spawnZ);
      if (d < 46) {
        const w = 1 - smoothstep(12, 42, d);
        h = lerp(h, ph.y, w * 0.85);
      }
    }
    return h;
  }

  private riverCarve(x: number, z: number, h: number, o?: Sample): number {
    const list = this.riverGrid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return h;
    let bestN = 99, bestHs = 0, bestW = 0;
    for (let k = 0; k < list.length; k++) {
      const R = this.rivers[this.rSegRiver[list[k]]], i = this.rSegIdx[list[k]];
      const ax = R.x[i], az = R.z[i], dx = R.x[i + 1] - ax, dz = R.z[i + 1] - az;
      const l2 = dx * dx + dz * dz + 1e-6;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / l2);
      const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
      const W = lerp(R.w[i], R.w[i + 1], t);
      const n = d / W;
      if (n < bestN) { bestN = n; bestHs = lerp(R.hs[i], R.hs[i + 1], t); bestW = W; }
    }
    if (bestN > 6) return h;
    const D = 1.8 + bestW * 0.12, E = D * 1.3;
    const bed = bestHs - D;
    const prof = bed + (D + E) * smoothstep(0, 1, bestN / 2.2);
    const wr = 1 - smoothstep(3, 6, bestN);
    const target = Math.min(h, prof);
    if (o && bestN < o.riverN) { o.riverN = bestN; o.riverH = bestHs; }
    return h + (target - h) * wr;
  }

  private citySurfaceHeight(x: number, z: number, baseH: number): { onCity: boolean; h: number } {
    for (let i = 0; i < this.cities.length; i++) {
      const c = this.cities[i];
      if (c.bx <= 0 || c.bz <= 0) continue;
      const Wc = c.bx * c.bw + (c.bx + 1) * c.sw;
      const Dc = c.bz * c.bd + (c.bz + 1) * c.sw;
      const maxR = Math.hypot(Wc, Dc) * 0.5 + 8;
      const dx = x - c.x, dz = z - c.z;
      if (dx * dx + dz * dz > maxR * maxR) continue;
      const { lx, lz } = this.localOf(c, x, z);
      if (Math.abs(lx) > Wc * 0.5 + 2 || Math.abs(lz) > Dc * 0.5 + 2) continue;
      // Verifica se está na malha de ruas (altura c.h + 0.04) ou sobre a calçada/lote do quarteirão (c.h + 0.18)
      const ux = lx + Wc * 0.5, uz = lz + Dc * 0.5;
      const periodX = c.bw + c.sw, periodZ = c.bd + c.sw;
      const modX = ux - Math.floor(ux / periodX) * periodX;
      const modZ = uz - Math.floor(uz / periodZ) * periodZ;
      const inBlockX = ux >= c.sw && ux <= Wc - c.sw && modX >= c.sw;
      const inBlockZ = uz >= c.sw && uz <= Dc - c.sw && modZ >= c.sw;
      if (inBlockX && inBlockZ) {
        return { onCity: true, h: c.h + 0.015 };
      }
      return { onCity: true, h: c.h + 0.045 };
    }
    for (let i = 0; i < this.gasStations.length; i++) {
      const gs = this.gasStations[i];
      const dx = x - gs.x, dz = z - gs.z;
      if (dx * dx + dz * dz > 1200) continue;
      const ca = Math.cos(gs.yaw), sa = Math.sin(gs.yaw);
      const lx = dx * ca + dz * sa, lz = -dx * sa + dz * ca;
      if (Math.abs(lx) <= 20.0 && lz >= -11.0 && lz <= 15.0) {
        return { onCity: true, h: gs.y + 0.02 };
      }
    }
    return { onCity: false, h: baseH };
  }

  private flattenGasTerrain(x: number, z: number, h: number): number {
    for (let i = 0; i < this.gasStations.length; i++) {
      const gs = this.gasStations[i];
      const dx = x - gs.x, dz = z - gs.z;
      if (dx * dx + dz * dz > 1600) continue;
      const ca = Math.cos(gs.yaw), sa = Math.sin(gs.yaw);
      const lx = dx * ca + dz * sa, lz = -dx * sa + dz * ca;
      const qx = Math.max(0, Math.abs(lx) - 18.5);
      const qz = lz < -9.5 ? (-9.5 - lz) : lz > 13.5 ? (lz - 13.5) : 0;
      const edgeD = Math.hypot(qx, qz);
      if (edgeD >= 8.0) continue;
      const w = 1 - smoothstep(0, 8.0, edgeD);
      const dip = edgeD < 1.0 ? 0.14 : 0.0;
      h = lerp(h, gs.y - dip, w);
    }
    return h;
  }

  private roadQuery(x: number, z: number, hb: number, _res: number, o: Sample, forTerrain: boolean): number {
    const list = this.roadGrid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) {
      if (!forTerrain) {
        const cs = this.citySurfaceHeight(x, z, hb);
        if (cs.onCity) return cs.h;
        return hb;
      }
      return this.flattenGasTerrain(x, z, hb);
    }

    if (!forTerrain) {
      // Física das rodas: acompanha exatamente o segmento mais próximo (menor distância normalizada ao eixo), evitando travar em lombadas à frente ou cruzamentos mais altos!
      let bestNorm = 1e9;
      let bestOnRoadH = hb;
      let onRoad = false;
      let bestNearEdge = 1e9;
      let bestNearH = hb;
      let bestType = -1;
      for (let k = 0; k < list.length; k++) {
        const R = this.roads[this.segRoad[list[k]]], i = this.segIdx[list[k]];
        const ax = R.x[i], az = R.z[i], bi = i + 1;
        const dx = R.x[bi] - ax, dz = R.z[bi] - az;
        const l2 = dx * dx + dz * dz + 1e-6;
        const t = clamp(((x - ax) * dx + (z - az) * dz) / l2);
        const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
        const edge = d - R.hw;
        const lift = 0.055;
        const hr = lerp(R.y[i], R.y[bi], t) + lift;
        const isBr = !!(R.bridge[i] || R.bridge[bi]);
        if (edge < bestNearEdge) { bestNearEdge = edge; bestType = ROAD_CLASS[R.type]; }
        if (edge <= (isBr ? 0.55 : 0.35)) {
          const normD = d / (R.hw + 0.5) + (R.type === 'dirt' ? 0.08 : 0);
          if (!onRoad || normD < bestNorm) {
            bestNorm = normD;
            bestOnRoadH = hr;
            onRoad = true;
          }
        } else if (!isBr && edge < 45) {
          const blend = 3.5 + Math.min(48, Math.abs(hr - hb) * 1.15);
          const u = clamp((edge - 0.35) / blend);
          const w = 1 - smoothstep(0, 1, u);
          if (w > o.roadW) {
            o.roadW = w;
            bestNearH = lerp(hb, hr - lift, w);
          }
        }
      }
      o.roadD = bestNearEdge;
      o.roadType = bestType;
      if (onRoad) {
        o.roadW = 1;
        return bestOnRoadH;
      }
      const cs = this.citySurfaceHeight(x, z, o.roadW > 0 ? bestNearH : hb);
      if (cs.onCity) return cs.h;
      return o.roadW > 0 ? bestNearH : hb;
    }

    // Malha visual do terreno (forTerrain = true):
    // - Ignora pontes (isBr) para não puxar paredes de terra para cima da ponte sobre rios!
    // - Rebaixa suavemente -0.15m sob pistas asfaltadas para que triângulos do terreno nunca atravessem o asfalto.
    // - Fora da borda (edge >= 0.35), segue exatamente o mesmo perfil físico (!forTerrain) para evitar carro afundando no acostamento!
    let bestNorm = 1e9, bestOnRoadH = hb, onRoad = false, bestNearEdge = 1e9, bestNearH = hb, bestType = -1;
    let maxNearW = 0;
    for (let k = 0; k < list.length; k++) {
      const R = this.roads[this.segRoad[list[k]]], i = this.segIdx[list[k]];
      const ax = R.x[i], az = R.z[i], bi = i + 1;
      const dx = R.x[bi] - ax, dz = R.z[bi] - az;
      const l2 = dx * dx + dz * dz + 1e-6;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / l2);
      const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
      const edge = d - R.hw;
      const isBr = !!(R.bridge[i] || R.bridge[bi]);
      if (edge < bestNearEdge) { bestNearEdge = edge; bestType = ROAD_CLASS[R.type]; }
      if (isBr) continue;
      if (edge > 45) continue;
      const ry = lerp(R.y[i], R.y[bi], t);
      const dip = R.type === 'dirt' ? 0.02 : 0.15 * (1 - smoothstep(-0.35, 0.45, edge));
      const hr = ry - dip;
      if (edge <= 0.35) {
        const normD = d / (R.hw + 0.5) + (R.type === 'dirt' ? 0.08 : 0);
        if (!onRoad || normD < bestNorm) {
          bestNorm = normD; bestOnRoadH = hr; onRoad = true; maxNearW = 1;
        }
      } else {
        const blend = 3.5 + Math.min(48, Math.abs(hr - hb) * 1.15);
        const u = clamp((edge - 0.35) / blend);
        const w = 1 - smoothstep(0, 1, u);
        if (w > maxNearW) {
          maxNearW = w;
          bestNearH = lerp(hb, hr, w);
        }
      }
    }
    o.roadD = bestNearEdge; o.roadType = bestType; o.roadW = maxNearW;
    if (onRoad) return bestOnRoadH;
    return this.flattenGasTerrain(x, z, maxNearW > 0 ? bestNearH : hb);
  }

  /** Altura física exata do solo/pista/ponte/calçada para o veículo e câmera. */
  heightAt(x: number, z: number, res = 1): number {
    const o = this._tmp;
    o.roadD = 1e9; o.roadType = -1; o.roadW = 0; o.riverN = 99; o.cityW = 0; o.lakeQ = 99;
    const hb = this.layers(x, z, res, true, o);
    return this.roadQuery(x, z, hb, res, o, res >= 2);
  }
  private _tmp = newSample();

  /** Verifica se (x, z) está livre de qualquer outra estrada além de excludeRoadId dentro da margem (m). */
  isClearOfOtherRoads(x: number, z: number, excludeRoadId: number, margin = 1.2): boolean {
    const list = this.roadGrid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return true;
    for (let k = 0; k < list.length; k++) {
      const R = this.roads[this.segRoad[list[k]]];
      if (R.id === excludeRoadId) continue;
      const i = this.segIdx[list[k]];
      const ax = R.x[i], az = R.z[i], dx = R.x[i + 1] - ax, dz = R.z[i + 1] - az;
      const l2 = dx * dx + dz * dz + 1e-6;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / l2);
      const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
      if (d - R.hw < margin) return false;
    }
    return true;
  }

  /** Amostragem da malha de terreno / vegetação (sem puxar terreno para cima de pontes). */
  sample(x: number, z: number, res: number, o: Sample): number {
    o.roadD = 1e9; o.roadType = -1; o.roadW = 0; o.riverN = 99; o.cityW = 0; o.lakeQ = 99;
    const hb = this.layers(x, z, res, true, o);
    o.h = this.roadQuery(x, z, hb, res, o, true);
    return o.h;
  }

  // ----- Geração -----
  async init(progress: (p: number, msg: string) => void) {
    if (this.ready) { progress(1, 'Pronto'); return; }
    progress(0.02, 'Definindo regiões e cidades');
    await tick();
    this.placeCities();
    progress(0.12, 'Gerando grade de navegação');
    await tick();
    this.buildCoarse();
    this.placeLakes();
    progress(0.2, 'Traçando rios');
    await tick();
    this.buildRivers();
    progress(0.3, 'Construindo rodovias interestaduais');
    await tick();
    this.buildRoads();
    progress(0.42, 'Preparando acesso às rodovias no deserto');
    await tick();
    this.placePlayerHome();
    this.placeGasStations();
    this.placeMenuShowcase();
    this.ready = true;
  }

  private placeMenuShowcase() {
    // Encontra o trecho de rodovia mais cinematográfico voltado para o pôr do sol (horizonte oeste, montanhas/pinheiros e vista aberta)
    const sunX = -0.936, sunZ = 0.351;
    let best: MenuSpotDef | null = null;
    let bestScore = -1e18;
    for (const r of this.roads) {
      if (r.type !== 'highway' && r.type !== 'interstate') continue;
      if (r.loop || r.n < 28) continue;
      for (let i = 7; i < r.n - 7; i++) {
        if (r.bridge[i] || r.bridge[i - 2] || r.bridge[i + 2] || r.bridge[i + 4] || r.bridge[i - 4]) continue;
        const x = r.x[i], z = r.z[i], y = r.y[i];
        if (this.cityAt(x, z, 360)) continue;
        const f = this.fields(x, z);
        if (f.land < 0.08 || f.swamp > 0.25) continue;
        const dx1 = r.x[i] - r.x[i - 3], dz1 = r.z[i] - r.z[i - 3];
        const dx2 = r.x[i + 3] - r.x[i], dz2 = r.z[i + 3] - r.z[i];
        const l1 = Math.hypot(dx1, dz1) || 1, l2 = Math.hypot(dx2, dz2) || 1;
        const straight = (dx1 * dx2 + dz1 * dz2) / (l1 * l2);
        if (straight < 0.93) continue;
        const slope = Math.abs(r.y[i + 2] - r.y[i - 2]) / 48;
        if (slope > 0.036) continue;
        const tLen = Math.hypot(r.x[i + 1] - r.x[i - 1], r.z[i + 1] - r.z[i - 1]) || 1;
        const btx = (r.x[i + 1] - r.x[i - 1]) / tLen;
        const btz = (r.z[i + 1] - r.z[i - 1]) / tLen;
        for (const dir of [1, -1]) {
          const tx = btx * dir, tz = btz * dir;
          const sunDot = tx * sunX + tz * sunZ;
          if (sunDot < 0.68) continue;
          const nx = -tz, nz = tx; // direita da via; esquerda é (-nx, -nz)
          const hLeft = baseHeight(x - nx * 210, z - nz * 210, 30);
          const hRight = baseHeight(x + nx * 110, z + nz * 110, 30);
          const hHorizon = baseHeight(x + sunX * 1500, z + sunZ * 1500, 60);
          const leftVista = clamp(y - hLeft, -8, 95);
          const rightWall = clamp(hRight - y, -5, 48);
          let waterBonus = hLeft < 2.2 ? 32 : 0;
          for (let li = 0; li < this.lakes.length; li++) {
            const L = this.lakes[li];
            const dl = Math.hypot(x - nx * 240 - L.x, z - nz * 240 - L.z) / Math.max(80, L.R);
            if (dl < 2.4) waterBonus = Math.max(waterBonus, (2.4 - dl) * 26);
          }
          const parkX = x + nx * (r.hw * 0.36);
          const parkZ = z + nz * (r.hw * 0.36);
          if (!this.isClearOfOtherRoads(parkX, parkZ, r.id, 3.0)) continue;
          const fRight = this.fields(x + nx * 70, z + nz * 70);
          const score =
            sunDot * 55 +
            leftVista * 0.72 +
            rightWall * 0.58 +
            waterBonus +
            (f.forest + fRight.forest) * 24 +
            (f.mount + fRight.mount) * 20 +
            clamp(hHorizon * 0.08, 0, 28) -
            Math.abs(1 - straight) * 45;
          if (score > bestScore) {
            bestScore = score;
            const roadYaw = Math.atan2(-tx, -tz);
            best = { x: parkX, y: y + 0.06, z: parkZ, yaw: roadYaw + 0.06, roadId: r.id, roadIdx: i };
          }
        }
      }
    }
    this.menuSpot = best || {
      x: this.playerHome.spawnX,
      y: this.playerHome.spawnY,
      z: this.playerHome.spawnZ,
      yaw: this.playerHome.spawnYaw,
      roadId: this.playerHome.roadId,
      roadIdx: this.playerHome.roadIdx,
    };
  }

  private placePlayerHome() {
    // Escolhe um trecho reto e cênico de rodovia asfaltada no Deserto do Texas (próximo às serras e cactos)
    const targetX = -0.28 * HX, targetZ = 0.02 * HZ;
    let bestR: RoadDef | null = null, bestI = 10, bestScore = 1e18;
    for (const r of this.roads) {
      if (r.type !== 'highway' && r.type !== 'interstate') continue;
      if (r.loop || r.n < 30) continue;
      for (let i = 10; i < r.n - 10; i++) {
        if (r.bridge[i] || r.bridge[i - 2] || r.bridge[i + 2]) continue;
        const x = r.x[i], z = r.z[i];
        if (this.cityAt(x, z, 550)) continue;
        const f = this.fields(x, z);
        if (f.land < 0.14 || f.swamp > 0.1 || f.mount > 0.22) continue;
        // Verifica retidão da estrada e terreno plano ao lado
        const dx1 = r.x[i] - r.x[i - 3], dz1 = r.z[i] - r.z[i - 3];
        const dx2 = r.x[i + 3] - r.x[i], dz2 = r.z[i + 3] - r.z[i];
        const l1 = Math.hypot(dx1, dz1) || 1, l2 = Math.hypot(dx2, dz2) || 1;
        const straight = (dx1 * dx2 + dz1 * dz2) / (l1 * l2);
        if (straight < 0.985) continue;
        const slope = Math.abs(r.y[i + 2] - r.y[i - 2]) / 48;
        if (slope > 0.03) continue;
        const dist = Math.hypot(x - targetX, z - targetZ) - f.desert * 1600;
        if (dist < bestScore) { bestScore = dist; bestR = r; bestI = i; }
      }
    }
    const r = bestR || this.roads[0];
    const i = bestR ? bestI : Math.min(10, r.n - 2);
    const tx0 = r.x[i + 1] - r.x[i - 1], tz0 = r.z[i + 1] - r.z[i - 1];
    const tl = Math.hypot(tx0, tz0) || 1;
    const tx = tx0 / tl, tz = tz0 / tl;
    // Normal lateral apontando para fora da estrada (onde fica a casa)
    const nx = -tz, nz = tx;
    const setback = r.hw + 26;
    const hx = r.x[i] + nx * setback;
    const hz = r.z[i] + nz * setback;
    const hy = r.y[i] + 0.05;
    // Frame local da casa: +z local aponta diretamente para a rodovia (-nx, -nz)
    const yaw = Math.atan2(nx, -nz);
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const wx = (lx: number, lz: number) => hx + lx * ca - lz * sa;
    const wz = (lx: number, lz: number) => hz + lx * sa + lz * ca;
    // Garagem aberta fica em lx = +8.2, lz = +0.6; carro estacionado na área pavimentada externa ("parte de fora da garagem") em lx = +8.2, lz = +10.2 olhando para a estrada
    const spawnX = wx(8.2, 10.2);
    const spawnZ = wz(8.2, 10.2);
    // No Vehicle do APEX ROAM, a frente do carro é -Z local (fwd = (-sin(yaw), 0, -cos(yaw))), então para apontar rumo à estrada (-nx, -nz): yaw = atan2(nx, nz)
    const spawnYaw = Math.atan2(nx, nz);
    this.playerHome = {
      x: hx, z: hz, y: hy, yaw,
      roadX: r.x[i], roadZ: r.z[i], roadY: r.y[i], roadHeading: Math.atan2(-tx, -tz), roadId: r.id, roadIdx: i,
      spawnX, spawnY: hy + 0.05, spawnZ, spawnYaw,
      garageInX: wx(8.2, 0.8), garageInZ: wz(8.2, 0.8),
    };
  }

  private placeGasStations() {
    this.gasStations = [];
    const ph = this.playerHome;
    const anchors: [string, number, number][] = [
      ['Posto Sonora · Route 90', -0.25, 0.04],
      ['Posto Cascavel · Deserto Oeste', -0.62, 0.48],
      ['Posto Dry Wells · Cânion', -0.78, -0.18],
      ['Posto Chisos · Mesa Brava', -0.48, 0.06],
      ['Posto Amber Plains · Rodovia Sul', -0.06, -0.12],
      ['Posto Pineywood · Leste', 0.48, -0.28],
      ['Posto Gulf Harbor · Costa', 0.56, 0.52],
    ];
    anchors.forEach(([name, u, v], id) => {
      const targetX = u * HX, targetZ = v * HZ;
      let best: { r: RoadDef; i: number; gx: number; gz: number; gy: number; yaw: number; score: number } | null = null;
      for (const r of this.roads) {
        if (r.type !== 'highway' && r.type !== 'interstate') continue;
        if (r.loop || r.n < 28) continue;
        for (let i = 8; i < r.n - 8; i += 2) {
          if (r.bridge[i] || r.bridge[i - 2] || r.bridge[i + 2]) continue;
          const rx = r.x[i], rz = r.z[i], ry = r.y[i];
          if (ph && Math.hypot(rx - ph.x, rz - ph.z) < 260) continue;
          if (this.cityAt(rx, rz, 240)) continue;
          const dx1 = r.x[i] - r.x[i - 3], dz1 = r.z[i] - r.z[i - 3];
          const dx2 = r.x[i + 3] - r.x[i], dz2 = r.z[i + 3] - r.z[i];
          const l1 = Math.hypot(dx1, dz1) || 1, l2 = Math.hypot(dx2, dz2) || 1;
          if ((dx1 * dx2 + dz1 * dz2) / (l1 * l2) < 0.985) continue;
          if (Math.abs(r.y[i + 2] - r.y[i - 2]) / 48 > 0.028) continue;
          const tx0 = r.x[i + 1] - r.x[i - 1], tz0 = r.z[i + 1] - r.z[i - 1];
          const tl = Math.hypot(tx0, tz0) || 1;
          const tdx = tx0 / tl, tdz = tz0 / tl;
          const nx = -tdz, nz = tdx;
          const setback = r.hw + 14.5;
          for (const side of [1, -1]) {
            const snx = nx * side, snz = nz * side;
            const gx = rx + snx * setback, gz = rz + snz * setback;
            if (!this.isClearOfOtherRoads(gx, gz, -1, 13.0)) continue;
            if (this.lakeBlocked(gx, gz)) continue;
            if (this.gasStations.some((gs) => Math.hypot(gs.x - gx, gs.z - gz) < 1200)) continue;
            const gh0 = baseHeight(gx, gz, 8);
            const ghB = baseHeight(gx + snx * 9, gz + snz * 9, 8);
            const ghL = baseHeight(gx - tdx * 14, gz - tdz * 14, 8);
            const ghR = baseHeight(gx + tdx * 14, gz + tdz * 14, 8);
            const hDiff = Math.max(Math.abs(gh0 - ry), Math.abs(ghB - ry), Math.abs(ghL - ry), Math.abs(ghR - ry));
            if (hDiff > 1.45) continue;
            const dist = Math.hypot(gx - targetX, gz - targetZ) + hDiff * 80;
            if (!best || dist < best.score) {
              best = { r, i, gx, gz, gy: ry + 0.025, yaw: Math.atan2(snx, -snz), score: dist };
            }
          }
        }
      }
      if (best) {
        this.gasStations.push({
          id, name,
          x: best.gx, z: best.gz, y: best.gy, yaw: best.yaw,
          roadX: best.r.x[best.i], roadZ: best.r.z[best.i], roadY: best.r.y[best.i],
          radius: 23,
        });
      }
    });
  }

  private siteOk(c: CityDef, big: boolean): boolean {
    const minH = 3.5, f = this.tmpF;
    const ex = c.shape === 'circle' ? c.pr : c.px, ez = c.shape === 'circle' ? c.pr : c.pz;
    let mn = 1e9, mx = -1e9, sum = 0, n = 0;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      const w = this.toWorld(c, (i / 2) * ex, (j / 2) * ez);
      const h = baseHeight(w.x, w.z, 40);
      mn = Math.min(mn, h); mx = Math.max(mx, h); sum += h; n++;
      fieldsAt(w.x, w.z, f);
      if (f.mount > 0.12 || f.swamp > 0.3) return false;
      if (Math.abs(w.x) > HX - 700 || Math.abs(w.z) > HZ - 700) return false;
    }
    c.h = Math.max(sum / n, 5);
    return mn > minH && mx - mn < (big ? 24 : 34);
  }

  private makeCity(id: number, name: string, kind: CityKind, u: number, v: number): CityDef {
    const rnd = mulberry(id * 7919 + 13);
    const spec: Record<string, number[]> = {
      metro: [16, 12, 98, 106, 22], city: [10, 8, 92, 98, 20], town: [6, 5, 82, 86, 16], coastal: [5, 4, 80, 86, 16],
    };
    const c: CityDef = {
      id, name, kind, x: u * HX, z: v * HZ, ang: (rnd() - 0.5) * 0.5, h: 10,
      bx: 0, bz: 0, bw: 0, bd: 0, sw: 0, ringKind: 'none', rx: 0, rz: 0, cr: 70, ringType: 'highway', ringHW: 6.4,
      shape: 'rect', px: 0, pz: 0, pr: 0, fall: 220, seed: id * 131 + 7,
    };
    if (spec[kind]) {
      const s = spec[kind];
      c.bx = s[0]; c.bz = s[1]; c.bw = s[2]; c.bd = s[3]; c.sw = s[4];
      const Wc = c.bx * c.bw + (c.bx + 1) * c.sw, Dc = c.bz * c.bd + (c.bz + 1) * c.sw;
      c.ringKind = 'rect'; c.rx = Wc / 2 + 50; c.rz = Dc / 2 + 50;
      c.ringType = kind === 'metro' ? 'interstate' : 'highway'; c.ringHW = ROAD_HW[c.ringType];
      c.px = c.rx + 40; c.pz = c.rz + 40;
    } else {
      c.shape = 'circle';
      c.ringKind = kind === 'station' ? 'none' : 'circle';
      c.rx = kind === 'farm' ? 22 : 26; c.ringType = 'rural'; c.ringHW = ROAD_HW.rural;
      c.pr = kind === 'station' ? 34 : kind === 'farm' ? 120 : 110; c.fall = kind === 'station' ? 40 : 160;
    }
    return c;
  }

  private placeCities() {
    const defs: [string, CityKind, number, number][] = [
      ['Gulf Harbor', 'metro', 0.6, 0.58], ['Amber Plains', 'city', -0.06, -0.1], ['Pineywood', 'town', 0.5, -0.3],
      ['Cedar Lake', 'town', 0.14, -0.68], ['Chisos Junction', 'town', -0.5, 0.05], ['Sandy Point', 'coastal', -0.26, 0.72],
      ['Palm Bay', 'coastal', 0.86, -0.02],
      ['Dry Wells', 'hamlet', -0.8, -0.2], ['Rattlesnake Gas', 'hamlet', -0.62, 0.48], ['Mesquite Flat', 'hamlet', -0.26, 0.28],
      ['Pine Mill', 'hamlet', 0.74, -0.58], ['Cactus Rest', 'hamlet', -0.86, 0.18], ['Dunn Farm', 'farm', 0.14, 0.3],
      ['Hale Farm', 'farm', 0.3, 0.08], ['Rio Vista Farm', 'farm', 0.0, 0.62],
    ];
    defs.forEach((d, i) => {
      const c = this.makeCity(i, d[0], d[1], d[2], d[3]);
      const big = d[1] === 'metro' || d[1] === 'city';
      const ox = c.x, oz = c.z;
      let ok = false;
      for (let r = 0; r <= 7000 && !ok; r += 200) {
        const steps = r === 0 ? 1 : 10 + Math.floor(r / 60);
        for (let k = 0; k < steps && !ok; k++) {
          const a = (k / steps) * Math.PI * 2 + r * 0.01;
          c.x = ox + Math.cos(a) * r; c.z = oz + Math.sin(a) * r * 0.8;
          if (this.siteOk(c, big)) ok = true;
        }
      }
      if (!ok) { c.x = ox; c.z = oz; c.h = Math.max(baseHeight(ox, oz, 40), 6); }
      this.cities.push(c);
    });
  }

  private placeLakes() {
    const defs = [[0.22, -0.5, 560], [-0.08, 0.42, 380], [0.5, -0.04, 300], [-0.32, -0.46, 240], [0.34, 0.3, 260]];
    defs.forEach((d, i) => {
      const bx = d[0] * HX, bz = d[1] * HZ;
      for (let r = 0; r < 4000; r += 250) {
        for (let k = 0; k < 8; k++) {
          const a = k * 0.785 + r * 0.01;
          const x = bx + Math.cos(a) * r, z = bz + Math.sin(a) * r;
          if (Math.abs(x) > HX - 1500 || Math.abs(z) > HZ - 1500) continue;
          let bad = false;
          for (const c of this.cities) if (Math.hypot(x - c.x, z - c.z) < 1800 + (c.kind === 'metro' ? 800 : 0)) bad = true;
          for (const L of this.lakes) if (Math.hypot(x - L.x, z - L.z) < 2500) bad = true;
          if (bad) continue;
          fieldsAt(x, z, this.tmpF);
          if (this.tmpF.mount > 0.15 || this.tmpF.swamp > 0.2 || this.tmpF.land < 0.12) continue;
          const R = d[2];
          let mn = baseHeight(x, z, 40);
          let mx = mn;
          for (let q = 0; q < 12; q++) {
            const h = baseHeight(x + Math.cos(q * 0.5236) * R * 1.3, z + Math.sin(q * 0.5236) * R * 1.3, 40);
            mn = Math.min(mn, h); mx = Math.max(mx, h);
          }
          if (mn < 10 || mx - mn > 55) continue;
          this.lakes.push({ x, z, R, H: mn - 1.2, depth: 9 + R * 0.01, seed: i * 3.7 });
          return;
        }
      }
    });
  }

  private buildCoarse() {
    const sea: number[] = [];
    this.coastD.fill(1e5);
    for (let j = 0; j < GNZ; j++) for (let i = 0; i < GNX; i++) {
      const x = -HX + (i + 0.5) * GC, z = -HZ + (j + 0.5) * GC;
      const id = j * GNX + i;
      const h = baseHeight(x, z, GC);
      this.hC[id] = h;
      if (h < 1.0) { this.coastD[id] = 0; sea.push(id); }
      if (h < 1.9) this.blocked[id] = 1;
    }
    // BFS distância da costa
    let head = 0;
    while (head < sea.length) {
      const id = sea[head++];
      const i = id % GNX, j = (id / GNX) | 0;
      for (let k = 0; k < 4; k++) {
        const ni = i + (k === 0 ? 1 : k === 1 ? -1 : 0), nj = j + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (ni < 0 || nj < 0 || ni >= GNX || nj >= GNZ) continue;
        const nid = nj * GNX + ni;
        if (this.coastD[nid] > this.coastD[id] + GC) { this.coastD[nid] = this.coastD[id] + GC; sea.push(nid); }
      }
    }
    // cidades bloqueiam
    for (const c of this.cities) {
      const rad = (c.shape === 'circle' ? c.pr : Math.hypot(c.px, c.pz)) + 120;
      const i0 = Math.floor((c.x - rad + HX) / GC), i1 = Math.floor((c.x + rad + HX) / GC);
      const j0 = Math.floor((c.z - rad + HZ) / GC), j1 = Math.floor((c.z + rad + HZ) / GC);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if (i < 0 || j < 0 || i >= GNX || j >= GNZ) continue;
        const x = -HX + (i + 0.5) * GC, z = -HZ + (j + 0.5) * GC;
        const { lx, lz } = this.localOf(c, x, z);
        let inside: boolean;
        if (c.shape === 'circle') inside = Math.hypot(lx, lz) < c.pr + 60;
        else inside = Math.abs(lx) < c.px + 60 && Math.abs(lz) < c.pz + 60;
        if (inside) this.blocked[j * GNX + i] = 2;
      }
    }
  }

  private lakeBlocked(x: number, z: number) {
    for (const L of this.lakes) if (Math.hypot(x - L.x, z - L.z) < L.R * 1.9) return true;
    return false;
  }

  private cellOf(x: number, z: number) {
    return { i: clamp(Math.floor((x + HX) / GC), 0, GNX - 1), j: clamp(Math.floor((z + HZ) / GC), 0, GNZ - 1) };
  }

  private astar(sx: number, sz: number, gx: number, gz: number, type: RoadType | 'river', coastal: boolean): number[] | null {
    const s = this.cellOf(sx, sz), g = this.cellOf(gx, gz);
    const sid = s.j * GNX + s.i, gid = g.j * GNX + g.i;
    const N = GNX * GNZ;
    const gs = new Float32Array(N).fill(1e12);
    const from = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const slopeK: Record<string, number> = { interstate: 0.04, highway: 0.065, rural: 0.1, dirt: 0.14, river: 0.1 };
    const k = slopeK[type];
    const isRiver = type === 'river';
    const heap = new Heap();
    gs[sid] = 0;
    heap.push(0, sid);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];
    const near = (id: number, a: number, b: number) => {
      const i = id % GNX, j = (id / GNX) | 0;
      return Math.abs(i - a) <= 3 && Math.abs(j - b) <= 3;
    };
    const hmul = coastal ? 0.55 : 1;
    let found = false;
    let iter = 0;
    while (heap.size) {
      const cur = heap.pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === gid) { found = true; break; }
      if (++iter > 400000) break;
      const ci = cur % GNX, cj = (cur / GNX) | 0;
      for (let d = 0; d < 16; d++) {
        const ni = ci + dirs[d][0], nj = cj + dirs[d][1];
        if (ni < 0 || nj < 0 || ni >= GNX || nj >= GNZ) continue;
        const nid = nj * GNX + ni;
        if (closed[nid]) continue;
        const bl = this.blocked[nid];
        if (isRiver) {
          if (bl === 2 && !near(nid, s.i, s.j)) continue;
          if (bl === 1 && this.hC[nid] < 1.0 && nid !== gid) { /* mar: alvo */ }
        } else if (bl && !near(nid, s.i, s.j) && !near(nid, g.i, g.j)) continue;
        const x = -HX + (ni + 0.5) * GC, z = -HZ + (nj + 0.5) * GC;
        if (!isRiver && this.lakeBlocked(x, z)) continue;
        const dist = Math.hypot(dirs[d][0], dirs[d][1]) * GC;
        const dh = this.hC[nid] - this.hC[cur];
        let c: number;
        if (isRiver) {
          c = dist * (1 + 30 * Math.max(0, dh) / dist + 0.5 * Math.max(0, -dh) / dist);
          if (Math.abs(dh) / dist > 0.6) c += dist * 20;
        } else {
          const slope = Math.abs(dh) / dist;
          if (slope > 0.45) continue;
          c = dist * (1 + (slope / k) * (slope / k));
          const hn = this.hC[nid];
          if (hn < 3.5) c += dist * 3;
          if (hn > 380) c += dist * ((hn - 380) / 150);
          if (coastal) { const cd = this.coastD[nid]; if (cd > 60 && cd < 500) c *= 0.55; }
        }
        const ng = gs[cur] + c;
        if (ng < gs[nid]) {
          gs[nid] = ng; from[nid] = cur;
          const hx = Math.hypot(ni - g.i, nj - g.j) * GC * (isRiver ? 0 : 0.95 * hmul);
          heap.push(ng + hx, nid);
        }
      }
    }
    if (!found) return null;
    const pts: number[] = [];
    let c = gid;
    while (c !== -1) {
      pts.push(-HX + ((c % GNX) + 0.5) * GC, -HZ + (((c / GNX) | 0) + 0.5) * GC);
      c = from[c];
    }
    // inverter
    const out: number[] = [];
    for (let i = pts.length - 2; i >= 0; i -= 2) out.push(pts[i], pts[i + 1]);
    return out;
  }

  private chaikin(p: number[], it: number): number[] {
    let a = p;
    for (let t = 0; t < it; t++) {
      const b: number[] = [a[0], a[1]];
      for (let i = 0; i + 3 < a.length; i += 2) {
        b.push(0.75 * a[i] + 0.25 * a[i + 2], 0.75 * a[i + 1] + 0.25 * a[i + 3]);
        b.push(0.25 * a[i] + 0.75 * a[i + 2], 0.25 * a[i + 1] + 0.75 * a[i + 3]);
      }
      b.push(a[a.length - 2], a[a.length - 1]);
      a = b;
    }
    return a;
  }

  private resample(p: number[], step: number) {
    const xs: number[] = [p[0]], zs: number[] = [p[1]];
    let carry = 0;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1];
      const l = Math.hypot(dx, dz);
      if (l < 1e-6) continue;
      let t = step - carry;
      while (t <= l) {
        xs.push(p[i] + (dx * t) / l); zs.push(p[i + 1] + (dz * t) / l);
        t += step;
      }
      carry = l - (t - step);
    }
    xs.push(p[p.length - 2]); zs.push(p[p.length - 1]);
    return { xs, zs };
  }

  private blur(a: number[], passes: number, pinEnds = 2) {
    const n = a.length;
    if (n < 5) return;
    const t = new Array<number>(n);
    for (let p = 0; p < passes; p++) {
      for (let i = pinEnds; i < n - pinEnds; i++) t[i] = 0.25 * a[Math.max(0, i - 1)] + 0.5 * a[i] + 0.25 * a[Math.min(n - 1, i + 1)];
      for (let i = pinEnds; i < n - pinEnds; i++) a[i] = t[i];
    }
  }

  private ringEntry(c: CityDef, tx: number, tz: number) {
    if (c.ringKind === 'none') return { x: c.x, z: c.z };
    const { lx, lz } = this.localOf(c, tx, tz);
    const l = Math.hypot(lx, lz) + 1e-6;
    const dx = lx / l, dz = lz / l;
    if (c.ringKind === 'circle') { const w = this.toWorld(c, dx * c.rx, dz * c.rx); return w; }
    let lo = 0, hi = Math.max(c.rx, c.rz) * 1.6;
    for (let i = 0; i < 30; i++) {
      const m = (lo + hi) / 2;
      if (this.ringSigned(c, dx * m, dz * m) < 0) lo = m; else hi = m;
    }
    return this.toWorld(c, dx * lo, dz * lo);
  }

  private addRoad(type: RoadType, xs: number[], zs: number[], loop: boolean, bridgeCheck = true): RoadDef {
    const n = xs.length;
    const r: RoadDef = {
      id: this.roads.length, type, hw: ROAD_HW[type], n, x: Float32Array.from(xs), z: Float32Array.from(zs),
      y: new Float32Array(n), s: new Float32Array(n), wet: new Float32Array(n), bridge: new Uint8Array(n), loop, length: 0,
    };
    let s = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) s += Math.hypot(r.x[i] - r.x[i - 1], r.z[i] - r.z[i - 1]);
      r.s[i] = s;
    }
    r.length = s;
    if (bridgeCheck) this.roadBridges(r);
    return r;
  }

  private roadBridges(r: RoadDef) {
    for (let i = 0; i < r.n; i++) {
      const list = this.riverGrid.get(key(Math.floor(r.x[i] / CELL), Math.floor(r.z[i] / CELL)));
      if (!list) continue;
      for (const sid of list) {
        const R = this.rivers[this.rSegRiver[sid]], k = this.rSegIdx[sid];
        const dx = R.x[k + 1] - R.x[k], dz = R.z[k + 1] - R.z[k];
        const l2 = dx * dx + dz * dz + 1e-6;
        const t = clamp(((r.x[i] - R.x[k]) * dx + (r.z[i] - R.z[k]) * dz) / l2);
        const d = Math.hypot(r.x[i] - R.x[k] - dx * t, r.z[i] - R.z[k] - dz * t);
        const W = lerp(R.w[k], R.w[k + 1], t);
        if (d < W * 2.4 + r.hw + 4) { r.bridge[i] = 1; break; }
      }
    }
  }

  private registerRoad(r: RoadDef) {
    const margin = r.hw + 75;
    for (let i = 0; i < r.n - 1; i++) {
      const sid = this.segRoad.length;
      this.segRoad.push(r.id); this.segIdx.push(i);
      const x0 = Math.min(r.x[i], r.x[i + 1]) - margin, x1 = Math.max(r.x[i], r.x[i + 1]) + margin;
      const z0 = Math.min(r.z[i], r.z[i + 1]) - margin, z1 = Math.max(r.z[i], r.z[i + 1]) + margin;
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
        for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
          const k = key(cx, cz);
          let l = this.roadGrid.get(k);
          if (!l) { l = []; this.roadGrid.set(k, l); }
          l.push(sid);
        }
    }
  }

  private buildRivers() {
    const sources: { x: number; z: number }[] = [];
    this.lakes.slice(0, 3).forEach((L) => sources.push({ x: L.x, z: L.z }));
    const pickPeak = (u: number, v: number, target: number) => {
      let best = { x: u * HX, z: v * HZ }, bd = 1e9;
      for (let a = 0; a < 40; a++) {
        const x = u * HX + Math.cos(a * 0.6) * (a * 90), z = v * HZ + Math.sin(a * 0.6) * (a * 90);
        const h = baseHeight(x, z, 60);
        if (Math.abs(h - target) < bd) { bd = Math.abs(h - target); best = { x, z }; }
      }
      return best;
    };
    sources.push(pickPeak(0.52, -0.55, 320));
    sources.push(pickPeak(-0.52, -0.38, 260));
    sources.push(pickPeak(-0.7, 0.5, 180));
    let id = 0;
    for (const src of sources) {
      // alvo: célula marinha mais próxima
      let best = -1, bd = 1e12;
      for (let k = 0; k < this.hC.length; k++) {
        if (this.hC[k] < 0.5 && this.coastD[k] === 0) {
          const x = -HX + ((k % GNX) + 0.5) * GC, z = -HZ + (((k / GNX) | 0) + 0.5) * GC;
          const d = Math.hypot(x - src.x, z - src.z) * (1 + 0.0 * z);
          if (d < bd && this.coastD[k] === 0) { bd = d; best = k; }
        }
      }
      if (best < 0) continue;
      const gx = -HX + ((best % GNX) + 0.5) * GC, gz = -HZ + (((best / GNX) | 0) + 0.5) * GC;
      const path = this.astar(src.x, src.z, gx, gz, 'river', false);
      if (!path || path.length < 20) continue;
      let p = this.chaikin(path, 3);
      const { xs, zs } = this.resample(p, 26);
      // meandros
      const n0 = xs.length;
      const wx = xs.slice(), wz = zs.slice();
      for (let i = 1; i < n0 - 1; i++) {
        const dx = xs[i + 1] - xs[i - 1], dz = zs[i + 1] - zs[i - 1], l = Math.hypot(dx, dz) + 1e-6;
        const off = fbm(i * 0.035, id * 9.1, 3, 77) * 260 * Math.min(1, i / 20);
        wx[i] += (-dz / l) * off; wz[i] += (dx / l) * off;
      }
      this.blur(wx, 12); this.blur(wz, 12);
      // remover início dentro de lago
      let st = 0;
      const lk = this.lakes.find((L) => Math.hypot(L.x - src.x, L.z - src.z) < 5);
      if (lk) while (st < wx.length - 10 && Math.hypot(wx[st] - lk.x, wz[st] - lk.z) < lk.R * 1.05) st++;
      // corte no litoral
      let en = wx.length;
      for (let i = st; i < wx.length; i++) if (baseHeight(wx[i], wz[i], 30) < 0.4) { en = i + 2; break; }
      const X = wx.slice(st, en), Z = wz.slice(st, en);
      if (X.length < 12) continue;
      const n = X.length;
      const raw: number[] = X.map((x, i) => baseHeight(x, Z[i], 30));
      // filtro mínimo + suavização + monotonia
      const mn = raw.map((_, i) => { let m = 1e9; for (let k = Math.max(0, i - 6); k <= Math.min(n - 1, i + 6); k++) m = Math.min(m, raw[k]); return m; });
      this.blur(mn, 30, 0);
      const hs: number[] = [];
      let cur = lk ? Math.min(lk.H - 0.2, mn[0] - 0.8) : mn[0] - 0.8;
      for (let i = 0; i < n; i++) { cur = Math.min(cur, mn[i] - 0.8); hs.push(Math.max(cur, 0.25)); }
      const L = (n - 1) * 26;
      const w = Float32Array.from(X.map((_, i) => 3.5 + 20 * Math.pow(i / (n - 1), 0.75) + (lk ? 2 : 0)));
      const R: RiverDef = { id: id++, n, x: Float32Array.from(X), z: Float32Array.from(Z), hs: Float32Array.from(hs), w, length: L };
      this.rivers.push(R);
      for (let i = 0; i < n - 1; i++) {
        const sid = this.rSegRiver.length;
        this.rSegRiver.push(R.id); this.rSegIdx.push(i);
        const m = Math.max(R.w[i], R.w[i + 1]) * 6 + 10;
        const x0 = Math.min(R.x[i], R.x[i + 1]) - m, x1 = Math.max(R.x[i], R.x[i + 1]) + m;
        const z0 = Math.min(R.z[i], R.z[i + 1]) - m, z1 = Math.max(R.z[i], R.z[i + 1]) + m;
        for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
          for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
            const k = key(cx, cz);
            let l = this.riverGrid.get(k);
            if (!l) { l = []; this.riverGrid.set(k, l); }
            l.push(sid);
          }
      }
    }
  }

  private heightNoRoads(x: number, z: number, res: number) { return this.layers(x, z, res, false); }

  private makeRoadPath(type: RoadType, ax: number, az: number, bx: number, bz: number, ca: CityDef | null, cb: CityDef | null, coastal = false, idSeed = 0) {
    const path = this.astar(ax, az, bx, bz, type, coastal);
    if (!path) return null;
    path[0] = ax; path[1] = az; path[path.length - 2] = bx; path[path.length - 1] = bz;
    const p = this.chaikin(path, 3);
    const stepM = 8;
    const { xs, zs } = this.resample(p, stepM);
    const n = xs.length;
    if (n < 8) return null;
    const total = (n - 1) * stepM;
    if (type === 'rural' || type === 'dirt') {
      const amp = type === 'dirt' ? 60 : 45, wx = xs.slice(), wz = zs.slice();
      for (let i = 1; i < n - 1; i++) {
        const dx = xs[i + 1] - xs[i - 1], dz = zs[i + 1] - zs[i - 1], l = Math.hypot(dx, dz) + 1e-6;
        const tp = Math.min(1, (i * stepM) / 250, (total - i * stepM) / 250);
        const off = fbm(i * stepM / 420, idSeed * 3.3, 3, 90) * amp * 2 * tp;
        wx[i] += (-dz / l) * off; wz[i] += (dx / l) * off;
      }
      for (let i = 0; i < n; i++) { xs[i] = wx[i]; zs[i] = wz[i]; }
    }
    const passes: Record<RoadType, number> = { interstate: 240, highway: 160, rural: 65, dirt: 24 };
    this.blur(xs, passes[type], 2); this.blur(zs, passes[type], 2);
    const raw: number[] = [];
    for (let i = 0; i < n; i++) raw.push(this.heightNoRoads(xs[i], zs[i], 18));
    const pin = (cc: CityDef | null, from: number, dir: number) => {
      if (!cc) return;
      for (let k = 0; k < 42; k++) {
        const i = from + dir * k;
        if (i < 0 || i >= n) break;
        const t = smoothstep(0, 1, 1 - k / 40);
        raw[i] = lerp(raw[i], cc.h, t);
      }
    };
    pin(ca, 0, 1); pin(cb, n - 1, -1);
    const win: Record<RoadType, number> = { interstate: 78, highway: 56, rural: 32, dirt: 14 };
    this.blur(raw, win[type] * 3, 3);
    raw[0] = ca ? ca.h : raw[0]; raw[n - 1] = cb ? cb.h : raw[n - 1];
    return { xs, zs, ys: raw };
  }

  /** Nivela cruzamentos entre estradas para que nenhuma pista passe flutuando ou afundada sobre outra. */
  private alignRoadCrossings(r: RoadDef, ca: CityDef | null, cb: CityDef | null, span = 28) {
    const n = r.n;
    const pinnedY = new Float32Array(n).fill(NaN);
    if (ca) pinnedY[0] = ca.h;
    if (cb) pinnedY[n - 1] = cb.h;

    for (let i = 3; i < n - 3; i++) {
      if (r.bridge[i]) continue;
      const list = this.roadGrid.get(key(Math.floor(r.x[i] / CELL), Math.floor(r.z[i] / CELL)));
      if (!list) continue;
      let bestD = 1e9, matchY = NaN;
      for (let m = 0; m < list.length; m++) {
        const R0 = this.roads[this.segRoad[list[m]]], k = this.segIdx[list[m]];
        if (R0.id === r.id) continue;
        const ax = R0.x[k], az = R0.z[k], dx = R0.x[k + 1] - ax, dz = R0.z[k + 1] - az;
        const l2 = dx * dx + dz * dz + 1e-6;
        const t = clamp(((r.x[i] - ax) * dx + (r.z[i] - az) * dz) / l2);
        const d = Math.hypot(r.x[i] - (ax + dx * t), r.z[i] - (az + dz * t));
        if (d < r.hw + R0.hw + 2.0 && d < bestD) {
          bestD = d;
          matchY = lerp(R0.y[k], R0.y[k + 1], t);
        }
      }
      if (!isNaN(matchY)) pinnedY[i] = matchY;
    }

    // Propaga suavemente correções de cota (cidades e cruzamentos) ao longo de rampas suaves
    const corr = new Float32Array(n);
    const wgt = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (isNaN(pinnedY[i])) continue;
      const diff = pinnedY[i] - r.y[i];
      for (let d = -span; d <= span; d++) {
        const j = i + d;
        if (j < 0 || j >= n || r.bridge[j]) continue;
        const w = 1 - smoothstep(0, 1, Math.abs(d) / span);
        const ww = w * w * (1 / (0.04 + Math.abs(d)));
        corr[j] += diff * ww;
        wgt[j] += ww;
      }
    }
    for (let i = 0; i < n; i++) {
      if (r.bridge[i]) continue;
      if (!isNaN(pinnedY[i])) r.y[i] = pinnedY[i];
      else if (wgt[i] > 0) r.y[i] += corr[i] / wgt[i];
    }
  }

  private buildRoads() {
    const byName = (n: string) => this.cities.find((c) => c.name === n)!;
    const E: [string, string, RoadType, boolean?][] = [
      ['Gulf Harbor', 'Amber Plains', 'interstate'], ['Amber Plains', 'Chisos Junction', 'interstate'],
      ['Pineywood', 'Gulf Harbor', 'highway'], ['Pineywood', 'Cedar Lake', 'highway'], ['Cedar Lake', 'Amber Plains', 'highway'],
      ['Chisos Junction', 'Sandy Point', 'highway'], ['Sandy Point', 'Gulf Harbor', 'highway', true],
      ['Palm Bay', 'Gulf Harbor', 'highway', true], ['Palm Bay', 'Pineywood', 'highway'],
      ['Dry Wells', 'Chisos Junction', 'rural'], ['Rattlesnake Gas', 'Chisos Junction', 'rural'], ['Rattlesnake Gas', 'Sandy Point', 'rural'],
      ['Mesquite Flat', 'Amber Plains', 'rural'], ['Mesquite Flat', 'Sandy Point', 'rural'], ['Dunn Farm', 'Amber Plains', 'rural'],
      ['Hale Farm', 'Dunn Farm', 'rural'], ['Hale Farm', 'Gulf Harbor', 'rural'], ['Pine Mill', 'Pineywood', 'rural'],
      ['Cactus Rest', 'Dry Wells', 'rural'], ['Rio Vista Farm', 'Gulf Harbor', 'rural'], ['Rio Vista Farm', 'Sandy Point', 'rural'],
      ['Pine Mill', 'Cedar Lake', 'rural'], ['Cactus Rest', 'Rattlesnake Gas', 'dirt'], ['Mesquite Flat', 'Rattlesnake Gas', 'dirt'],
    ];
    let seed = 1;
    // anéis perimetrais das cidades
    for (const c of this.cities) {
      if (c.ringKind === 'none') continue;
      const xs: number[] = [], zs: number[] = [];
      if (c.ringKind === 'circle') {
        for (let i = 0; i <= 64; i++) { const a = (i / 64) * Math.PI * 2; const w = this.toWorld(c, Math.cos(a) * c.rx, Math.sin(a) * c.rx); xs.push(w.x); zs.push(w.z); }
      } else {
        const per = 2 * (2 * (c.rx - c.cr) + 2 * (c.rz - c.cr)) + 2 * Math.PI * c.cr;
        const N = Math.round(per / 8);
        const segs: { len: number; f: (t: number) => [number, number] }[] = [];
        const ax = c.rx - c.cr, az = c.rz - c.cr, r = c.cr;
        segs.push({ len: 2 * ax, f: (t) => [-ax + 2 * ax * t, -c.rz] });
        segs.push({ len: Math.PI * r / 2, f: (t) => [ax + Math.sin(t * Math.PI / 2) * r, -az - Math.cos(t * Math.PI / 2) * r] });
        segs.push({ len: 2 * az, f: (t) => [c.rx, -az + 2 * az * t] });
        segs.push({ len: Math.PI * r / 2, f: (t) => [ax + Math.cos(t * Math.PI / 2) * r, az + Math.sin(t * Math.PI / 2) * r] });
        segs.push({ len: 2 * ax, f: (t) => [ax - 2 * ax * t, c.rz] });
        segs.push({ len: Math.PI * r / 2, f: (t) => [-ax - Math.sin(t * Math.PI / 2) * r, az + Math.cos(t * Math.PI / 2) * r] });
        segs.push({ len: 2 * az, f: (t) => [-c.rx, az - 2 * az * t] });
        segs.push({ len: Math.PI * r / 2, f: (t) => [-ax - Math.cos(t * Math.PI / 2) * r, -az - Math.sin(t * Math.PI / 2) * r] });
        const tot = segs.reduce((a, s) => a + s.len, 0);
        for (let i = 0; i <= N; i++) {
          let d = (i / N) * tot, k = 0;
          while (k < segs.length - 1 && d > segs[k].len) { d -= segs[k].len; k++; }
          const [lx, lz] = segs[k].f(clamp(d / segs[k].len));
          const w = this.toWorld(c, lx, lz); xs.push(w.x); zs.push(w.z);
        }
      }
      xs[xs.length - 1] = xs[0]; zs[zs.length - 1] = zs[0];
      const r = this.addRoad(c.ringType, xs, zs, true, false);
      r.y.fill(c.h);
      this.roads.push(r);
      this.registerRoad(r);
    }
    for (const e of E) {
      const A = byName(e[0]), B = byName(e[1]);
      const pa = this.ringEntry(A, B.x, B.z), pb = this.ringEntry(B, A.x, A.z);
      const res = this.makeRoadPath(e[2], pa.x, pa.z, pb.x, pb.z, A, B, !!e[3], seed++);
      if (!res) continue;
      let { xs, zs, ys } = res;
      const trim = (c: CityDef, fromStart: boolean) => {
        if (c.ringKind === 'none') return;
        const thr = Math.max(0.2, c.ringHW * 0.25);
        const dAt = (i: number) => { const l = this.localOf(c, xs[i], zs[i]); return Math.abs(this.ringSigned(c, l.lx, l.lz)); };
        if (fromStart) { let k = 0; while (k < xs.length - 6 && dAt(k) < thr) k++; xs = xs.slice(k); zs = zs.slice(k); ys = ys.slice(k); }
        else { let k = xs.length - 1; while (k > 6 && dAt(k) < thr) k--; xs = xs.slice(0, k + 1); zs = zs.slice(0, k + 1); ys = ys.slice(0, k + 1); }
      };
      trim(A, true); trim(B, false);
      const r = this.addRoad(e[2], xs, zs, false);
      for (let i = 0; i < r.n; i++) r.y[i] = ys[i];
      // Nivela encaixes nos anéis das cidades A/B e em cruzamentos com estradas já construídas
      this.alignRoadCrossings(r, A, B);
      // Pontes: folga real sobre rios e rampas suaves nas cabeceiras
      for (let i = 0; i < r.n; i++) if (r.bridge[i]) {
        let hs = 0;
        const list = this.riverGrid.get(key(Math.floor(r.x[i] / CELL), Math.floor(r.z[i] / CELL)));
        if (list) for (const sid of list) { const R = this.rivers[this.rSegRiver[sid]], k = this.rSegIdx[sid]; if (Math.hypot(R.x[k] - r.x[i], R.z[k] - r.z[i]) < 110) hs = Math.max(hs, R.hs[k]); }
        const bankH = this.heightNoRoads(r.x[i], r.z[i], 12);
        r.y[i] = Math.max(r.y[i], hs + 3.8, bankH + 0.45);
      }
      const yy = Array.from(r.y);
      this.blur(yy, 22, 2);
      for (let i = 0; i < r.n; i++) r.y[i] = r.bridge[i] ? Math.max(r.y[i], yy[i]) : yy[i];
      const yy2 = Array.from(r.y);
      this.blur(yy2, 6, 1);
      for (let i = 1; i < r.n - 1; i++) if (!r.bridge[i]) r.y[i] = yy2[i];
      r.y[0] = A.h; r.y[r.n - 1] = B.h;
      this.alignRoadCrossings(r, A, B, 14);
      for (let i = 0; i < r.n; i++) {
        fieldsAt(r.x[i], r.z[i], this.tmpF);
        r.wet[i] = clamp(this.tmpF.swamp * 1.4 + (r.bridge[i] ? 0.4 : 0) + this.tmpF.forest * 0.25);
      }
      this.roads.push(r);
      this.registerRoad(r);
    }
    // trilhas de terra até pontos isolados
    const trails: [string, number, number][] = [['Mesquite Flat', -0.5, 0.64], ['Pineywood', 0.8, 0.05], ['Pine Mill', 0.6, -0.8], ['Dry Wells', -0.92, -0.4]];
    for (const t of trails) {
      const A = byName(t[0]);
      const pa = this.ringEntry(A, t[1] * HX, t[2] * HZ);
      let tx = t[1] * HX, tz = t[2] * HZ;
      for (let k = 0; k < 20 && baseHeight(tx, tz, 60) < 4; k++) { tx = lerp(tx, A.x, 0.15); tz = lerp(tz, A.z, 0.15); }
      const res = this.makeRoadPath('dirt', pa.x, pa.z, tx, tz, A, null, false, seed++);
      if (!res) continue;
      let { xs, zs, ys } = res;
      let k = 0; const thr = Math.max(0.2, A.ringHW * 0.25);
      while (k < xs.length - 6) { const l = this.localOf(A, xs[k], zs[k]); if (Math.abs(this.ringSigned(A, l.lx, l.lz)) >= thr) break; k++; }
      xs = xs.slice(k); zs = zs.slice(k); ys = ys.slice(k);
      const r = this.addRoad('dirt', xs, zs, false);
      for (let i = 0; i < r.n; i++) { r.y[i] = ys[i]; fieldsAt(r.x[i], r.z[i], this.tmpF); r.wet[i] = clamp(this.tmpF.swamp * 1.5 + this.tmpF.forest * 0.5 + 0.15); }
      this.alignRoadCrossings(r, A, null);
      r.y[0] = A.h;
      this.roads.push(r);
      this.registerRoad(r);
    }
  }

  // ----- Utilidades -----
  nearestRoadPoint(x: number, z: number, minClass = 3) {
    let best = { d: 1e18, r: -1, i: 0 };
    for (const r of this.roads) {
      if (ROAD_CLASS[r.type] > minClass) continue;
      for (let i = 0; i < r.n - 1; i++) {
        const d = (r.x[i] - x) ** 2 + (r.z[i] - z) ** 2;
        if (d < best.d) best = { d, r: r.id, i };
      }
    }
    if (best.r < 0) return null;
    const r = this.roads[best.r], i = Math.min(best.i, r.n - 2);
    return { x: r.x[i], z: r.z[i], y: r.y[i], heading: Math.atan2(r.x[i + 1] - r.x[i], r.z[i + 1] - r.z[i]), road: r, idx: i };
  }

  cityAt(x: number, z: number, margin = 0): CityDef | null {
    for (const c of this.cities) {
      const rad = (c.shape === 'circle' ? c.pr : Math.hypot(c.px, c.pz)) + margin;
      if ((x - c.x) ** 2 + (z - c.z) ** 2 > rad * rad) continue;
      const { lx, lz } = this.localOf(c, x, z);
      if (c.shape === 'circle' ? Math.hypot(lx, lz) < c.pr + margin : Math.abs(lx) < c.px + margin && Math.abs(lz) < c.pz + margin) return c;
    }
    return null;
  }

  regionName(x: number, z: number): string {
    const f = this.fields(x, z);
    const h = baseHeight(x, z, 30);
    if (h < -2) return 'Golfo — Mar Aberto';
    if (f.land < 0.05) return 'Litoral — Praia';
    if (f.mount > 0.3) return f.desert > 0.4 ? 'Serra Desértica' : 'Montanhas Pinhal';
    if (f.swamp > 0.4) return 'Pântano da Costa';
    if (f.dune > 0.4) return 'Mar de Dunas';
    if (f.desert > 0.55) return 'Deserto Chihuahuan';
    if (f.forest > 0.5) return 'Floresta de Pinheiros';
    return 'Planícies do Texas';
  }
}

export const world = new World();
