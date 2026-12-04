import * as THREE from "three";
import { Custom } from "./store";
import { clamp } from "./noise";

export interface BodyParams {
  L: number; W: number; H: number; clr: number; noseH: number; beltH: number; tailH: number;
  hoodEnd: number; roofStart: number; roofEnd: number; glassEnd: number; roofH: number;
  wing?: boolean; scoop?: boolean; headlight: "slit" | "round" | "wide"; tail: "bar" | "round" | "split"; boxy?: number; tum?: number;
}
export type VehicleClass = "hyper" | "gt" | "super" | "classic" | "sedan" | "offroad";
export interface NitroSpec {
  power: number;
  drain: number;
  regen: number;
  flameColor: number;
  lightColor: number;
  flameLen: number;
  flameWidth: number;
}
export interface SoundSpec {
  pitchMul?: number;
  bassBoost?: number;
  supercharger?: number;
  turboFlutter?: number;
  lope?: number;
}
export interface CarSpec {
  id: string; name: string; maker: string; cat: string; hp: number; mass: number; drive: "RWD" | "FWD" | "AWD";
  tq: number; peakRpm: number; redline: number; idle: number; gears: number[]; final: number; turbo: boolean;
  sound: "v8" | "v6" | "i4" | "v12" | "flat6" | "ev" | "v10" | "w16"; soundPack?: string; glb?: string;
  soundProfile?: SoundSpec; nitro: NitroSpec;
  cd: number; area: number; down: number; wheelbase: number; track: number; wheelR: number; wheelW: number;
  cgH: number; front: number; color: string; body: BodyParams; topSpeed: number; accel: number;
  popping: boolean; grip: number; imported?: boolean; livery?: boolean; stiff: number; vclass?: VehicleClass;
}

export interface Seed {
  id: string; name: string; maker: string; cat: string; hp: number; mass: number; drive: "RWD" | "FWD" | "AWD";
  rpmP: number; red: number; sound: CarSpec["sound"]; soundPack?: string; glb?: string; turbo: boolean;
  soundProfile?: SoundSpec; nitro?: Partial<NitroSpec>;
  cd: number; area: number; down: number; wb: number; track: number; wr: number; ww: number; cg: number; fr: number;
  color: string; body: BodyParams; pop?: boolean; grip?: number; stiff?: number; gearsN?: number; livery?: boolean;
}

