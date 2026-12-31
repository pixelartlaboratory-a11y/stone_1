export function mulberry32(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded 3D value noise, output in [-1, 1]. */
export class Noise3 {
  private perm = new Uint8Array(512);
  private vals = new Float32Array(256);

  constructor(seed: number) {
    const r = mulberry32(seed);
    const p: number[] = [];
    for (let i = 0; i < 256; i++) {
      p.push(i);
      this.vals[i] = r() * 2 - 1;
    }
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  private h(x: number, y: number, z: number) {
    const P = this.perm;
    return this.vals[P[P[P[x & 255] + (y & 255)] + (z & 255)]];
  }

  noise(x: number, y: number, z: number) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    let fx = x - xi;
    let fy = y - yi;
    let fz = z - zi;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    fz = fz * fz * (3 - 2 * fz);
    const a = this.h(xi, yi, zi);
    const b = this.h(xi + 1, yi, zi);
    const c = this.h(xi, yi + 1, zi);
    const d = this.h(xi + 1, yi + 1, zi);
    const e = this.h(xi, yi, zi + 1);
    const f = this.h(xi + 1, yi, zi + 1);
    const g = this.h(xi, yi + 1, zi + 1);
    const hh = this.h(xi + 1, yi + 1, zi + 1);
    const x1 = a + (b - a) * fx;
    const x2 = c + (d - c) * fx;
    const x3 = e + (f - e) * fx;
    const x4 = g + (hh - g) * fx;
    const y1 = x1 + (x2 - x1) * fy;
    const y2 = x3 + (x4 - x3) * fy;
    return y1 + (y2 - y1) * fz;
  }

  fbm(x: number, y: number, z: number, oct = 4) {
    let amp = 0.5;
    let f = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < oct; i++) {
      sum += amp * this.noise(x * f, y * f, z * f);
      norm += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return sum / norm;
  }
}
