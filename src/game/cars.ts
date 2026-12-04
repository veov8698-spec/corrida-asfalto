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
    /off.?road|suv|4x4|rally|truck|pickup|jeep|thar|ram/.test(cLower + " " + nLower) || (s.drive === "AWD" && s.body.H > 1.48 && s.wr > 0.36) ? "offroad"
    : /gt2|f1|corrida|nascar/.test(cLower + " " + nLower) ? "gt"
    : /hiper/.test(cLower) ? "hyper"
    : /cl[aá]ssic|1965|1970|countach|cobra/.test(cLower + " " + nLower) ? "classic"
    : /sedan|rs5|m5|cayman|charger|camry|fusion/.test(cLower + " " + nLower) ? "sedan"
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
    id: "lamborghini_aventador",
    name: "Lamborghini Aventador LP700-4",
    maker: "Lamborghini",
    cat: "Hipercarros",
    hp: 700, mass: 1575, drive: "AWD", rpmP: 8250, red: 8500, sound: "v12",
    soundPack: "lamborghini_aventador", glb: "/cars/lamborghini_aventador.glb", turbo: false,
    soundProfile: { pitchMul: 1.02, bassBoost: 0.72 },
    nitro: { power: 1.44, drain: 0.175, regen: 0.056, flameColor: 0x38b6ff, lightColor: 0x229aff, flameLen: 1.24, flameWidth: 1.12 },
    cd: 0.33, area: 1.98, down: 1.25, wb: 2.70, track: 1.72, wr: 0.36, ww: 0.33, cg: 0.37, fr: 0.43,
    color: "#ff5a0a", pop: true, grip: 1.30, stiff: 1.18,
    body: { ...DIMS(4.78, 2.03, 1.136, 0.11), wing: true },
  },
  {
    id: "lamborghini_aventador_cop",
    name: "Lamborghini Aventador Polizia LP700-4",
    maker: "Lamborghini",
    cat: "Hipercarros",
    hp: 740, mass: 1610, drive: "AWD", rpmP: 8250, red: 8600, sound: "v12",
    soundPack: "lamborghini_aventador", glb: "/cars/lamborghini_aventador_cop.glb", turbo: false, livery: true,
    soundProfile: { pitchMul: 1.04, bassBoost: 0.74 },
    nitro: { power: 1.46, drain: 0.17, regen: 0.06, flameColor: 0x38b6ff, lightColor: 0x229aff, flameLen: 1.24, flameWidth: 1.12 },
    cd: 0.34, area: 2.02, down: 1.32, wb: 2.70, track: 1.72, wr: 0.36, ww: 0.33, cg: 0.37, fr: 0.44,
    color: "#ffffff", pop: true, grip: 1.32, stiff: 1.20,
    body: { ...DIMS(4.78, 2.03, 1.22, 0.11), wing: true },
  },
  {
    id: "ferrari_laferrari",
    name: "Ferrari LaFerrari",
    maker: "Ferrari",
    cat: "Hipercarros",
    hp: 963, mass: 1365, drive: "RWD", rpmP: 9000, red: 9250, sound: "v12",
    soundPack: "ferrari_laferrari", glb: "/cars/ferrari_laferrari.glb", turbo: false,
    soundProfile: { pitchMul: 1.06, bassBoost: 0.68 },
    nitro: { power: 1.48, drain: 0.18, regen: 0.058, flameColor: 0xff7020, lightColor: 0xff5210, flameLen: 1.26, flameWidth: 1.12 },
    cd: 0.31, area: 1.94, down: 1.85, wb: 2.65, track: 1.66, wr: 0.36, ww: 0.34, cg: 0.35, fr: 0.42,
    color: "#d40e12", pop: true, grip: 1.36, stiff: 1.24,
    body: { ...DIMS(4.70, 1.99, 1.116, 0.105), wing: true },
  },
  {
    id: "mclaren_p1",
    name: "McLaren P1",
    maker: "McLaren",
    cat: "Hipercarros",
    hp: 916, mass: 1450, drive: "RWD", rpmP: 7500, red: 8500, sound: "v8",
    soundPack: "mclaren_p1", glb: "/cars/mclaren_p1.glb", turbo: true,
    soundProfile: { pitchMul: 1.02, bassBoost: 0.62, turboFlutter: 0.86 },
    nitro: { power: 1.47, drain: 0.18, regen: 0.058, flameColor: 0x62b8ff, lightColor: 0x3b9eff, flameLen: 1.24, flameWidth: 1.12 },
    cd: 0.34, area: 1.92, down: 2.05, wb: 2.67, track: 1.66, wr: 0.35, ww: 0.32, cg: 0.35, fr: 0.43,
    color: "#f2660a", pop: true, grip: 1.36, stiff: 1.24,
    body: { ...DIMS(4.59, 1.95, 1.188, 0.10), wing: true },
  },
  {
    id: "lamborghini_sesto",
    name: "Lamborghini Sesto Elemento",
    maker: "Lamborghini",
    cat: "Hipercarros",
    hp: 570, mass: 999, drive: "AWD", rpmP: 8000, red: 8500, sound: "v10",
    soundPack: "lamborghini_sesto", glb: "/cars/lamborghini_sesto.glb", turbo: false,
    soundProfile: { pitchMul: 1.05, bassBoost: 0.64 },
    nitro: { power: 1.45, drain: 0.17, regen: 0.058, flameColor: 0x4dc4ff, lightColor: 0x2ea8ff, flameLen: 1.20, flameWidth: 1.08 },
    cd: 0.32, area: 1.88, down: 1.55, wb: 2.56, track: 1.64, wr: 0.34, ww: 0.29, cg: 0.35, fr: 0.43,
    color: "#22262c", pop: true, grip: 1.34, stiff: 1.22,
    body: { ...DIMS(4.38, 1.90, 1.13, 0.10), wing: true },
  },
  {
    id: "audi_rs5",
    name: "Audi RS5 Coupé 2011",
    maker: "Audi",
    cat: "Esportivos",
    hp: 450, mass: 1725, drive: "AWD", rpmP: 8250, red: 8500, sound: "v8",
    soundPack: "audi_rs5", glb: "/cars/audi_rs5.glb", turbo: false,
    soundProfile: { pitchMul: 1.02, bassBoost: 0.72 },
    cd: 0.32, area: 2.18, down: 0.42, wb: 2.75, track: 1.60, wr: 0.322, ww: 0.24, cg: 0.43, fr: 0.54,
    color: "#b82028", pop: true, grip: 1.22, stiff: 1.08,
    body: { ...DIMS(4.65, 1.96, 1.37, 0.12), wing: true },
  },
  {
    id: "bmw_m5_f10",
    name: "BMW M5 F10 2012",
    maker: "BMW",
    cat: "Esportivos",
    hp: 560, mass: 1870, drive: "RWD", rpmP: 6500, red: 7200, sound: "v8",
    soundPack: "audi_rs5", glb: "/cars/bmw_m5_f10.glb", turbo: true,
    soundProfile: { pitchMul: 0.94, bassBoost: 0.80, turboFlutter: 0.55 },
    cd: 0.33, area: 2.28, down: 0.32, wb: 2.96, track: 1.62, wr: 0.34, ww: 0.27, cg: 0.45, fr: 0.52,
    color: "#1a4da8", pop: true, grip: 1.18, stiff: 1.04,
    body: { ...DIMS(4.91, 1.98, 1.46, 0.125), wing: true },
  },
  {
    id: "porsche_cayman_r",
    name: "Porsche Cayman R 2012",
    maker: "Porsche",
    cat: "Esportivos",
    hp: 330, mass: 1295, drive: "RWD", rpmP: 7400, red: 7800, sound: "flat6",
    soundPack: "porsche_cayman_r", glb: "/cars/porsche_cayman_r.glb", turbo: false,
    soundProfile: { pitchMul: 1.04, bassBoost: 0.52 },
    cd: 0.29, area: 1.96, down: 0.58, wb: 2.415, track: 1.54, wr: 0.33, ww: 0.25, cg: 0.39, fr: 0.46,
    color: "#52b81a", pop: true, grip: 1.25, stiff: 1.12,
    body: { ...DIMS(4.35, 1.88, 1.28, 0.115), wing: true },
  },
  {
    id: "dodge_viper",
    name: "SRT Viper GTS",
    maker: "Dodge",
    cat: "Esportivos",
    hp: 645, mass: 1521, drive: "RWD", rpmP: 6200, red: 6500, sound: "v10",
    soundPack: "dodge_viper", glb: "/cars/dodge_viper.glb", turbo: false,
    soundProfile: { pitchMul: 0.92, bassBoost: 0.88, lope: 0.32 },
    cd: 0.36, area: 2.04, down: 0.68, wb: 2.51, track: 1.62, wr: 0.34, ww: 0.32, cg: 0.38, fr: 0.49,
    color: "#c81818", pop: true, grip: 1.24, stiff: 1.14,
    body: { ...DIMS(4.46, 1.94, 1.25, 0.11), wing: true },
  },
  {
    id: "dodge_challenger_15",
    name: "Dodge Challenger SRT Hellcat 2015",
    maker: "Dodge",
    cat: "Muscle & Clássicos",
    hp: 707, mass: 2018, drive: "RWD", rpmP: 6000, red: 6500, sound: "v8",
    soundPack: "dodge_challenger_15", glb: "/cars/dodge_challenger_15.glb", turbo: false,
    soundProfile: { pitchMul: 0.90, bassBoost: 0.92, supercharger: 0.96, lope: 0.38 },
    cd: 0.37, area: 2.38, down: 0.28, wb: 2.95, track: 1.62, wr: 0.374, ww: 0.27, cg: 0.47, fr: 0.56,
    color: "#1e2228", pop: true, grip: 1.15, stiff: 1.02,
    body: { ...DIMS(5.02, 2.15, 1.49, 0.13), wing: true },
  },
  {
    id: "dodge_charger_srt8",
    name: "Dodge Charger SRT8",
    maker: "Dodge",
    cat: "Muscle & Clássicos",
    hp: 470, mass: 1980, drive: "RWD", rpmP: 6000, red: 6400, sound: "v8",
    soundPack: "dodge_charger_12", glb: "/cars/dodge_charger_srt8.glb", turbo: false,
    soundProfile: { pitchMul: 0.92, bassBoost: 0.85, lope: 0.30 },
    cd: 0.34, area: 2.34, down: 0.24, wb: 3.05, track: 1.63, wr: 0.36, ww: 0.26, cg: 0.46, fr: 0.55,
    color: "#2a3038", pop: false, grip: 1.14, stiff: 1.00,
    body: { ...DIMS(5.06, 1.98, 1.48, 0.13), wing: true },
  },
  {
    id: "dodge_charger_12",
    name: "Dodge Charger R/T 2012",
    maker: "Dodge",
    cat: "Muscle & Clássicos",
    hp: 370, mass: 1925, drive: "RWD", rpmP: 5400, red: 6000, sound: "v8",
    soundPack: "dodge_charger_12", glb: "/cars/dodge_charger_12.glb", turbo: false,
    soundProfile: { pitchMul: 0.94, bassBoost: 0.82, lope: 0.26 },
    cd: 0.33, area: 2.32, down: 0.22, wb: 3.05, track: 1.62, wr: 0.35, ww: 0.25, cg: 0.46, fr: 0.55,
    color: "#cbd2dc", pop: false, grip: 1.13, stiff: 0.98,
    body: { ...DIMS(5.08, 1.96, 1.48, 0.13), wing: true },
  },
  {
    id: "dodge_charger_70_fnf",
    name: "Dodge Charger R/T 1970 Supercharged",
    maker: "Dodge",
    cat: "Muscle & Clássicos",
    hp: 900, mass: 1680, drive: "RWD", rpmP: 6200, red: 7000, sound: "v8",
    soundPack: "dodge_charger_70_fnf", glb: "/cars/dodge_charger_70_fnf.glb", turbo: false, gearsN: 5,
    soundProfile: { pitchMul: 0.86, bassBoost: 0.98, supercharger: 1.0, lope: 0.78 },
    cd: 0.42, area: 2.25, down: 0.24, wb: 2.97, track: 1.56, wr: 0.36, ww: 0.29, cg: 0.46, fr: 0.56,
    color: "#121418", pop: true, grip: 1.12, stiff: 0.94,
    body: { ...DIMS(5.28, 1.96, 1.38, 0.145), wing: true },
  },
  {
    id: "dodge_challenger_70",
    name: "Dodge Challenger R/T 1970",
    maker: "Dodge",
    cat: "Muscle & Clássicos",
    hp: 425, mass: 1640, drive: "RWD", rpmP: 5600, red: 6400, sound: "v8",
    soundPack: "dodge_challenger_70", glb: "/cars/dodge_challenger_70.glb", turbo: false, gearsN: 5,
    soundProfile: { pitchMul: 0.88, bassBoost: 0.92, lope: 0.68 },
    cd: 0.40, area: 2.18, down: 0.18, wb: 2.79, track: 1.56, wr: 0.34, ww: 0.26, cg: 0.45, fr: 0.56,
    color: "#ea5b12", pop: true, grip: 1.11, stiff: 0.92,
    body: { ...DIMS(4.86, 1.93, 1.32, 0.14), wing: false },
  },
  {
    id: "shelby_cobra_427",
    name: "Shelby Cobra 427 S/C 1965",
    maker: "Shelby",
    cat: "Muscle & Clássicos",
    hp: 485, mass: 1068, drive: "RWD", rpmP: 6500, red: 7000, sound: "v8",
    soundPack: "shelby_cobra_427", glb: "/cars/shelby_cobra_427.glb", turbo: false, gearsN: 5,
    soundProfile: { pitchMul: 0.92, bassBoost: 0.88, lope: 0.72 },
    cd: 0.44, area: 1.82, down: 0.14, wb: 2.286, track: 1.47, wr: 0.338, ww: 0.25, cg: 0.39, fr: 0.49,
    color: "#154ea8", pop: true, grip: 1.16, stiff: 0.96,
    body: { ...DIMS(4.02, 1.76, 1.23, 0.135), wing: false },
  },
  {
    id: "lamborghini_countach",
    name: "Lamborghini Countach QV 1988",
    maker: "Lamborghini",
    cat: "Muscle & Clássicos",
    hp: 455, mass: 1490, drive: "RWD", rpmP: 7000, red: 7500, sound: "v12",
    soundPack: "lamborghini_countach", glb: "/cars/lamborghini_countach.glb", turbo: false, gearsN: 5,
    soundProfile: { pitchMul: 0.98, bassBoost: 0.78, lope: 0.35 },
    cd: 0.38, area: 1.96, down: 0.45, wb: 2.45, track: 1.60, wr: 0.34, ww: 0.28, cg: 0.38, fr: 0.43,
    color: "#e61919", pop: true, grip: 1.19, stiff: 1.06,
    body: { ...DIMS(4.20, 2.00, 1.07, 0.115), wing: true },
  },
  {
    id: "chevy_camaro_18",
    name: "Chevrolet Camaro ZL1 NASCAR 2018",
    maker: "Chevrolet",
    cat: "Carros de Corrida",
    hp: 750, mass: 1497, drive: "RWD", rpmP: 8500, red: 9000, sound: "v8",
    soundPack: "dodge_challenger_15", glb: "/cars/chevy_camaro_18.glb", turbo: false, gearsN: 5, livery: true,
    soundProfile: { pitchMul: 1.04, bassBoost: 0.82, lope: 0.45 },
    cd: 0.32, area: 2.10, down: 1.45, wb: 2.79, track: 1.56, wr: 0.345, ww: 0.29, cg: 0.38, fr: 0.51,
    color: "#ffffff", pop: true, grip: 1.32, stiff: 1.22,
    body: { ...DIMS(4.85, 1.90, 1.32, 0.10), wing: true },
  },
  {
    id: "toyota_camry_18",
    name: "Toyota Camry NASCAR 2018",
    maker: "Toyota",
    cat: "Carros de Corrida",
    hp: 750, mass: 1497, drive: "RWD", rpmP: 8500, red: 9000, sound: "v8",
    soundPack: "dodge_challenger_15", glb: "/cars/toyota_camry_18.glb", turbo: false, gearsN: 5, livery: true,
    soundProfile: { pitchMul: 1.06, bassBoost: 0.80, lope: 0.42 },
    cd: 0.32, area: 2.10, down: 1.45, wb: 2.79, track: 1.56, wr: 0.345, ww: 0.29, cg: 0.38, fr: 0.51,
    color: "#ffffff", pop: true, grip: 1.32, stiff: 1.22,
    body: { ...DIMS(4.88, 1.90, 1.32, 0.10), wing: true },
  },
  {
    id: "ford_fusion_18",
    name: "Ford Fusion NASCAR 2018",
    maker: "Ford",
    cat: "Carros de Corrida",
    hp: 750, mass: 1497, drive: "RWD", rpmP: 8500, red: 9000, sound: "v8",
    soundPack: "dodge_challenger_15", glb: "/cars/ford_fusion_18.glb", turbo: false, gearsN: 5, livery: true,
    soundProfile: { pitchMul: 1.02, bassBoost: 0.84, lope: 0.44 },
    cd: 0.32, area: 2.10, down: 1.45, wb: 2.79, track: 1.56, wr: 0.345, ww: 0.29, cg: 0.38, fr: 0.51,
    color: "#ffffff", pop: true, grip: 1.32, stiff: 1.22,
    body: { ...DIMS(4.87, 1.90, 1.32, 0.10), wing: true },
  },
  {
    id: "dodge_ram_srt10",
    name: "Dodge Ram SRT-10",
    maker: "Dodge",
    cat: "Picapes & 4x4",
    hp: 500, mass: 2330, drive: "RWD", rpmP: 5600, red: 6000, sound: "v10",
    soundPack: "dodge_ram_srt10", glb: "/cars/dodge_ram_srt10.glb", turbo: false, gearsN: 6,
    soundProfile: { pitchMul: 0.88, bassBoost: 0.90 },
    cd: 0.44, area: 3.12, down: 0.15, wb: 3.06, track: 1.75, wr: 0.40, ww: 0.30, cg: 0.56, fr: 0.57,
    color: "#9a1a1a", pop: true, grip: 1.08, stiff: 0.95,
    body: { ...DIMS(5.22, 2.10, 1.75, 0.18), wing: true },
  },
  {
    id: "dodge_ram_1500",
    name: "Dodge Ram 1500 4x4",
    maker: "Dodge",
    cat: "Picapes & 4x4",
    hp: 395, mass: 2450, drive: "AWD", rpmP: 5600, red: 6000, sound: "v8",
    soundPack: "dodge_ram_1500", glb: "/cars/dodge_ram_1500.glb", turbo: false, gearsN: 6,
    soundProfile: { pitchMul: 0.86, bassBoost: 0.88 },
    cd: 0.46, area: 3.25, down: 0.12, wb: 3.30, track: 1.78, wr: 0.42, ww: 0.28, cg: 0.59, fr: 0.57,
    color: "#1e3a5f", pop: false, grip: 1.06, stiff: 0.92,
    body: { ...DIMS(5.45, 2.14, 1.86, 0.22), wing: false },
  },
  {
    id: "dodge_ram_3500",
    name: "Dodge Ram 3500 Heavy Duty Cummins",
    maker: "Dodge",
    cat: "Picapes & 4x4",
    hp: 385, mass: 3150, drive: "AWD", rpmP: 3200, red: 3800, sound: "v8",
    soundPack: "dodge_ram_3500", glb: "/cars/dodge_ram_3500.glb", turbo: true, gearsN: 6,
    soundProfile: { pitchMul: 0.72, bassBoost: 0.96, turboFlutter: 0.65 },
    cd: 0.49, area: 3.65, down: 0.10, wb: 3.78, track: 1.88, wr: 0.44, ww: 0.30, cg: 0.62, fr: 0.58,
    color: "#d4d8de", pop: false, grip: 1.05, stiff: 0.96,
    body: { ...DIMS(6.10, 2.28, 1.98, 0.24), wing: false },
  },
];