export function finishSpec(s: Seed): CarSpec {
  const peakW = s.hp * 745.7;
  const tq = peakW / ((s.rpmP * 2 * Math.PI) / 60) / 0.93;
  const rho = 1.2, cdA = s.cd * s.area;
  const topSpeed = Math.min(116, Math.cbrt((2 * peakW * 0.66) / (rho * (cdA + 0.12))));
  const cLower = s.cat.toLowerCase();
  const nLower = s.name.toLowerCase();
  const vclass: VehicleClass =
    /off.?road|suv|4x4|rally|truck|pickup|jeep|thar/.test(cLower + " " + nLower) || (s.drive === "AWD" && s.body.H > 1.48 && s.wr > 0.36) ? "offroad"
    : /gt2|f1|corrida/.test(cLower + " " + nLower) ? "gt"
    : /hiper/.test(cLower) ? "hyper"
    : /cl[aá]ssic|vaz|lada|peugeot|365|f40|312/.test(cLower + " " + nLower) ? "classic"
    : /sedan|rs5|m5|cayman|ff/.test(cLower + " " + nLower) ? "sedan"
    : "super";
  const defaultGearsN = vclass === "classic" ? 5 : /sesto|458_compe|cayman/.test(s.id) ? 6 : 7;
  const n = s.gearsN || defaultGearsN;
  const gears = n === 7
    ? [3.40, 2.38, 1.80, 1.42, 1.16, 0.96, 0.80]
    : n === 6
      ? [3.32, 2.24, 1.66, 1.30, 1.05, 0.84]
      : [3.15, 2.08, 1.50, 1.15, 0.88].slice(0, n);
  if (s.sound === "ev") { gears.length = 0; gears.push(1.0); }
  const vTarget = topSpeed * 1.04;
  let final = ((s.red * 2 * Math.PI) / 60 * s.wr) / (vTarget * gears[gears.length - 1]);
  if (s.sound === "ev") final = ((s.red * 2 * Math.PI) / 60 * s.wr) / vTarget;
  const ratio = s.mass / s.hp;
  const accel = Math.max(2.0, 1.55 * Math.pow(ratio, 0.9) - (s.drive === "AWD" ? 0.45 : 0));
  const idle = s.sound === "ev" ? 0 : vclass === "gt" ? 1150 : s.sound === "w16" ? 780 : s.sound === "v12" ? 1050 : s.sound === "v10" ? 1000 : s.sound === "flat6" ? 880 : vclass === "classic" ? 760 : 840;
  const baseNitro: NitroSpec = vclass === "hyper"
    ? { power: 1.44, drain: 0.155, regen: 0.058, flameColor: 0x52ccff, lightColor: 0x3ba8ff, flameLen: 1.52, flameWidth: 0.25 }
    : vclass === "gt"
      ? { power: 1.40, drain: 0.165, regen: 0.054, flameColor: 0x5ec6ff, lightColor: 0x3b9eff, flameLen: 1.32, flameWidth: 0.20 }
      : vclass === "classic"
        ? { power: 1.28, drain: 0.19, regen: 0.046, flameColor: 0xff9f40, lightColor: 0xff6e1a, flameLen: 0.92, flameWidth: 0.20 }
        : { power: 1.36, drain: 0.17, regen: 0.052, flameColor: 0x66c8ff, lightColor: 0x45abff, flameLen: 1.24, flameWidth: 0.21 };
  const nitro: NitroSpec = { ...baseNitro, ...(s.nitro || {}) };
  return {
    id: s.id, name: s.name, maker: s.maker, cat: s.cat, hp: s.hp, mass: s.mass, drive: s.drive,
    tq, peakRpm: s.rpmP, redline: s.red, idle, gears, final, turbo: s.turbo,
    sound: s.sound, soundPack: s.soundPack === "" ? "" : (s.soundPack || s.id), glb: s.glb || `/cars/${s.id}.glb`,
    soundProfile: s.soundProfile, nitro,
    cd: s.cd, area: s.area, down: s.down, wheelbase: s.wb, track: s.track, wheelR: s.wr, wheelW: s.ww,
    cgH: s.cg, front: s.fr, color: s.color, body: s.body, topSpeed: topSpeed * 3.6, accel,
    popping: !!s.pop, grip: s.grip ?? 1.15, stiff: s.stiff ?? 1.05, livery: s.livery, vclass,
  };
}

const DIMS = (L: number, W: number, H: number, clr = 0.12): BodyParams => ({
  L, W, H, clr, noseH: H * 0.45, beltH: H * 0.65, tailH: H * 0.72,
  hoodEnd: 0.34, roofStart: 0.46, roofEnd: 0.68, glassEnd: 0.82, roofH: H,
  headlight: "slit", tail: "split",
});

