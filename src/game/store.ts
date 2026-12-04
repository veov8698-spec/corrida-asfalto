import { useSyncExternalStore } from "react";

export type Quality = "low" | "medium" | "high" | "ultra" | "cinematic";
export type WeatherId = "clear" | "cloudy" | "drizzle" | "rain" | "heavy" | "storm" | "thunder" | "fog" | "passing" | "random";
export type TimeId = "cycle" | "dawn" | "morning" | "noon" | "afternoon" | "golden" | "sunset" | "twilight" | "night";
export type Mode = "quick" | "championship" | "timetrial" | "free" | "drift" | "explore";
export type VisualPresetId = "solar" | "gta4" | "cinematic" | "natural" | "noir" | "custom";

export interface VisualFxConfig {
  filmGrain: number;
  coldGrading: number;
  saturation: number;
  contrast: number;
  bloomStrength: number;
  cloudyDiffuse: number;
  aoIntensity: number;
  motionBlurStrength: number;
  fogDensity: number;
  wetReflections: number;
  softShadows: number;
  adaptiveExposure: number;
  sunIntensity: number;
  sunTemp: number;
  godRays: number;
  volumetricDensity: number;
  lensFlare: number;
  cloudShadows: number;
  giIntensity: number;
}

export const VISUAL_PRESETS: Record<Exclude<VisualPresetId, "custom">, VisualFxConfig> = {
  solar: {
    filmGrain: 0.14,
    coldGrading: 0.18,
    saturation: 1.08,
    contrast: 1.12,
    bloomStrength: 0.88,
    cloudyDiffuse: 0.0,
    aoIntensity: 0.78,
    motionBlurStrength: 0.80,
    fogDensity: 0.82,
    wetReflections: 0.18,
    softShadows: 1.05,
    adaptiveExposure: 0.72,
    sunIntensity: 1.24,
    sunTemp: 0.08,
    godRays: 0.95,
    volumetricDensity: 0.78,
    lensFlare: 0.95,
    cloudShadows: 0.92,
    giIntensity: 0.98,
  },
  gta4: {
    filmGrain: 0.36,
    coldGrading: 0.80,
    saturation: 0.72,
    contrast: 1.12,
    bloomStrength: 0.75,
    cloudyDiffuse: 0.78,
    aoIntensity: 0.74,
    motionBlurStrength: 0.78,
    fogDensity: 1.48,
    wetReflections: 0.52,
    softShadows: 1.25,
    adaptiveExposure: 0.82,
    sunIntensity: 0.88,
    sunTemp: -0.22,
    godRays: 0.45,
    volumetricDensity: 0.65,
    lensFlare: 0.35,
    cloudShadows: 0.72,
    giIntensity: 1.0,
  },
  cinematic: {
    filmGrain: 0.22,
    coldGrading: 0.14,
    saturation: 1.06,
    contrast: 1.06,
    bloomStrength: 0.82,
    cloudyDiffuse: 0.10,
    aoIntensity: 0.65,
    motionBlurStrength: 0.88,
    fogDensity: 0.92,
    wetReflections: 0.0,
    softShadows: 1.0,
    adaptiveExposure: 0.65,
    sunIntensity: 1.10,
    sunTemp: 0.16,
    godRays: 0.88,
    volumetricDensity: 0.75,
    lensFlare: 0.85,
    cloudShadows: 0.80,
    giIntensity: 1.05,
  },
  natural: {
    filmGrain: 0.06,
    coldGrading: 0.0,
    saturation: 1.0,
    contrast: 1.0,
    bloomStrength: 0.55,
    cloudyDiffuse: 0.0,
    aoIntensity: 0.54,
    motionBlurStrength: 0.55,
    fogDensity: 1.0,
    wetReflections: 0.0,
    softShadows: 1.0,
    adaptiveExposure: 0.50,
    sunIntensity: 1.0,
    sunTemp: 0.0,
    godRays: 0.55,
    volumetricDensity: 0.48,
    lensFlare: 0.60,
    cloudShadows: 0.70,
    giIntensity: 1.0,
  },
  noir: {
    filmGrain: 0.48,
    coldGrading: 0.95,
    saturation: 0.56,
    contrast: 1.18,
    bloomStrength: 0.85,
    cloudyDiffuse: 0.92,
    aoIntensity: 0.85,
    motionBlurStrength: 0.50,
    fogDensity: 1.85,
    wetReflections: 0.78,
    softShadows: 1.40,
    adaptiveExposure: 0.90,
    sunIntensity: 0.78,
    sunTemp: -0.45,
    godRays: 0.50,
    volumetricDensity: 0.90,
    lensFlare: 0.30,
    cloudShadows: 0.85,
    giIntensity: 0.95,
  },
};

