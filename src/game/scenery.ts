import * as THREE from "three";
import { World, WorldUpdateOpts, BuildOpts } from "./world";
import { CarModel } from "./cars";
import { Cities } from "./texas/cities";
import { Vegetation } from "./texas/vegetation";
import { MonumentalVista } from "./texas/monuments";
import { treeAtlas, rockTexture, rockBumpTexture, terrainDetailTexture } from "./texas/textures";
import { clamp } from "./noise";

export interface Scenery {
  update(dt: number, cam: THREE.Vector3, frustum?: THREE.Frustum, tunnelF?: number, camFwd?: THREE.Vector3, opt?: WorldUpdateOpts): void;
  setNight(n: number, wet: number): void;
  traffic: { model: CarModel; idx: number; speed: number; lane: number }[];
  dispose(): void;
}

let cachedAtlas: THREE.Texture | null = null;
let cachedRock: THREE.Texture | null = null;
let cachedRockBump: THREE.Texture | null = null;

export async function buildScenery(world: World, opts: BuildOpts): Promise<Scenery> {
  const prog = opts.onProgress || (() => {});
  const dummyScene = new THREE.Scene();

  if (!cachedAtlas || !cachedRock || !cachedRockBump) {
    cachedAtlas = treeAtlas();
    cachedRock = rockTexture();
    cachedRockBump = rockBumpTexture();
  }

  prog(0.05, "Construindo malha viária, ruas e sinalização…");
  const cities = new Cities();
  await cities.build(dummyScene, (p) => prog(0.05 + p * 0.55, "Construindo ruas e interseções rodoviárias…"), cachedAtlas);

  if (world.texas) world.texas.cities = cities;

  const monuments = new MonumentalVista();
  monuments.build(dummyScene, terrainDetailTexture(), world.colliders.add);

  const veg = new Vegetation(dummyScene, cachedAtlas, cachedRock, cachedRockBump);
  veg.setQuality(clamp(0.45 + opts.veg * 0.65, 0.45, 1.2));
  if (world.texas) world.texas.veg = veg;

  const home = world.texas?.home;
  const menuSpot = world.texas?.menuSpot;
  const sx = opts.menuPreview && menuSpot ? menuSpot.x : home ? home.spawnX : 0;
  const sz = opts.menuPreview && menuSpot ? menuSpot.z : home ? home.spawnZ : 0;
  prog(0.65, "Plantando cactos saguaro, arbustos e florestas do Texas…");
  await veg.prime(sx, sz, (p) => prog(0.65 + p * 0.34, "Plantando cactos saguaro, arbustos e florestas…"));

  const grp = new THREE.Group();
  while (dummyScene.children.length) grp.add(dummyScene.children[0]);
  world.group.add(grp);

  return {
    traffic: [],
    update(_dt: number, cam: THREE.Vector3, frustum?: THREE.Frustum, _tunnelF?: number, camFwd?: THREE.Vector3, opt?: WorldUpdateOpts) {
      veg.update(cam, camFwd, opt?.fov ?? 60, opt?.aspect ?? 1.7, opt?.speed ?? 0, opt?.lodScale ?? 1, opt?.sunDir, opt?.carPos, opt?.carFwd, opt?.carHalfW, opt?.carHalfL);
      cities.updateNear(cam, frustum, camFwd, opt?.viewDistMul ?? 1);
    },
    setNight(n: number) {
      cities.update(n);
    },
    dispose() {
      cities.dispose();
      monuments.dispose();
      veg.dispose();
    },
  };
}