const seeds: Seed[] = [
  {
    id: "koenigsegg_agera",
    name: "Koenigsegg Agera RS",
    maker: "Koenigsegg",
    cat: "Hipercarros",
    hp: 1160,
    mass: 1395,
    drive: "RWD",
    rpmP: 7800,
    red: 8250,
    sound: "v8",
    soundPack: "koenigsegg_agera",
    glb: "/cars/koenigsegg_agera.glb",
    turbo: true,
    soundProfile: { pitchMul: 1.04, bassBoost: 0.72, turboFlutter: 0.90 },
    nitro: { power: 1.46, drain: 0.19, regen: 0.056, flameColor: 0x54d2ff, lightColor: 0x3ba8ff, flameLen: 1.25, flameWidth: 1.15 },
    cd: 0.30,
    area: 1.88,
    down: 2.05,
    wb: 2.542,
    track: 1.64,
    wr: 0.320,
    ww: 0.26,
    cg: 0.36,
    fr: 0.44,
    color: "#c4121d",
    pop: true,
    grip: 1.35,
    stiff: 1.22,
    body: { ...DIMS(4.294, 2.103, 1.132, 0.11), wing: true },
  },
  {
    id: "corvette_c7",
    name: "Chevrolet Corvette C7 Stingray",
    maker: "Chevrolet",
    cat: "Esportivos",
    hp: 460,
    mass: 1496,
    drive: "RWD",
    rpmP: 6000,
    red: 6600,
    sound: "v8",
    soundPack: "corvette_c7",
    glb: "/cars/corvette_c7.glb",
    turbo: false,
    soundProfile: { pitchMul: 0.90, bassBoost: 0.85, lope: 0.35 },
    nitro: { power: 1.36, drain: 0.16, regen: 0.054, flameColor: 0xff8024, lightColor: 0xff6210, flameLen: 1.08, flameWidth: 1.05 },
    cd: 0.33,
    area: 2.05,
    down: 0.38,
    wb: 2.657,
    track: 1.508,
    wr: 0.354,
    ww: 0.292,
    cg: 0.40,
    fr: 0.50,
    color: "#1652ba",
    pop: false,
    grip: 1.16,
    stiff: 1.04,
    body: { ...DIMS(4.380, 2.098, 1.234, 0.12), wing: false },
  },
  {
    id: "nissan_gtr_nismo",
    name: "Nissan GT-R R35 Nismo SE 2022",
    maker: "Nissan",
    cat: "Esportivos",
    hp: 600,
    mass: 1703,
    drive: "AWD",
    rpmP: 6800,
    red: 7200,
    sound: "v6",
    soundPack: "nissan_gtr_nismo",
    glb: "/cars/nissan_gtr_nismo.glb",
    turbo: true,
    soundProfile: { pitchMul: 1.08, bassBoost: 0.58, turboFlutter: 1.0 },
    nitro: { power: 1.42, drain: 0.175, regen: 0.058, flameColor: 0x38b6ff, lightColor: 0x229aff, flameLen: 1.18, flameWidth: 1.08 },
    cd: 0.27,
    area: 2.18,
    down: 0.95,
    wb: 2.779,
    track: 1.554,
    wr: 0.360,
    ww: 0.300,
    cg: 0.41,
    fr: 0.54,
    color: "#9ea4ad",
    pop: true,
    grip: 1.28,
    stiff: 1.14,
    body: { ...DIMS(4.672, 1.986, 1.366, 0.115), wing: true },
  },
  {
    id: "mclaren_p1",
    name: "McLaren P1 GTR",
    maker: "McLaren",
    cat: "Hipercarros",
    hp: 986,
    mass: 1395,
    drive: "RWD",
    rpmP: 7500,
    red: 8500,
    sound: "v8",
    soundPack: "mclaren_p1",
    glb: "/cars/mclaren_p1.glb",
    turbo: true,
    soundProfile: { pitchMul: 1.02, bassBoost: 0.60, turboFlutter: 0.82 },
    nitro: { power: 1.47, drain: 0.185, regen: 0.060, flameColor: 0x8e74ff, lightColor: 0x7258ff, flameLen: 1.24, flameWidth: 1.14 },
    cd: 0.34,
    area: 1.92,
    down: 2.35,
    wb: 2.603,
    track: 1.466,
    wr: 0.320,
    ww: 0.370,
    cg: 0.35,
    fr: 0.42,
    color: "#e8620c",
    pop: true,
    grip: 1.38,
    stiff: 1.26,
    body: { ...DIMS(4.583, 1.968, 1.137, 0.095), wing: true },
  },
  {
    id: "corvette_z06_c7r",
    name: "Corvette Z06 C7.R Edition",
    maker: "Chevrolet",
    cat: "Carros de Corrida",
    hp: 650,
    mass: 1540,
    drive: "RWD",
    rpmP: 6400,
    red: 6700,
    sound: "v8",
    soundPack: "corvette_z06_c7r",
    glb: "/cars/corvette_z06_c7r.glb",
    turbo: true,
    soundProfile: { pitchMul: 0.96, bassBoost: 0.78, supercharger: 0.85, lope: 0.30 },
    nitro: { power: 1.41, drain: 0.17, regen: 0.056, flameColor: 0x52c4ff, lightColor: 0x3ba8ff, flameLen: 1.14, flameWidth: 1.06 },
    cd: 0.35,
    area: 2.08,
    down: 1.25,
    wb: 2.683,
    track: 1.64,
    wr: 0.332,
    ww: 0.284,
    cg: 0.37,
    fr: 0.49,
    color: "#f2c200",
    pop: true,
    grip: 1.29,
    stiff: 1.20,
    body: { ...DIMS(4.485, 2.139, 1.201, 0.105), wing: true },
  },
  {
    id: "bugatti_chiron",
    name: "Bugatti Chiron Sport",
    maker: "Bugatti",
    cat: "Hipercarros",
    hp: 1500,
    mass: 1995,
    drive: "AWD",
    rpmP: 6700,
    red: 7100,
    sound: "w16",
    soundPack: "bugatti_chiron",
    glb: "/cars/bugatti_chiron.glb",
    turbo: true,
    soundProfile: { pitchMul: 0.88, bassBoost: 0.92, turboFlutter: 0.85 },
    nitro: { power: 1.50, drain: 0.20, regen: 0.055, flameColor: 0x3ba8ff, lightColor: 0x2692ff, flameLen: 1.35, flameWidth: 1.18 },
    cd: 0.35,
    area: 2.07,
    down: 1.65,
    wb: 2.564,
    track: 1.692,
    wr: 0.345,
    ww: 0.400,
    cg: 0.36,
    fr: 0.44,
    color: "#0b46b5",
    pop: true,
    grip: 1.36,
    stiff: 1.24,
    body: { ...DIMS(4.544, 2.172, 1.148, 0.095), wing: true },
  },
  {
    id: "corvette_zr1",
    name: "Chevrolet Corvette C7 ZR1",
    maker: "Chevrolet",
    cat: "Carros de Corrida",
    hp: 755,
    mass: 1598,
    drive: "RWD",
    rpmP: 6400,
    red: 6800,
    sound: "v8",
    soundPack: "corvette_zr1",
    glb: "/cars/corvette_zr1.glb",
    turbo: false,
    soundProfile: { pitchMul: 0.94, bassBoost: 0.82, supercharger: 0.95, lope: 0.28 },
    nitro: { power: 1.44, drain: 0.175, regen: 0.055, flameColor: 0xff8a24, lightColor: 0xff7010, flameLen: 1.22, flameWidth: 1.10 },
    cd: 0.35,
    area: 2.02,
    down: 1.42,
    wb: 2.731,
    track: 1.668,
    wr: 0.358,
    ww: 0.288,
    cg: 0.38,
    fr: 0.50,
    color: "#e8560a",
    pop: true,
    grip: 1.26,
    stiff: 1.16,
    body: { ...DIMS(4.569, 2.182, 1.272, 0.105), wing: true },
  },
  {
    id: "vaz_2101_rat",
    name: "Lada VAZ 2101 Rat Turbo",
    maker: "Lada",
    cat: "Clássicos",
    hp: 215,
    mass: 955,
    drive: "RWD",
    rpmP: 6500,
    red: 7200,
    sound: "i4",
    soundPack: "vaz_2101_rat",
    glb: "/cars/vaz_2101_rat.glb",
    turbo: true,
    gearsN: 5,
    soundProfile: { pitchMul: 1.06, bassBoost: 0.55, turboFlutter: 0.72, lope: 0.88 },
    nitro: { power: 1.52, drain: 0.16, regen: 0.068, flameColor: 0xff5a18, lightColor: 0xff4800, flameLen: 1.18, flameWidth: 1.25 },
    cd: 0.44,
    area: 1.92,
    down: 0.16,
    wb: 2.429,
    track: 1.350,
    wr: 0.258,
    ww: 0.305,
    cg: 0.47,
    fr: 0.52,
    color: "#8c5332",
    pop: true,
    grip: 1.04,
    stiff: 0.82,
    body: { ...DIMS(4.073, 1.724, 1.266, 0.155), wing: false },
  },
  {
    id: "peugeot_504",
    name: "Peugeot 504 Grupo 4 Race",
    maker: "Peugeot",
    cat: "Clássicos",
    hp: 340,
    mass: 1120,
    drive: "RWD",
    rpmP: 7000,
    red: 7600,
    sound: "i4",
    soundPack: "peugeot_504",
    glb: "/cars/peugeot_504.glb",
    turbo: false,
    gearsN: 5,
    soundProfile: { pitchMul: 1.12, bassBoost: 0.45, lope: 0.52 },
    nitro: { power: 1.38, drain: 0.155, regen: 0.062, flameColor: 0xffc63b, lightColor: 0xff9a1a, flameLen: 1.05, flameWidth: 1.02 },
    cd: 0.38,
    area: 1.98,
    down: 0.52,
    wb: 2.485,
    track: 1.432,
    wr: 0.269,
    ww: 0.246,
    cg: 0.44,
    fr: 0.52,
    color: "#f05a0e",
    pop: true,
    grip: 1.14,
    stiff: 0.96,
    body: { ...DIMS(4.486, 1.733, 1.368, 0.145), wing: true },
  },
];