export const VISUAL_PRESET_LABEL: Record<VisualPresetId, string> = {
  solar: "Solar Cinematográfico",
  gta4: "GTA IV · Urbano 2008",
  cinematic: "Cinematográfico",
  natural: "Realismo Neutro",
  noir: "Outono Cinzento",
  custom: "Personalizado",
};

export interface Settings {
  quality: Quality; res: number; texQ: number; shadows: number; reflections: number; rt: boolean; gi: boolean;
  veg: number; viewDist: number; bloom: boolean; motionBlur: boolean; dof: boolean; fps: number; dynRes: boolean;
  visualPreset: VisualPresetId; visualFx: VisualFxConfig;
  input: "keyboard" | "gamepad" | "wheel"; mobileStyle: "wheel" | "arrows"; tilt: boolean; sens: number; tiltSens: number;
  deadzone: number; vibration: boolean; ctrlOpacity: number;
  vEngine: number; vMusic: number; vAmbient: number; vFx: number; vUi: number;
  difficulty: 0 | 1 | 2; assist: number; abs: boolean; tcs: boolean; esc: boolean; camera: number; auto: boolean; unit: "kmh" | "mph";
}

export interface Custom {
  paint: string; finish: "gloss" | "metallic" | "pearl" | "matte" | "satin"; clearcoat: number; pearl: string;
  wheelStyle: number; wheelColor: string; wheelSize: number; tire: "street" | "sport" | "offroad" | "slick"; caliper: string;
  ride: number; spoiler: number; bumper: number; hood: number; sticker: number; stickerColor: string;
  number: string; showNumber: boolean; lights: "white" | "xenon" | "amber" | "ice"; underglow: string; interior: string;
}

export interface ImportedMeta {
  id: string; name: string; maker: string; files: string[]; ext: string;
  flip: boolean; mass: number; hp: number; drive: "RWD" | "FWD" | "AWD"; cat: string;
  report: { parts: Record<string, number>; wheels: number; hasInterior: boolean; hasSteering: boolean; glass: number; lights: number; notes: string[] };
  manual: { wheelRadius?: number; scale?: number; eyeY?: number };
}

export interface Profile { name: string; level: number; xp: number; credits: number; wins: number; races: number; bestLaps: Record<string, number>; champ: Record<string, number> }

export interface State {
  settings: Settings;
  selectedCar: string;
  customs: Record<string, Custom>;
  imported: ImportedMeta[];
  removed: string[];
  track: string; weather: WeatherId; time: TimeId; laps: number; mode: Mode; aiCount: number;
  profile: Profile;
}

export const QUALITY_PRESETS: Record<Quality, Partial<Settings>> = {
  low: { res: 0.6, texQ: 0, shadows: 0, reflections: 0, rt: false, gi: false, veg: 0.3, viewDist: 0.5, bloom: false, motionBlur: false, dof: false, dynRes: true },
  medium: { res: 0.8, texQ: 1, shadows: 1, reflections: 1, rt: false, gi: false, veg: 0.55, viewDist: 0.75, bloom: true, motionBlur: true, dof: false, dynRes: true },
  high: { res: 1, texQ: 2, shadows: 2, reflections: 2, rt: false, gi: true, veg: 0.8, viewDist: 1, bloom: true, motionBlur: true, dof: false, dynRes: true },
  ultra: { res: 1, texQ: 3, shadows: 3, reflections: 3, rt: true, gi: true, veg: 1, viewDist: 1.25, bloom: true, motionBlur: true, dof: true, dynRes: false },
  cinematic: { res: 1.25, texQ: 3, shadows: 3, reflections: 3, rt: true, gi: true, veg: 1, viewDist: 1.5, bloom: true, motionBlur: true, dof: true, dynRes: false },
};

const isMobile = typeof navigator !== "undefined" && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

export const defaultCustom = (paint = "#c4121d"): Custom => ({
  paint, finish: "metallic", clearcoat: 1, pearl: "#ff4d58", wheelStyle: 0, wheelColor: "#1d2026", wheelSize: 0, tire: "sport",
  caliper: "#e11d48", ride: 0, spoiler: 0, bumper: 0, hood: 0, sticker: 0, stickerColor: "#ffffff", number: "01", showNumber: false,
  lights: "white", underglow: "", interior: "#1b1b1f",
});

const defaults = (): State => ({
  settings: {
    quality: isMobile ? "medium" : "high", ...(QUALITY_PRESETS[isMobile ? "medium" : "high"] as any),
    visualPreset: "solar", visualFx: { ...VISUAL_PRESETS.solar },
    fps: 60, input: "keyboard", mobileStyle: "wheel", tilt: false, sens: 0.6, tiltSens: 0.6, deadzone: 0.06, vibration: true, ctrlOpacity: 0.55,
    vEngine: 0.8, vMusic: 0.4, vAmbient: 0.6, vFx: 0.8, vUi: 0.6,
    difficulty: 1, assist: 0.5, abs: true, tcs: true, esc: true, camera: 0, auto: true, unit: "kmh",
  } as Settings,
  selectedCar: "lamborghini_aventador", customs: {}, imported: [], removed: [],
  track: "texas", weather: "clear", time: "golden", laps: 3, mode: "free", aiCount: 3,
  profile: { name: "PILOTO", level: 1, xp: 0, credits: 25000, wins: 0, races: 0, bestLaps: {}, champ: {} },
});

