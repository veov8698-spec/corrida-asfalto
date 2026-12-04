import * as THREE from "three";
import { clamp, lerp } from "./noise";
import { TrackDef } from "./tracks";
import { U } from "./shaders";
import { world as txWorld, HX, HZ, WORLD_W, WORLD_H, newSample, type PlayerHomeDef, type RoadDef, type GasStationDef, type MenuSpotDef } from "./texas/world";
import { Terrain } from "./texas/terrain";
import { Roads } from "./texas/roads";
import { Water, buildOverview, type Overview } from "./texas/water";
import { terrainDetailTexture, buildingTextures } from "./texas/textures";
import type { Cities } from "./texas/cities";
import type { Vegetation } from "./texas/vegetation";

export const SURF = { asphalt: 0, gravel: 1, grass: 2, sand: 3, dirt: 4, snow: 5, rock: 6, mud: 7 } as const;
export const SURF_NAMES = ["Asfalto", "Cascalho", "Grama", "Areia", "Terra", "Neve", "Rocha", "Lama"];

export interface RoadQ { d: number; lat: number; idx: number; i: number; t: number; y: number }
export interface Road {
  n: number; ds: number; len: number; hw: number;
  x: Float32Array; y: Float32Array; z: Float32Array; tx: Float32Array; tz: Float32Array; curv: Float32Array;
  bridge: Float32Array; tunnel: Float32Array; tunRaw: Uint8Array; pool: Float32Array; rail: Uint8Array;
}
export interface TexasRefs {
  world: typeof txWorld;
  terrain: Terrain;
  roads: Roads;
  water: Water;
  overview: Overview;
  home: PlayerHomeDef;
  menuSpot?: MenuSpotDef;
  gasStations: GasStationDef[];
  cities?: Cities;
  veg?: Vegetation;
}
export interface WorldUpdateOpts { frustum?: THREE.Frustum; fov?: number; aspect?: number; speed?: number; lodScale?: number; viewDistMul?: number; sunDir?: THREE.Vector3; carPos?: THREE.Vector3; carFwd?: THREE.Vector3; carHalfW?: number; carHalfL?: number }
export interface World {
  def: TrackDef; group: THREE.Group; road: Road; terrainSurface: number;
  heightAt(x: number, z: number): number; terrainAt(x: number, z: number): number;
  query(x: number, z: number, out?: RoadQ): RoadQ; surfaceAt(x: number, z: number): number;
  bounds: { x0: number; z0: number; x1: number; z1: number }; waterY: number | null;
  colliders: { add(x: number, z: number, r: number, kind?: number): void; test(x: number, z: number, r: number, cb: (cx: number, cz: number, cr: number, kind: number) => void): void };
  cx: number; cz: number; update(dt: number, cam: THREE.Vector3, camFwd?: THREE.Vector3, opt?: WorldUpdateOpts): void; dispose(): void;
  tunnelAt(idx: number): number; sceneryUpdate?: (cam: THREE.Vector3) => void; terrainMat: THREE.MeshStandardMaterial;
  gridCell: number; hs: number; lights: THREE.Object3D[]; setNight?: (n: number) => void;
  texas?: TexasRefs;
  regionAt?(x: number, z: number): string;
}
export interface BuildOpts { texQ: number; viewDist: number; veg: number; shadows: number; menuPreview?: boolean; onProgress?: (p: number, label: string) => void }

let cachedOverview: Overview | null = null;
let cachedDetail: THREE.DataTexture | null = null;
let cachedConcrete: THREE.Texture | null = null;