export const CATALOG: CarSpec[] = seeds.map(finishSpec);
export const CATEGORIES = [
  "Hipercarros",
  "Esportivos",
  "Carros de Corrida",
  "Clássicos",
  "Carros importados",
];

// ---------------------------------------------------------------- texturas utilitárias
const texCache: Record<string, THREE.Texture> = {};
function canvasTex(key: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat = true, srgb = true) {
  if (texCache[key]) return texCache[key];
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return (texCache[key] = t);
}
export function orangePeel() {
  return canvasTex("peel", 256, 256, (c) => {
    const d = c.createImageData(256, 256);
    const h = new Float32Array(256 * 256);
    for (let i = 0; i < h.length; i++) h[i] = Math.random();
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      const g = (xx: number, yy: number) => h[((yy + 256) % 256) * 256 + ((xx + 256) % 256)];
      const dx = (g(x + 1, y) - g(x - 1, y)) * 0.35, dy = (g(x, y + 1) - g(x, y - 1)) * 0.35;
      const i = (y * 256 + x) * 4; d.data[i] = 128 + dx * 127; d.data[i + 1] = 128 + dy * 127; d.data[i + 2] = 255; d.data[i + 3] = 255;
    }
    c.putImageData(d, 0, 0);
  }, true, false);
}
export function carbonTex() {
  return canvasTex("carbon", 128, 128, (c) => {
    c.fillStyle = "#101012"; c.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const a = (x + y) % 2 === 0; const g = c.createLinearGradient(x * 8, y * 8, x * 8 + 8, y * 8 + 8);
      g.addColorStop(0, a ? "#2a2a2e" : "#08080a"); g.addColorStop(1, a ? "#0c0c0e" : "#2c2c30");
      c.fillStyle = g; c.fillRect(x * 8, y * 8, 8, 8);
    }
  });
}

