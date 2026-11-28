import type { Engine } from "@babylonjs/core";

export type Quality = "high" | "low";

/**
 * Render quality. Software WebGL (SwiftShader, llvmpipe: machines and CI runners without a GPU) gets "low":
 * no glow, no shadows, no crowd, half-resolution rendering. The sim advances from the render loop with a 0.1 s cap
 * per frame, so a 1–5 fps renderer would otherwise run the whole game in slow motion. `?quality=low|high`
 * overrides the detection.
 */
export function detectQuality(engine: Engine): Quality {
  const forced = new URLSearchParams(location.search).get("quality");
  if (forced === "low" || forced === "high") return forced;
  const renderer = engine.getGlInfo().renderer ?? "";
  return /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(renderer) ? "low" : "high";
}
