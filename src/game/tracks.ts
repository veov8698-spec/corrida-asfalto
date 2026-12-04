import type { TimeId, WeatherId } from "./store";

export type Theme = "forest" | "desert" | "alpine" | "coast" | "sakura" | "nordic" | "tropical" | "canyon" | "europe" | "city";
export interface TrackDef {
  id: string; name: string; sub: string; theme: Theme; seed: number; rx: number; rz: number; wob: number; hair: number; freq: number; n: number;
  width: number; weather: WeatherId; time: TimeId; desc: string[]; waterY: number | null; snowLine: number | null; smooth: number; grade: number;
  surface: "grass" | "sand" | "snow" | "dirt" | "rock"; accent: string; fog: number; temp: number; km: number; elev: string; difficulty: number;
}

export const TRACKS: TrackDef[] = [
  {
    id: "texas",
    name: "Texas Open World",
    sub: "Deserto do Texas · Mundo Aberto 24 × 14 km",
    theme: "desert",
    seed: 77,
    rx: 4200,
    rz: 2600,
    wob: 0.16,
    hair: 0.06,
    freq: 5,
    n: 32,
    width: 13,
    weather: "clear",
    time: "afternoon",
    waterY: 0,
    snowLine: null,
    smooth: 180,
    grade: 0.065,
    surface: "sand",
    accent: "#f59e0b",
    fog: 0.45,
    temp: 35,
    km: 336,
    elev: "0–1180 m",
    difficulty: 3,
    desc: [
      "Território contínuo de 24 km × 14 km com desertos, serras, cânions, dunas, cidades e litoral",
      "Residência particular com garagem dupla aberta e pátio externo ao lado da rodovia",
      "Rodovias interestaduais, pontes de concreto, postos de combustível e estradas rurais",
    ],
  },
];

export const getTrack = (id: string) => TRACKS.find((t) => t.id === id) || TRACKS[0];
