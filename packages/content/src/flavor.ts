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
  bard: {
    description:
      "Part musician, part heckler, all confidence. The Bard lands hits on the beat to build Inspiration, then spends it on cutting insults and rousing anthems. Hard to master, harder to shut up.",
    resource: {
      name: "Inspiration",
      text: "+1 (max 5) for every hit that lands within ±100 ms of the beat (120 BPM — watch the pulse). Tap the ability button for Mockery (2): interrupts the target's attack. Hold it for Anthem (3): +20% damage for 6 s.",
    },
    playstyle: [
      "Rhythm-based control and tricks",
      "Interrupt telegraphed attacks with Mockery",
      "Proficient: instruments and blades",
    ],
    ratings: { offense: 3, defense: 2, range: 3, mobility: 3, difficulty: 5 },
  },
  paladin: {
    description:
      "A walking cathedral in plate armor. The Paladin shrugs off hits, punishes mistakes with holy Smites, and patches itself up mid-fight with Lay on Hands. Smug about it, too.",
    resource: {
      name: "Smite & Lay on Hands",
      text: "3 Smite charges per round: tap the ability button to arm one; your next hit deals +15 damage. Hold it for Lay on Hands: heal 25 HP, once per round. A 3 m aura gives 10% damage reduction.",
    },
    playstyle: [
      "Tanky bruiser that punishes whiffs",
      "Heals once per round",
      "Proficient: medium/heavy armor, blades, shields",
    ],
    ratings: { offense: 4, defense: 5, range: 1, mobility: 1, difficulty: 2 },
  },
  rogue: {
    description:
      "Light on armor, heavy on opportunism. The Rogue counter-punches out of dodges and parries for Sneak Attacks, poisons everything it touches, and vanishes in a puff of smoke when things go wrong.",
    resource: {
      name: "Sneak Attack",
      text: "+50% damage within 1 s after a dodge or parry, or when hitting from behind. Hits poison for 6 damage over 3 s. Ability: Smoke Bomb (12 s cooldown) breaks nearby enemies' lock-on.",
    },
    playstyle: ["High-mobility counter-puncher", "Rewards dodging and flanking", "Proficient: light armor, blades"],
    ratings: { offense: 4, defense: 1, range: 1, mobility: 5, difficulty: 4 },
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
