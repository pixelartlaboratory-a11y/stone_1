import type { RockSpec } from "./rock";
import type { FrameSpec } from "./frame";

export interface LevelCfg {
  id: number;
  rock: RockSpec;
  frame: FrameSpec;
  /** strike radius on the z=0 plane (world units) */
  radius: number;
  time: number;
  /** score needed for 1, 2, 3 stars */
  stars: [number, number, number];
}

export const HOLD_MS = 1500;

export const LEVELS: LevelCfg[] = [
  {
    id: 1,
    rock: { seed: 7, radii: [1.06, 0.82, 0.46], bump: 0.06, facets: 8 },
    frame: { L: 1.5, W: 0.98, m: 1.0, tilt: 0 },
    radius: 0.3,
    time: 60,
    stars: [35, 55, 70],
  },
  {
    id: 2,
    rock: { seed: 23, radii: [1.1, 0.8, 0.54], bump: 0.075, facets: 9 },
    frame: { L: 1.72, W: 0.92, m: 1.45, tilt: 14 },
    radius: 0.25,
    time: 60,
    stars: [35, 55, 70],
  },
  {
    id: 3,
    rock: { seed: 61, radii: [1.12, 0.8, 0.6], bump: 0.09, facets: 10 },
    frame: { L: 1.9, W: 0.82, m: 2.1, tilt: -24 },
    radius: 0.2,
    time: 60,
    stars: [35, 52, 66],
  },
];

export function starsFor(score: number, cfg: LevelCfg) {
  return score >= cfg.stars[2] ? 3 : score >= cfg.stars[1] ? 2 : score >= cfg.stars[0] ? 1 : 0;
}
