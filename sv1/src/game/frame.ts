export const MASK_RES = 192;
export const MASK_HALF = 1.7;
export const MASK_CELL = (MASK_HALF * 2) / MASK_RES;

// scoring tuning
export const OVER_W = 1.0;
export const UNDER_W = 1.6;
export const SCORE_K = 1.15;

export interface FrameSpec {
  L: number;
  W: number;
  m: number;
  tilt: number;
  ox?: number;
  oy?: number;
}

/** Hand-axe / drop outline: pointed tip up, round butt down. World units on the z=0 plane. */
export function dropShape(spec: FrameSpec, n = 200): [number, number][] {
  const raw: [number, number][] = [];
  let maxX = 0;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = Math.sin(t) * Math.pow(Math.sin(t / 2), spec.m);
    const y = Math.cos(t);
    maxX = Math.max(maxX, Math.abs(x));
    raw.push([x, y]);
  }
  const a = (spec.tilt * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  // centre of mass (slightly towards the butt) so rotation feels balanced
  const pts = raw.map(([x, y]): [number, number] => {
    const px = (x / maxX) * (spec.W / 2);
    const py = y * (spec.L / 2);
    return [px * ca - py * sa + (spec.ox ?? 0), px * sa + py * ca + (spec.oy ?? 0)];
  });
  return pts;
}

export function rasterPolygon(pts: [number, number][], out?: Uint8Array): Uint8Array {
  const res = MASK_RES;
  const mask = out ?? new Uint8Array(res * res);
  mask.fill(0);
  const xs: number[] = [];
  for (let j = 0; j < res; j++) {
    const y = -MASK_HALF + (j + 0.5) * MASK_CELL;
    xs.length = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (a[1] <= y !== b[1] <= y) {
        xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let s = 0; s + 1 < xs.length; s += 2) {
      const i0 = Math.max(0, Math.ceil((xs[s] + MASK_HALF) / MASK_CELL - 0.5));
      const i1 = Math.min(res - 1, Math.floor((xs[s + 1] + MASK_HALF) / MASK_CELL - 0.5));
      for (let i = i0; i <= i1; i++) mask[j * res + i] = 1;
    }
  }
  return mask;
}

let projBuf = new Float32Array(0);

/**
 * Rasterise the silhouette of the rock as seen by the camera into `out`
 * (z=0 plane coordinates, y up). m = row-major 3x3 local->world.
 */
export function rasterMesh(
  positions: Float32Array,
  indices: Uint32Array,
  m: ArrayLike<number>,
  D: number,
  tx: number,
  ty: number,
  out: Uint8Array
) {
  const res = MASK_RES;
  out.fill(0);
  const nv = positions.length / 3;
  if (projBuf.length < nv * 2) projBuf = new Float32Array(nv * 2);
  const g = projBuf;
  const inv = 1 / MASK_CELL;
  for (let i = 0; i < nv; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const wx = m[0] * x + m[1] * y + m[2] * z + tx;
    const wy = m[3] * x + m[4] * y + m[5] * z + ty;
    const wz = m[6] * x + m[7] * y + m[8] * z;
    const s = D / (D - wz);
    g[i * 2] = (wx * s + MASK_HALF) * inv;
    g[i * 2 + 1] = (wy * s + MASK_HALF) * inv;
  }
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 2;
    const b = indices[t + 1] * 2;
    const c = indices[t + 2] * 2;
    const x0 = g[a];
    const y0 = g[a + 1];
    const x1 = g[b];
    const y1 = g[b + 1];
    const x2 = g[c];
    const y2 = g[c + 1];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area > -1e-7 && area < 1e-7) continue;
    const minx = Math.max(0, Math.floor(Math.min(x0, x1, x2) - 0.5));
    const maxx = Math.min(res - 1, Math.ceil(Math.max(x0, x1, x2) - 0.5));
    const miny = Math.max(0, Math.floor(Math.min(y0, y1, y2) - 0.5));
    const maxy = Math.min(res - 1, Math.ceil(Math.max(y0, y1, y2) - 0.5));
    const tol = Math.abs(area) * 1e-5;
    const pos = area > 0;
    for (let j = miny; j <= maxy; j++) {
      const py = j + 0.5;
      for (let i = minx; i <= maxx; i++) {
        const px = i + 0.5;
        const w0 = (x1 - px) * (y2 - py) - (x2 - px) * (y1 - py);
        const w1 = (x2 - px) * (y0 - py) - (x0 - px) * (y2 - py);
        const w2 = (x0 - px) * (y1 - py) - (x1 - px) * (y0 - py);
        if (pos ? w0 >= -tol && w1 >= -tol && w2 >= -tol : w0 <= tol && w1 <= tol && w2 <= tol) {
          out[j * res + i] = 1;
        }
      }
    }
  }
}

export interface Eval {
  over: number;
  under: number;
  area: number;
  score: number;
}

export function evaluate(S: Uint8Array, F: Uint8Array, frameArea?: number): Eval {
  let over = 0;
  let under = 0;
  let fa = 0;
  for (let i = 0; i < S.length; i++) {
    const s = S[i];
    const f = F[i];
    if (f) fa++;
    if (s && !f) over++;
    else if (f && !s) under++;
  }
  const cell = MASK_CELL * MASK_CELL;
  const A = (frameArea ?? fa * cell) || 1;
  const o = over * cell;
  const u = under * cell;
  const E = (OVER_W * o + UNDER_W * u) / A;
  return { over: o, under: u, area: A, score: 100 * Math.exp(-SCORE_K * E) };
}

/** how many silhouette cells lie inside a screen-space disc (z=0 plane coords) */
export function coverInDisc(S: Uint8Array, cx: number, cy: number, r: number) {
  const res = MASK_RES;
  const i0 = Math.max(0, Math.floor((cx - r + MASK_HALF) / MASK_CELL));
  const i1 = Math.min(res - 1, Math.ceil((cx + r + MASK_HALF) / MASK_CELL));
  const j0 = Math.max(0, Math.floor((cy - r + MASK_HALF) / MASK_CELL));
  const j1 = Math.min(res - 1, Math.ceil((cy + r + MASK_HALF) / MASK_CELL));
  let n = 0;
  const r2 = r * r;
  for (let j = j0; j <= j1; j++) {
    const y = -MASK_HALF + (j + 0.5) * MASK_CELL - cy;
    for (let i = i0; i <= i1; i++) {
      const x = -MASK_HALF + (i + 0.5) * MASK_CELL - cx;
      if (x * x + y * y <= r2 && S[j * res + i]) n++;
    }
  }
  return n;
}