// ---------------------------------------------------------------- materiais
export function makePaint(c: Custom, keepMap?: THREE.Texture | null): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({ color: c.paint, map: keepMap || null });
  m.name = "paint";
  switch (c.finish) {
    case "gloss":
      m.metalness = 0.18; m.roughness = 0.065; m.diffuseRoughness = 0.14;
      m.clearcoat = 1.0; m.clearcoatRoughness = 0.010;
      m.specularIntensity = 1.0; m.reflectivity = 1.0;
      m.envMapIntensity = 1.28;
      break;
    case "metallic":
      m.metalness = 0.36; m.roughness = 0.12; m.diffuseRoughness = 0.18;
      m.clearcoat = 1.0; m.clearcoatRoughness = 0.012;
      m.specularIntensity = 1.0; m.reflectivity = 1.0;
      m.envMapIntensity = 1.26;
      break;
    case "pearl":
      m.metalness = 0.30; m.roughness = 0.105; m.diffuseRoughness = 0.16;
      m.clearcoat = 1.0; m.clearcoatRoughness = 0.011;
      m.iridescence = 0.42; m.iridescenceIOR = 1.46; m.iridescenceThicknessRange = [200, 440];
      m.specularIntensity = 1.0; m.reflectivity = 1.0;
      m.envMapIntensity = 1.26;
      break;
    case "matte":
      m.metalness = 0.15; m.roughness = 0.64; m.diffuseRoughness = 0.68;
      m.clearcoat = 0.06; m.clearcoatRoughness = 0.34;
      m.envMapIntensity = 0.72;
      break;
    case "satin":
      m.metalness = 0.38; m.roughness = 0.28; m.diffuseRoughness = 0.34;
      m.clearcoat = 0.54; m.clearcoatRoughness = 0.11;
      m.envMapIntensity = 1.05;
      break;
  }
  m.clearcoat *= c.clearcoat;
  m.ior = 1.52;
  return m;
}
export const glassMaterial = () => new THREE.MeshPhysicalMaterial({ color: "#080e16", metalness: 0.02, roughness: 0.012, transparent: true, opacity: 0.21, ior: 1.52, reflectivity: 0.92, specularIntensity: 0.95, envMapIntensity: 1.55, clearcoat: 1.0, clearcoatRoughness: 0.012, side: THREE.DoubleSide, depthWrite: false, name: "glass" });

