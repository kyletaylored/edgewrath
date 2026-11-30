// One line-icon set for the whole UI: lucide where it has the object, hand-drawn on the same 24-unit grid
// (1.5 stroke, round caps) where it doesn't. Icons inherit `currentColor`, so they take their text role.

import {
  ArrowRight,
  Axe,
  Bomb,
  Bone,
  Brain,
  Bug,
  Castle,
  Check,
  CircleHelp,
  Coffee,
  Coins,
  Cookie,
  Copy,
  Crosshair,
  Dices,
  Droplet,
  ExternalLink,
  Flame,
  Gem,
  Guitar,
  Hammer,
  Hand,
  type IconNode,
  Info,
  Keyboard,
  Lock,
  LogOut,
  Plus,
  Shield,
  Shirt,
  Skull,
  Snowflake,
  Star,
  Store,
  Sword,
  Swords,
  UserCog,
  UserRound,
  Volume2,
  VolumeX,
  Wand,
  X,
  Zap,
} from "lucide";

type Node = IconNode;
const p = (...d: string[]): Node => d.map((x) => ["path", { d: x }]);

/** Hand-drawn glyphs for things lucide doesn't carry. */
const CUSTOM: Record<string, Node> = {
  dagger: p("M18.5 3.5 20.5 3.5 20.5 5.5 12 14 10 12Z", "M7.5 11.5l5 5", "M9.75 14.25 5 19", "M3.5 20.5l1.5-1.5"),
  greataxe: p(
    "M4 20 15.5 8.5",
    "M14 4.5c2.6-.4 5.1 2.1 4.7 4.7l1.8 1.8c1-3.9-2.6-7.5-6.5-6.5z",
    "M13 5.5 18.5 11",
    "M11 6.5c-.4 2.6 2.1 5.1 4.7 4.7",
  ),
  pistol: p("M3 8h15l1.5-1.5H21V11h-6l-1.5 2.5H10L8.5 19H5l1.5-6.5L3 11Z", "M11 11v2.5"),
  // Flared scattergun: stock, short barrel opening into a bell.
  blunderbuss: p("M2 15.5 6 14h7l5-3.5h3.5v6H18l-5-2H9l-1.5 3.5H4Z", "M10 14v2"),
  // Crank repeater: a bundle of barrels, a drum and a crank handle.
  repeater: p("M3 15h3l1-2h11v4H7l-1-2", "M7 11.5h11", "M18 11.5h3", "M18 15h3", "M10 17v3", "M10 20h2.5"),
  // Flamethrower: a fuel tank, a hose and a nozzle with a lick of flame.
  flamethrower: p(
    "M3 10h5v7H3Z",
    "M8 13.5h4l1-1.5h4",
    "M17 12c1.5-.5 2.5-2 2.5-3.5 1 1 1.5 2.5 1.5 3.5a2.5 2.5 0 0 1-4 2",
  ),
  // Long gun: thin barrel the width of the grid, a small stock.
  arquebus: p("M2 14.5 5 13h17v2H9.5L8 18H4.5L5.5 15Z", "M12 13v-1.5", "M20 13v-1"),
  bow: p("M5 3c9 .5 15.5 7 16 16", "M5 3 21 19", "M3 21l9.5-9.5", "M3 18v3h3"),
  club: p("M4 20l4.5-4.5", "M8.5 15.5 16 8a3.5 3.5 0 0 1 5 5l-7.5 7.5a2 2 0 0 1-2.8 0l-2.2-2.2a2 2 0 0 1 0-2.8Z"),
  cleaver: p("M9 4h10a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H9Z", "M9 9H3", "M16.5 7h.01"),
  fang: p("M4 5h16", "M5 5l2.5 8L10 5", "M14 5l2.5 8L19 5", "M10 5l2 4 2-4"),
  briefs: p("M4 7h16l-1 4c-2.6 0-4.4 2-5 6h-4c-.6-4-2.4-6-5-6Z"),
  vest: p("M8 3 4 6v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V6l-4-3-4 4Z", "M12 7v14", "M8 12h1.5", "M14.5 12H16"),
  cuirass: p(
    "M6 4c2 1 4 1.5 6 1.5S16 5 18 4l2 3-1 6c0 4-3 7-7 8-4-1-7-4-7-8L4 7Z",
    "M12 5.5V21",
    "M8 10c1.3.7 2.6 1 4 1s2.7-.3 4-1",
  ),
  smoke: p("M4 15a4 4 0 0 1 4-4 5 5 0 0 1 9.6-1A3.5 3.5 0 1 1 18 17H7a3 3 0 0 1-3-2", "M6 20h8", "M16 20h2"),
};

const LUCIDE: Record<string, Node> = {
  bomb: Bomb,
  brain: Brain,
  bug: Bug,
  castle: Castle,
  coffee: Coffee,
  cookie: Cookie,
  droplet: Droplet,
  snowflake: Snowflake,
  zap: Zap,
  arrowRight: ArrowRight,
  axe: Axe,
  bone: Bone,
  check: Check,
  coins: Coins,
  crosshair: Crosshair,
  dice: Dices,
  flame: Flame,
  gem: Gem,
  lute: Guitar,
  hammer: Hammer,
  hand: Hand,
  keyboard: Keyboard,
  lock: Lock,
  plus: Plus,
  shield: Shield,
  shirt: Shirt,
  skull: Skull,
  star: Star,
  store: Store,
  sword: Sword,
  swords: Swords,
  volumeOn: Volume2,
  volumeOff: VolumeX,
  wand: Wand,
  help: CircleHelp,
  copy: Copy,
  external: ExternalLink,
  info: Info,
  logOut: LogOut,
  user: UserRound,
  userCog: UserCog,
  close: X,
};

export type IconName = keyof typeof LUCIDE | keyof typeof CUSTOM;

const cache = new Map<string, string>();

/** Inline SVG markup for an icon, sized by CSS (`.ico` is 1em by default). */
export function icon(name: IconName, cls = ""): string {
  const key = `${name}|${cls}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const node = LUCIDE[name] ?? CUSTOM[name] ?? [];
  const body = node
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .filter(([k]) => k !== "key")
        .map(([k, v]) => `${k}="${v}"`)
        .join(" ");
      return `<${tag} ${a}/>`;
    })
    .join("");
  const svg = `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  cache.set(key, svg);
  return svg;
}
