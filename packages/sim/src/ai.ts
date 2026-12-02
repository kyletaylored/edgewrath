import { HOLD_THRESHOLD, ITEMS, RAGE } from "@edgewrath/content";
import { handItem } from "./fighter.js";
import { BTN, type InputFrame, quantizeYaw } from "./input.js";
import { angleTo } from "./math.js";
import { rand } from "./rng.js";
import { nearestFoe } from "./step.js";
import type { Fighter, Hand, SimState } from "./types.js";

export type AiMode = "dummy" | "easy" | "sparring" | "brawler";

/** AI controller state. Lives outside SimState: it only produces inputs, so the sim stays deterministic. */
export interface AiState {
  rng: number;
  mode: AiMode;
  /** Seconds until the next decision. */
  think: number;
  /** Button currently being held and for how long it should stay held. */
  holdButton: number;
  holdLeft: number;
  strafe: number;
  seq: number;
  lockSent: boolean;
  /** Toggle buttons are edge-triggered: alternate pressing and releasing. */
  pulse: number;
}

export function createAi(seed: number, mode: AiMode = "sparring"): AiState {
  return {
    rng: seed >>> 0 || 1,
    mode,
    think: 0.5,
    holdButton: 0,
    holdLeft: 0,
    strafe: 1,
    seq: 0,
    lockSent: false,
    pulse: 0,
  };
}

function preferredRange(f: Fighter): { hand: Hand; range: number } {
  let best: { hand: Hand; range: number } = { hand: 1, range: 1.4 };
  for (const h of [1, 0] as const) {
    const item = handItem(f, h);
    if (!item) continue;
    const t = item.tap;
    // Scatterguns want to be close enough for most pellets to land.
    const r =
      t.kind === "melee"
        ? t.reach + 0.6
        : t.kind === "projectile" || t.kind === "hitscan"
          ? 9
          : t.kind === "scatter"
            ? Math.min(5, t.range * 0.6)
            : 2;
    if (h === 1 || r > best.range) best = { hand: h, range: r };
    if (h === 1 && f.loadout.enemy) return best; // enemies lead with their main hand
    if (item.category === "focus" || item.category === "contraption") return { hand: h, range: r };
  }
  return best;
}

/** Produce this tick's input for fighter `me`. Mutates `ai`. */
export function aiInput(ai: AiState, state: SimState, me: number, dt: number): InputFrame {
  ai.seq++;
  const f = state.fighters[me];
  const foe = f ? nearestFoe(state, f) : undefined;
  const out: InputFrame = { seq: ai.seq, mx: 0, my: 0, yaw: 0, buttons: 0, swap: 0 };
  if (!f || !foe || state.match.phase !== "fighting" || f.hp <= 0) {
    ai.lockSent = false;
    return out;
  }

  const toFoe = angleTo(f.x, f.z, foe.x, foe.z);
  out.yaw = quantizeYaw(toFoe);

  // Lock on once per round (edge-triggered toggle).
  if (f.lockTarget < 0 && !ai.lockSent) {
    ai.pulse = 1 - ai.pulse;
    if (ai.pulse) {
      out.buttons |= BTN.LOCK;
      ai.lockSent = true;
    }
    return out;
  }

  if (ai.mode === "dummy") {
    // Stands still and blocks now and then; perfect for testing combos.
    ai.think -= dt;
    if (ai.think <= 0) {
      ai.think = 1.5 + rand(ai) * 2;
      ai.holdButton = rand(ai) < 0.35 ? BTN.BLOCK : 0;
      ai.holdLeft = 1 + rand(ai);
    }
    ai.holdLeft -= dt;
    if (ai.holdLeft > 0) out.buttons |= ai.holdButton;
    return out;
  }

  const dist = Math.hypot(foe.x - f.x, foe.z - f.z);
  const pref = preferredRange(f);
  const aggression = ai.mode === "easy" ? 0.3 : ai.mode === "brawler" ? 0.85 : 0.55;

  // Movement: close distance or kite to preferred range, with some strafing.
  if (dist > pref.range) out.my = 127;
  else if (dist < pref.range * 0.5 && pref.range > 3) out.my = -127;
  out.mx = Math.round(ai.strafe * (dist < pref.range + 2 ? 70 : 0));

  if (ai.holdLeft > 0) {
    ai.holdLeft -= dt;
    out.buttons |= ai.holdButton;
    return out;
  }
  ai.holdButton = 0;

  ai.think -= dt;
  const foeWindingUp = foe.action && foe.action.t < foe.action.windup;
  if (foeWindingUp && dist < 4 && rand(ai) < (ai.mode === "easy" ? 0.05 : ai.mode === "brawler" ? 0.08 : 0.15)) {
    // React to telegraphs.
    if (rand(ai) < 0.5) {
      ai.holdButton = BTN.BLOCK;
      ai.holdLeft = 0.5;
    } else {
      out.buttons |= BTN.DODGE;
      out.mx = ai.strafe * 127;
      out.my = 0;
    }
    return out;
  }

  if (ai.think > 0) return out;
  ai.think = ai.mode === "easy" ? 0.75 + rand(ai) * 0.8 : 0.35 + rand(ai) * 0.6;
  if (rand(ai) < 0.2) ai.strafe = -ai.strafe;

  // Class abilities. Tap = press for one tick; hold = keep the button down past the hold threshold.
  const cls = f.loadout.cls;
  const holdAbility = () => {
    ai.holdButton = BTN.ABILITY;
    ai.holdLeft = HOLD_THRESHOLD + 0.05;
    out.buttons |= BTN.ABILITY;
    return out;
  };
  if (cls === "bard" && f.insp >= 3 && rand(ai) < 0.35) return holdAbility();
  if (cls === "bard" && f.insp >= 2 && foe.action && foe.action.t < foe.action.windup && dist < 10 && rand(ai) < 0.6) {
    out.buttons |= BTN.ABILITY;
    return out;
  }
  if (cls === "paladin" && f.hp < f.maxHp * 0.45 && !f.layUsed) return holdAbility();
  if (cls === "paladin" && f.smite > 0 && !f.smiteArmed && dist < 3 && rand(ai) < 0.5) {
    out.buttons |= BTN.ABILITY;
    return out;
  }
  if (cls === "rogue" && f.smokeCd <= 0 && f.hp < f.maxHp * 0.5 && rand(ai) < 0.3) {
    out.buttons |= BTN.ABILITY;
    return out;
  }
  if (f.loadout.cls === "barbarian" && f.rage >= RAGE.max) {
    out.buttons |= BTN.ABILITY;
    return out;
  }
  if (f.loadout.cls === "sorcerer" && f.metamagic === "none" && f.sp >= 4 && rand(ai) < 0.3) {
    out.buttons |= BTN.ABILITY;
    return out;
  }

  if (dist <= pref.range + 0.3 && rand(ai) < aggression && !f.action && f.stamina > 15) {
    // Occasionally use the other hand if it holds something (e.g. the dragon's fire breath).
    const other: Hand = pref.hand === 0 ? 1 : 0;
    const hand: Hand =
      handItem(f, other) && handItem(f, other) !== handItem(f, pref.hand) && rand(ai) < 0.25 ? other : pref.hand;
    const btn = hand === 0 ? BTN.LEFT : BTN.RIGHT;
    const item = handItem(f, hand);
    const heavy = rand(ai) < 0.3 && item !== null && ITEMS[item.id].hold.kind !== "fan";
    ai.holdButton = btn;
    ai.holdLeft = heavy ? HOLD_THRESHOLD + 0.05 : dt * 1.5;
    out.buttons |= btn;
  }
  return out;
}
