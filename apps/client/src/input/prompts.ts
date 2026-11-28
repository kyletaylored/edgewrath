import type { Device } from "./InputManager.js";

export type PromptAction =
  | "move"
  | "camera"
  | "left"
  | "right"
  | "block"
  | "ability"
  | "dodge"
  | "lock"
  | "swap"
  | "pause";

const PROMPTS: Record<Device, Record<PromptAction, string>> = {
  kbm: {
    move: "WASD",
    camera: "Mouse",
    left: "LMB",
    right: "RMB",
    block: "Q",
    ability: "E",
    dodge: "Space",
    lock: "Tab / MMB",
    swap: "1–4",
    pause: "Esc",
  },
  xbox: {
    move: "LS",
    camera: "RS",
    left: "LT",
    right: "RT",
    block: "LB",
    ability: "RB",
    dodge: "B",
    lock: "R3",
    swap: "D-pad",
    pause: "Menu",
  },
  playstation: {
    move: "L-stick",
    camera: "R-stick",
    left: "L2",
    right: "R2",
    block: "L1",
    ability: "R1",
    dodge: "○",
    lock: "R3",
    swap: "D-pad",
    pause: "Options",
  },
};

export function prompt(device: Device, action: PromptAction): string {
  return PROMPTS[device][action];
}