function buildRouteFromTexas(homeRoad: RoadDef, homeIdx: number): Road {
  // Constrói rota de referência a partir da rodovia que passa em frente à residência do piloto
  const xs: number[] = [], ys: number[] = [], zs: number[] = [], brs: number[] = [];
  const totalN = homeRoad.n;
  for (let k = homeIdx; k < totalN; k++) {
    xs.push(homeRoad.x[k]); ys.push(homeRoad.y[k]); zs.push(homeRoad.z[k]); brs.push(homeRoad.bridge[k]);
  }
  for (let k = totalN - 2; k >= 0; k--) {
    xs.push(homeRoad.x[k]); ys.push(homeRoad.y[k]); zs.push(homeRoad.z[k]); brs.push(homeRoad.bridge[k]);
  }
  for (let k = 1; k <= homeIdx; k++) {
    xs.push(homeRoad.x[k]); ys.push(homeRoad.y[k]); zs.push(homeRoad.z[k]); brs.push(homeRoad.bridge[k]);
  }
  const N = Math.max(8, xs.length - 1);
  let len = 0;
  for (let i = 0; i < N; i++) len += Math.hypot(xs[i + 1] - xs[i], zs[i + 1] - zs[i]);
  const ds = Math.max(1, len / N);
  const road: Road = {
    n: N, ds, len, hw: homeRoad.hw,
    x: new Float32Array(N + 1), y: new Float32Array(N + 1), z: new Float32Array(N + 1),
    tx: new Float32Array(N + 1), tz: new Float32Array(N + 1), curv: new Float32Array(N + 1),
    bridge: new Float32Array(N + 1), tunnel: new Float32Array(N + 1), tunRaw: new Uint8Array(N + 1),
    pool: new Float32Array(N + 1), rail: new Uint8Array(N + 1),
  };
  for (let i = 0; i <= N; i++) {
    road.x[i] = xs[i]; road.y[i] = ys[i]; road.z[i] = zs[i]; road.bridge[i] = brs[i];
  }
  for (let i = 0; i < N; i++) {
    const b = (i + 1) % N;
    let dx = road.x[b] - road.x[i], dz = road.z[b] - road.z[i];
    const l = Math.hypot(dx, dz) || 1;
    road.tx[i] = dx / l; road.tz[i] = dz / l;
  }
  road.tx[N] = road.tx[0]; road.tz[N] = road.tz[0];
  const ang = (i: number) => Math.atan2(road.tz[i % N], road.tx[i % N]);
  for (let i = 0; i < N; i++) {
    let da = ang(i + 2) - ang(i + N - 2);
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    road.curv[i] = da / (4 * ds);
  }
  road.curv[N] = road.curv[0];
  return road;
}

