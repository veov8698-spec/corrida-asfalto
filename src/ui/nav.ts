import type { GameConfig } from "../game/engine";
import type { NetSession } from "../game/net";
export type Screen = "menu" | "play" | "garage" | "tracks" | "custom" | "settings" | "profile" | "mp" | "lobby" | "race";
export interface Nav { go: (s: Screen) => void; startRace: (cfg: Partial<GameConfig>) => void; mp: NetSession | null; setMp: (s: NetSession | null) => void; screen: Screen; settingsTab: string; setSettingsTab: (t: string) => void; garageSelect: boolean; setGarageSelect: (b: boolean) => void }
