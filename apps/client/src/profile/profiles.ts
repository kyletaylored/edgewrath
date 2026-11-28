import { type ArmorChoice, CLASSES, type ClassId, type HandSet } from "@edgewrath/content";
import type { FighterLoadout } from "@edgewrath/sim";

/**
 * Local character saves (pre-M3). Five slots per PRD §2. Moves to D1 with accounts in M3;
 * until then wins/losses here are cosmetic and never feed rewards.
 */
export interface CharacterProfile {
  id: string;
  name: string;
  cls: ClassId;
  armor: ArmorChoice;
  sets: HandSet[];
  createdAt: number;
  lastPlayed: number;
  wins: number;
  losses: number;
}

export const MAX_SLOTS = 5;
const KEY = "edgewrath.characters.v1";
const LAST = "edgewrath.lastCharacter";

export function listProfiles(): CharacterProfile[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as CharacterProfile[]) : [];
    return list.filter((p) => p && p.cls in CLASSES).sort((a, b) => b.lastPlayed - a.lastPlayed);
  } catch {
    return [];
  }
}

function writeAll(list: CharacterProfile[]): void {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function saveProfile(p: CharacterProfile): void {
  const list = listProfiles().filter((x) => x.id !== p.id);
  list.push(p);
  writeAll(list.slice(0, MAX_SLOTS));
  localStorage.setItem(LAST, p.id);
}

export function deleteProfile(id: string): void {
  writeAll(listProfiles().filter((p) => p.id !== id));
}

export function lastProfile(): CharacterProfile | null {
  const id = localStorage.getItem(LAST);
  const list = listProfiles();
  return list.find((p) => p.id === id) ?? list[0] ?? null;
}

export function newProfile(cls: ClassId, name: string): CharacterProfile {
  const now = Date.now();
  return {
    id: `c-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    name,
    cls,
    armor: CLASSES[cls].defaultArmor,
    sets: CLASSES[cls].defaultSets.map((s) => [s[0], s[1]] as const),
    createdAt: now,
    lastPlayed: now,
    wins: 0,
    losses: 0,
  };
}

export function loadoutOf(p: Pick<CharacterProfile, "cls" | "armor" | "sets">): FighterLoadout {
  return { cls: p.cls, armor: p.armor, sets: p.sets.map((s) => [s[0], s[1]] as const) };
}
