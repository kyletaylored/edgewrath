/**
 * One tick of input for one fighter. Quantized so the client's prediction and the
 * server see exactly the same numbers.
 */
export interface InputFrame {
  seq: number;
  /** Camera-relative move, -127..127 (mx = right, my = forward). */
  mx: number;
  my: number;
  /** Camera yaw quantized to 0..65535 over a full turn. */
  yaw: number;
  /** Bitmask of held buttons, see BTN. */
  buttons: number;
  /** Held quick-swap digit 1-4, or 0. */
  swap: number;
}

export const BTN = {
  LEFT: 1,
  RIGHT: 2,
  BLOCK: 4,
  ABILITY: 8,
  DODGE: 16,
  LOCK: 32,
  TAUNT: 64,
  /** Camera-facing aim: the fighter turns to the camera's yaw (players set this; the AI doesn't). */
  AIM: 128,
} as const;

export const NEUTRAL_INPUT: Readonly<InputFrame> = Object.freeze({
  seq: 0,
  mx: 0,
  my: 0,
  yaw: 0,
  buttons: 0,
  swap: 0,
});

const TAU = Math.PI * 2;

export function quantizeAxis(v: number): number {
  const c = Math.max(-1, Math.min(1, v));
  return Math.round(c * 127);
}

export function quantizeYaw(rad: number): number {
  const n = ((rad % TAU) + TAU) % TAU;
  return Math.round((n / TAU) * 65536) & 0xffff;
}

export function yawToRad(q: number): number {
  return (q / 65536) * TAU;
}

export interface RawInput {
  moveX: number;
  moveY: number;
  cameraYaw: number;
  buttons: number;
  swap: number;
}

export function makeInput(seq: number, raw: RawInput): InputFrame {
  return {
    seq,
    mx: quantizeAxis(raw.moveX),
    my: quantizeAxis(raw.moveY),
    yaw: quantizeYaw(raw.cameraYaw),
    buttons: raw.buttons | 0,
    swap: raw.swap | 0,
  };
}

export function inputsEqual(a: InputFrame, b: InputFrame): boolean {
  return a.mx === b.mx && a.my === b.my && a.yaw === b.yaw && a.buttons === b.buttons && a.swap === b.swap;
}