// ---------------------------------------------------------------- modelo
export interface WheelNode { pos: THREE.Vector3; steer: THREE.Group; spin: THREE.Group; blurDisc?: THREE.Mesh; r: number; front: boolean; left: boolean; w: number }
export interface PanelRef {
  name: "fl" | "fr" | "rl" | "rr" | "hood" | "trunk";
  pivot: THREE.Group;
  side: number;
  axis: "y" | "x" | "fly";
  maxAngle: number;
  angle: number;
  target: number;
  open: boolean;
  jammed: boolean;
  detached?: boolean;
  bent: number;
  zonePos: THREE.Vector3;
}
export interface CarModel {
  root: THREE.Group; wheels: WheelNode[]; steerWheel?: THREE.Object3D; steerAxis: THREE.Vector3;
  eye: THREE.Vector3; hood: THREE.Vector3; hasInterior: boolean; length: number; width: number; height: number;
  headMats: THREE.MeshStandardMaterial[]; tailMats: THREE.MeshStandardMaterial[]; paintMats: THREE.Material[]; glassMats: THREE.Material[];
  wipers: THREE.Object3D[]; exhaust: THREE.Vector3[]; headPos: THREE.Vector3[]; tailPos: THREE.Vector3[];
  cluster?: { ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture }; doors: THREE.Object3D[]; panels?: PanelRef[];
  interiorObjs: THREE.Object3D[]; archTravel?: number; damageCtrl?: any; headFlares?: THREE.Sprite[];
  underglow?: THREE.Mesh; contactShadow?: THREE.Mesh; exhaustFlames?: THREE.Mesh[]; exhaustGlow?: THREE.Sprite[]; exhaustMat?: THREE.ShaderMaterial; exhaustLight?: THREE.PointLight; wheelbase: number; track: number; wheelR: number; hoodCam: boolean; driver?: THREE.Object3D;
  dispose(): void;
}
export function emptyModel(root: THREE.Group, sharedGeo = false): CarModel {
  const mats = new Set<THREE.Material>();
  root.traverse((o: any) => {
    if (o.isMesh) {
      if (Array.isArray(o.material)) o.material.forEach((m: THREE.Material) => m && mats.add(m));
      else if (o.material) mats.add(o.material);
    }
  });
  return {
    root, wheels: [], steerAxis: new THREE.Vector3(0, 0.35, 1).normalize(), eye: new THREE.Vector3(-0.33, 0.92, 0),
    hood: new THREE.Vector3(0, 0.9, -1), hasInterior: true, length: 4.3, width: 1.9, height: 1.2,
    headMats: [], tailMats: [], paintMats: [], glassMats: [], wipers: [], exhaust: [], headPos: [], tailPos: [],
    doors: [], interiorObjs: [], wheelbase: 2.5, track: 1.55, wheelR: 0.32, hoodCam: false,
    dispose() {
      root.traverse((o: any) => {
        if (!sharedGeo && o.geometry) o.geometry.dispose();
        if (o.isMesh) {
          if (Array.isArray(o.material)) o.material.forEach((m: THREE.Material) => m?.dispose?.());
          else o.material?.dispose?.();
        }
      });
      mats.forEach((m) => m.dispose?.());
    },
  };
}