const CAR_IDS = new Set([
  "lamborghini_aventador",
  "lamborghini_aventador_cop",
  "ferrari_laferrari",
  "mclaren_p1",
  "lamborghini_sesto",
  "audi_rs5",
  "bmw_m5_f10",
  "porsche_cayman_r",
  "dodge_viper",
  "dodge_challenger_15",
  "dodge_charger_srt8",
  "dodge_charger_12",
  "dodge_charger_70_fnf",
  "dodge_challenger_70",
  "shelby_cobra_427",
  "lamborghini_countach",
  "chevy_camaro_18",
  "toyota_camry_18",
  "ford_fusion_18",
  "dodge_ram_srt10",
  "dodge_ram_1500",
  "dodge_ram_3500",
]);
const KEY = "apex-roam-save-v1";
function load(): State {
  const d = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const merged: State = { ...d, ...p, settings: { ...d.settings, ...p.settings }, profile: { ...d.profile, ...p.profile } };
      const vp: VisualPresetId = (merged.settings.visualPreset && (merged.settings.visualPreset === "custom" || VISUAL_PRESETS[merged.settings.visualPreset])) ? merged.settings.visualPreset : "solar";
      const baseVfx = VISUAL_PRESETS[vp === "custom" ? "solar" : vp];
      merged.settings.visualPreset = vp;
      merged.settings.visualFx = { ...baseVfx, ...(p.settings?.visualFx || {}) };
      merged.removed = Array.isArray(merged.removed) ? merged.removed.filter((id) => CAR_IDS.has(id)) : [];
      if (merged.removed.length >= CAR_IDS.size) merged.removed = [];
      const hasImported = Array.isArray(merged.imported) && merged.imported.some((m: any) => m?.id === merged.selectedCar);
      if (!hasImported && (!CAR_IDS.has(merged.selectedCar) || merged.removed.includes(merged.selectedCar))) {
        merged.selectedCar = [...CAR_IDS].find((id) => !merged.removed.includes(id)) || "lamborghini_aventador";
      }
      merged.track = "texas";
      if (!p.texasReadyV1 || !p.atardecerV1 || !p.solarCinematicV1) {
        merged.mode = "free";
        merged.time = "golden";
        merged.weather = "clear";
        merged.settings.visualPreset = "solar";
        merged.settings.visualFx = { ...VISUAL_PRESETS.solar };
        (merged as any).texasReadyV1 = true;
        (merged as any).atardecerV1 = true;
        (merged as any).gta4FxV1 = true;
        (merged as any).solarCinematicV1 = true;
      }
      return merged;
    }
  } catch { /* ignore */ }
  return d;
}

let state: State = load();
const subs = new Set<() => void>();
let saveT: any = 0;
export const getState = () => state;
export function setState(p: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof p === "function" ? p(state) : p) };
  clearTimeout(saveT);
  saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* quota */ } }, 200);
  subs.forEach((f) => f());
}
export const setSettings = (p: Partial<Settings>) => setState((s) => ({ settings: { ...s.settings, ...p } }));
export const setQuality = (q: Quality) => setSettings({ quality: q, ...(QUALITY_PRESETS[q] as any) });
export const setVisualPreset = (id: Exclude<VisualPresetId, "custom">) =>
  setSettings({ visualPreset: id, visualFx: { ...VISUAL_PRESETS[id] } });
export const setVisualFx = (patch: Partial<VisualFxConfig>) =>
  setState((s) => ({
    settings: {
      ...s.settings,
      visualPreset: "custom",
      visualFx: { ...s.settings.visualFx, ...patch },
    },
  }));
export const setCustom = (carId: string, p: Partial<Custom>) =>
  setState((s) => ({ customs: { ...s.customs, [carId]: { ...(s.customs[carId] || defaultCustom()), ...p } } }));
export function subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

// ---------- IndexedDB para carros importados ----------
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open("apex-roam", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("cars");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function idbPut(key: string, val: any) {
  const d = await db();
  return new Promise<void>((res, rej) => { const t = d.transaction("cars", "readwrite"); t.objectStore("cars").put(val, key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}
export async function idbGet(key: string): Promise<any> {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction("cars").objectStore("cars").get(key); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); });
}
export async function idbDel(key: string) {
  const d = await db();
  return new Promise<void>((res) => { const t = d.transaction("cars", "readwrite"); t.objectStore("cars").delete(key); t.oncomplete = () => res(); });
}
