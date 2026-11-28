import type { ClassId } from "./classes.js";

/** Flavor text for d20 popups and the round announcer. */
export const CRIT_LINES = ["NAT 20!", "CRITICAL!", "The dice gods smile!", "Roll for damage. Twice."];
export const FUMBLE_LINES = ["Nat 1...", "Oops.", "Slipped on a grape.", "Whiffed it (stylishly)."];
export const ROUND_WIN_LINES = ["Flawless-ish victory.", "Somebody call a cleric.", "Respectfully: git gud."];
export const PARRY_LINES = ["PARRIED!", "Denied.", "Not today."];

/** Character-creation copy for each class. Ratings are 1–5, for display only. */
export const CLASS_LORE: Record<
  ClassId,
  {
    description: string;
    resource: { name: string; text: string };
    playstyle: string[];
    ratings: { offense: number; defense: number; range: number; mobility: number; difficulty: number };
  }
> = {
  barbarian: {
    description:
      'Raised by wolves, then by a slightly nicer pack of wolves. The Barbarian solves problems by hitting them, and treats "armor" as a personal insult. Gets angrier — and much more dangerous — the longer a fight goes.',
    resource: {
      name: "Rage",
      text: "Builds from dealing and taking damage. When full, press the ability button: 8 s of +25% damage and 20% damage reduction, but no blocking.",
    },
    playstyle: [
      "Up-close brawler with big comeback potential",
      "Unarmored defense: no armor = 15% damage reduction",
      "Proficient: axes, swords, greataxes, shields",
    ],
    ratings: { offense: 5, defense: 3, range: 1, mobility: 3, difficulty: 2 },
  },
  sorcerer: {
    description:
      "Magic runs in the family, along with a strong sense of superiority. The Sorcerer pelts foes from a safe distance and bends spells with metamagic, but folds like a lawn chair when anyone gets close.",
    resource: {
      name: "Sorcery Points",
      text: "Start each round with 3 (max 6), +1 every 5 s. Cycle metamagic with the ability button: Quicken (1), Twin (2) or Empower (2) — applied to your next staff spell.",
    },
    playstyle: [
      "Ranged kiter: bolts and beams from 25 m",
      "Fragile up close — keep moving",
      "Proficient: staffs and foci",
    ],
    ratings: { offense: 4, defense: 1, range: 5, mobility: 4, difficulty: 4 },
  },
};

const NAME_FIRST = [
  "Grog",
  "Bev",
  "Sir Reginald",
  "Thundra",
  "Pip",
  "Morg",
  "Doris",
  "Kevin",
  "Zanzibar",
  "Ulfa",
  "Barnaby",
  "Hex",
];
const NAME_TITLE = [
  "the Mildly Concerned",
  "Who Skipped Leg Day",
  "of the Overdue Library Book",
  "the Moderately Feared",
  "Breaker of Furniture",
  "the Unreasonably Tall",
  "Who Read the Manual",
  "the Twice Divorced",
  "Shouter of Facts",
  "the Lukewarm",
];

export function randomName(rand: () => number = Math.random): string {
  const a = NAME_FIRST[Math.floor(rand() * NAME_FIRST.length)] ?? "Grog";
  const b = NAME_TITLE[Math.floor(rand() * NAME_TITLE.length)] ?? "the Lukewarm";
  return `${a} ${b}`;
}