export function drawCluster(m: CarModel, speed: number, rpm01: number, gear: string, unit: string, fuel: number) {
  if (!m.cluster) return;
  const { ctx, tex } = m.cluster;
  ctx.fillStyle = "#05070a"; ctx.fillRect(0, 0, 256, 128);
  const dial = (cx: number, r: number, v: number, col: string) => {
    ctx.strokeStyle = "#222a33"; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(cx, 70, r, Math.PI * 0.8, Math.PI * 2.2); ctx.stroke();
    ctx.strokeStyle = col; ctx.beginPath(); ctx.arc(cx, 70, r, Math.PI * 0.8, Math.PI * (0.8 + 1.4 * clamp(v, 0, 1))); ctx.stroke();
    const a = Math.PI * (0.8 + 1.4 * clamp(v, 0, 1)); ctx.strokeStyle = "#ff4a2e"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, 70); ctx.lineTo(cx + Math.cos(a) * (r - 4), 70 + Math.sin(a) * (r - 4)); ctx.stroke();
  };
  dial(64, 48, rpm01, "#e8eef5"); dial(192, 48, speed / (unit === "mph" ? 200 : 320), "#5ad1ff");
  ctx.fillStyle = "#fff"; ctx.font = "bold 30px sans-serif"; ctx.textAlign = "center"; ctx.fillText(String(Math.round(speed)), 192, 80);
  ctx.font = "bold 36px sans-serif"; ctx.fillText(gear, 64, 82); ctx.font = "11px sans-serif"; ctx.fillStyle = "#7d8895"; ctx.fillText(unit.toUpperCase(), 192, 98); ctx.fillText("RPM", 64, 98);
  ctx.fillStyle = "#34d399"; ctx.fillRect(100, 118, 56 * clamp(fuel, 0, 1), 4);
  tex.needsUpdate = true;
}

let _glow: THREE.Texture | null = null;
export function glowTex() {
  if (_glow) return _glow;
  const cv = document.createElement("canvas"); cv.width = cv.height = 128;
  const c = cv.getContext("2d")!; const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.4, "rgba(255,255,255,0.35)"); g.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  _glow = new THREE.CanvasTexture(cv); return _glow;
}

export function getCatalogSpec(id: string) { return CATALOG.find((c) => c.id === id); }