export const CATALOG: CarSpec[] = seeds.map(finishSpec);
export const CATEGORIES = [
  "Hipercarros",
  "Esportivos",
  "Muscle & Clássicos",
  "Carros de Corrida",
  "Picapes & 4x4",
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
export const glassMaterial = () => new THREE.MeshPhysicalMaterial({ color: "#060b12", metalness: 0.02, roughness: 0.010, transparent: true, opacity: 0.22, ior: 1.54, reflectivity: 1.0, specularIntensity: 1.0, envMapIntensity: 2.08, clearcoat: 1.0, clearcoatRoughness: 0.010, side: THREE.DoubleSide, depthWrite: false, name: "glass" });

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
  const c = cv.getContext("2d")!;
  const img = c.createImageData(128, 128);
  const d = img.data;
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const dx = (x - 63.5) / 63.5;
      const dy = (y - 63.5) / 63.5;
      const r = Math.hypot(dx, dy);
      let a = 0;
      if (r < 0.88) {
        const core = Math.exp(-r * r * 36.0);
        const halo = Math.pow(Math.max(0, 1 - r / 0.88), 3.6) * 0.42;
        const streak = Math.exp(-Math.abs(dy) * 18.0) * Math.pow(Math.max(0, 1 - Math.abs(dx) / 0.88), 2.4) * 0.28;
        a = Math.min(1, core + halo + streak);
      }
      const p = (y * 128 + x) * 4;
      d[p] = 255; d[p + 1] = 255; d[p + 2] = 255; d[p + 3] = Math.round(a * 255);
    }
  }
  c.putImageData(img, 0, 0);
  _glow = new THREE.CanvasTexture(cv);
  return _glow;
}

export function getCatalogSpec(id: string) { return CATALOG.find((c) => c.id === id); }
