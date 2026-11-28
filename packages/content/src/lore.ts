/**
 * World background for the field guide (/docs). The guide reads everything else (classes, items, blessings,
 * enemies, numbers) straight from the content tables, so only prose that has no other home lives here.
 */

export const WORLD = {
  title: "The Wrathdome",
  intro: [
    "Every realm has its disputes: who owns the bridge, who insulted whose mother, who ate the last honey cake. Most realms settle them with courts. This one built a colosseum.",
    "The Wrathdome sits where three kingdoms meet and none of them will admit to paying for it. Its sand has been raked by the same grumbling groundskeeper for forty years. Its stands hold a crowd that has seen everything and still gasps at a natural 20.",
    "Adventurers come for gold, glory and the Dice: a pair of enormous bone d20s mounted above the gates, said to decide every swing. Scholars insist the dice are decorative. Every fighter who has rolled a 1 in front of ten thousand people disagrees.",
  ],
  sections: [
    {
      title: "The Dice",
      text: "Every hit rolls a d20. A natural 20 is a critical hit and lands for double. A natural 1 is a fumble: purely cosmetic, deeply embarrassing, never a penalty. The crowd knows the difference and will tell you about it.",
    },
    {
      title: "Contraptions",
      text: "Pistols, scatterguns and long guns arrived with the gnomes, who deny everything. Contraptions are classless: anyone can use one, nobody is trained in one, and they all run out of ammunition at the worst possible moment.",
    },
    {
      title: "The Horde",
      text: "Between bouts the management releases whatever is in the cellar: unionized skeletons, goblins on commission, and on very bad days a dragon. Survive the waves and the crowd throws blessings, some of which help.",
    },
    {
      title: "The Shop",
      text: "Gear comes in metal tiers from Iron to Starmetal. The shopkeeper sells Iron and Steel every day and a rotating handful of rarer pieces. Mythic gear is forged from boss drops and cannot be bought, only earned and then shown off.",
    },
  ],
} as const;