export async function buildWorld(def: TrackDef, opts: BuildOpts): Promise<World> {
  const prog = opts.onProgress || (() => {});
  prog(0.02, "Gerando território do Texas (24 × 14 km)…");
  await txWorld.init((p, m) => prog(0.02 + p * 0.42, m));

  if (!cachedOverview) {
    prog(0.46, "Cartografando mapa e relevo do Texas…");
    cachedOverview = await buildOverview((p) => prog(0.46 + p * 0.22, "Cartografando mapa e relevo do Texas…"));
  }
  if (!cachedDetail || !cachedConcrete) {
    prog(0.70, "Sintetizando texturas PBR de terreno e asfalto…");
    await new Promise((r) => setTimeout(r, 0));
    cachedDetail = terrainDetailTexture();
    cachedConcrete = buildingTextures().concrete;
  }

  const ch = new Map<number, number[]>(); const CC = 24;
  const addCol = (x: number, z: number, r: number, kind = 0) => {
    const k = Math.floor(x / CC) * 100003 + Math.floor(z / CC);
    let a = ch.get(k); if (!a) ch.set(k, (a = []));
    a.push(x, z, r, kind);
  };

  const group = new THREE.Group();
  const dummyScene = new THREE.Scene();
  prog(0.76, "Pavimentando rodovias interestaduais e pontes…");
  await new Promise((r) => setTimeout(r, 0));
  const txRoads = new Roads(dummyScene, cachedDetail, cachedConcrete, addCol);
  const txWater = new Water(dummyScene, cachedOverview.depth);
  const txTerrain = new Terrain(dummyScene, cachedDetail);
  const baseK = clamp(1.45 + opts.viewDist * 0.55, 1.4, 2.3);
  txTerrain.K = baseK;

  while (dummyScene.children.length) group.add(dummyScene.children[0]);

  const home = txWorld.playerHome;
  const menuSpot = txWorld.menuSpot;
  const focusAnchor = opts.menuPreview && menuSpot ? menuSpot : { x: home.spawnX, y: home.spawnY, z: home.spawnZ };
  const focusPos = new THREE.Vector3(focusAnchor.x, focusAnchor.y + 2, focusAnchor.z);
  prog(0.82, "Esculpindo terreno em alta resolução…");
  txTerrain.update(focusPos, 0, true);
  const totalChunks = Math.max(1, txTerrain.queue.length);
  while (!txTerrain.process(10, 0)) {
    prog(0.82 + 0.17 * (1 - txTerrain.queue.length / totalChunks), "Esculpindo terreno em alta resolução…");
    await new Promise((r) => setTimeout(r, 0));
  }
  txTerrain.update(focusPos, 0, true);

  const homeRoad = txWorld.roads[home.roadId] || txWorld.roads[0];
  const road = buildRouteFromTexas(homeRoad, home.roadIdx);

  // Hash espacial para pontes/guardrails/postes + árvores/rochas + edifícios do Texas
  const texasRefs: TexasRefs = { world: txWorld, terrain: txTerrain, roads: txRoads, water: txWater, overview: cachedOverview, home, menuSpot, gasStations: txWorld.gasStations };

  const colliders = {
    add: addCol,
    test(x: number, z: number, r: number, cb: (cx: number, cz: number, cr: number, kind: number) => void) {
      const ci = Math.floor(x / CC), cj = Math.floor(z / CC);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const arr = ch.get((ci + a) * 100003 + cj + b); if (!arr) continue;
        for (let k = 0; k < arr.length; k += 4) {
          const dx = x - arr[k], dz = z - arr[k + 1]; const rr = r + arr[k + 2];
          if (dx * dx + dz * dz < rr * rr) cb(arr[k], arr[k + 1], arr[k + 2], arr[k + 3]);
        }
      }
      // Colisão precisa por tronco/caule/pedregulho com árvores, cactos Saguaro e rochas do Texas
      texasRefs.veg?.testColliders(x, z, r, cb);
      // Colisão orientada precisa com casas, paredes da garagem, cercas, carros estacionados, postos e edifícios
      const cities = texasRefs.cities;
      if (cities) {
        const hit = cities.collide(x, z, r + 0.08);
        if (hit && hit.depth > 0) {
          const fakeR = 0.8;
          const dist = Math.max(0.05, r + fakeR - hit.depth);
          cb(x - hit.nx * dist, z - hit.nz * dist, fakeR, 0);
        }
      }
    },
  };

  const query = (x: number, z: number, out: RoadQ = { d: 0, lat: 0, idx: 0, i: -1, t: 0, y: 0 }): RoadQ => {
    let bestD2 = 1e18, bi = -1, bt = 0;
    for (let i = 0; i < road.n; i++) {
      const ax = road.x[i], az = road.z[i];
      const vx = road.x[i + 1] - ax, vz = road.z[i + 1] - az;
      const l2 = vx * vx + vz * vz + 1e-6;
      const t = clamp(((x - ax) * vx + (z - az) * vz) / l2, 0, 1);
      const dx = x - (ax + vx * t), dz = z - (az + vz * t);
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bi = i; bt = t; }
    }
    if (bi < 0 || bestD2 > 220 * 220) {
      // Fallback: estrada mais próxima em qualquer ponto do mapa do Texas
      const nr = txWorld.nearestRoadPoint(x, z, 3);
      if (!nr) { out.d = 999; out.i = -1; out.lat = 0; out.idx = 0; out.t = 0; out.y = 0; return out; }
      const d = Math.hypot(x - nr.x, z - nr.z);
      out.i = 0; out.t = 0; out.idx = 0; out.y = nr.y; out.d = d; out.lat = 0;
      if (d > 180) out.i = -1;
      return out;
    }
    const d = Math.sqrt(bestD2);
    const px = lerp(road.x[bi], road.x[bi + 1], bt), pz = lerp(road.z[bi], road.z[bi + 1], bt);
    const tx = road.tx[bi], tz = road.tz[bi];
    out.i = bi; out.t = bt; out.idx = bi + bt;
    out.y = lerp(road.y[bi], road.y[bi + 1], bt);
    out.lat = (x - px) * -tz + (z - pz) * tx;
    out.d = d;
    return out;
  };

  const smp = newSample();
  const heightAt = (x: number, z: number) => txWorld.heightAt(x, z, 1);
  const terrainAt = (x: number, z: number) => txWorld.heightAt(x, z, 1);

  const surfaceAt = (x: number, z: number) => {
    for (let i = 0; i < txWorld.gasStations.length; i++) {
      const gs = txWorld.gasStations[i];
      const gdx = x - gs.x, gdz = z - gs.z;
      if (gdx * gdx + gdz * gdz > 900) continue;
      const gca = Math.cos(gs.yaw), gsa = Math.sin(gs.yaw);
      const glx = gdx * gca + gdz * gsa, glz = -gdx * gsa + gdz * gca;
      if (Math.abs(glx) <= 19.5 && glz >= -9.8 && glz <= 12.0) return SURF.asphalt;
    }

    txWorld.sample(x, z, 2, smp);
    if (smp.roadD <= 0.45 && smp.roadType >= 0) {
      return smp.roadType === 3 ? SURF.dirt : SURF.asphalt;
    }
    if (txWorld.cityAt(x, z, -4)) return SURF.asphalt;
    if (smp.roadD < 4.5 && smp.roadType >= 0) return U.uWet.value > 0.45 ? SURF.mud : SURF.gravel;
    const f = txWorld.fields(x, z);
    if (smp.riverN < 1.8 || smp.lakeQ < 1.15 || f.swamp > 0.35) return SURF.mud;
    if (f.dune > 0.28 || f.desert > 0.45) return SURF.sand;
    if (f.mount > 0.36) return SURF.rock;
    return SURF.grass;
  };

  let elapsed = 0;
  const world: World = {
    def,
    group,
    road,
    terrainSurface: SURF.sand,
    heightAt,
    terrainAt,
    query,
    surfaceAt,
    bounds: { x0: -HX + 120, z0: -HZ + 120, x1: HX - 120, z1: HZ - 120 },
    waterY: 0,
    colliders,
    cx: 0,
    cz: 0,
    tunnelAt: () => 0,
    terrainMat: txTerrain.material,
    gridCell: 64,
    hs: Math.max(HX, HZ),
    lights: [],
    texas: texasRefs,
    regionAt(x: number, z: number) {
      if (Math.hypot(x - home.x, z - home.z) < 75) return "Deserto de Sonora · Rodovia Central";
      return txWorld.regionName(x, z);
    },
    update(dt: number, cam: THREE.Vector3, camFwd?: THREE.Vector3, opt?: WorldUpdateOpts) {
      elapsed += dt;
      const spd = opt?.speed ?? 0;
      txTerrain.K = baseK;
      txTerrain.update(cam, elapsed, false, camFwd, opt?.frustum, spd);
      txTerrain.process(spd > 40 ? 2.2 : 1.5, elapsed);
      txRoads.update(cam, opt?.frustum, camFwd, opt?.viewDistMul ?? 1);
      txWater.update(cam);
    },
    dispose() {
      txTerrain.dispose();
      txRoads.dispose();
      txWater.dispose();
    },
  };
  void WORLD_W; void WORLD_H;
  return world;
}
