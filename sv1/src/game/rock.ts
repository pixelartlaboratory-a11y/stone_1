import { Noise3, mulberry32 } from "./noise";

export interface RockSpec {
  seed: number;
  radii: [number, number, number];
  bump: number;
  facets: number;
}

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

const s2l = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hex = (h: number): [number, number, number] => [
  s2l(((h >> 16) & 255) / 255),
  s2l(((h >> 8) & 255) / 255),
  s2l((h & 255) / 255),
];
const mix3 = (a: number[], b: number[], t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const smax = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};

// natural stone palette
const C_GREY = hex(0x8c877d);
const C_TAN = hex(0x9d8f76);
const C_DARK = hex(0x5f5a52);
const C_RUST = hex(0x9a704e);
const C_FRESH_A = hex(0xded3b8);
const C_FRESH_B = hex(0xc6b794);
const C_FRESH_C = hex(0xe9e0c9);

export const FRESH_COLOR = 0xc9bea4;
export const CORTEX_COLOR = 0x857c6c;

export class Rock {
  readonly h = 0.024;
  nx = 0;
  ny = 0;
  nz = 0;
  ox = 0;
  oy = 0;
  oz = 0;
  sdf: Float32Array;
  sdf0: Float32Array;
  private noise: Noise3;
  private cnoise: Noise3;
  private rnoise: Noise3;
  spec: RockSpec;
  prof: number[] = [];

  constructor(spec: RockSpec) {
    this.spec = spec;
    this.noise = new Noise3(spec.seed);
    this.cnoise = new Noise3(spec.seed + 101);
    this.rnoise = new Noise3(spec.seed + 303);
    const [a, b, c] = spec.radii;
    const m = 0.2 + spec.bump * 1.5;
    const h = this.h;
    this.nx = Math.ceil((2 * (a + m)) / h) + 1;
    this.ny = Math.ceil((2 * (b + m)) / h) + 1;
    this.nz = Math.ceil((2 * (c + m)) / h) + 1;
    this.ox = (-(this.nx - 1) * h) / 2;
    this.oy = (-(this.ny - 1) * h) / 2;
    this.oz = (-(this.nz - 1) * h) / 2;
    this.sdf = new Float32Array(this.nx * this.ny * this.nz);
    this.build();
    this.sdf0 = new Float32Array(this.sdf);
  }

  private build() {
    const { nx, ny, nz, h, ox, oy, oz, spec } = this;
    const [a, b, c] = spec.radii;
    const r = mulberry32(spec.seed * 7 + 3);
    const planes: number[][] = [];
    for (let i = 0; i < spec.facets; i++) {
      let x = r() * 2 - 1;
      let y = r() * 2 - 1;
      let z = r() * 2 - 1;
      const l = Math.hypot(x, y, z) || 1;
      x /= l;
      y /= l;
      z /= l;
      const support = Math.sqrt(a * a * x * x + b * b * y * y + c * c * z * z);
      planes.push([x, y, z, support * (0.82 + r() * 0.12)]);
    }
    const n = this.noise;
    let idx = 0;
    for (let k = 0; k < nz; k++) {
      const z = oz + k * h;
      for (let j = 0; j < ny; j++) {
        const y = oy + j * h;
        for (let i = 0; i < nx; i++) {
          const x = ox + i * h;
          const qx = x / a;
          const qy = y / b;
          const qz = z / c;
          const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz);
          const k1 = Math.sqrt((qx / a) ** 2 + (qy / b) ** 2 + (qz / c) ** 2);
          let d = k1 > 1e-6 ? (k0 * (k0 - 1)) / k1 : -Math.min(a, b, c);
          if (d < 0.5) {
            d += spec.bump * n.fbm(x * 1.15, y * 1.15, z * 1.15, 3) * 1.6;
            d += spec.bump * 0.28 * n.fbm(x * 3.4 + 9, y * 3.4, z * 3.4, 2);
            if (d > -0.35) {
              for (let p = 0; p < planes.length; p++) {
                const pl = planes[p];
                d = smax(d, x * pl[0] + y * pl[1] + z * pl[2] - pl[3], 0.055);
              }
            }
          }
          this.sdf[idx++] = d;
        }
      }
    }
  }

  /** Trilinear sample of a field in local coordinates. */
  sample(f: Float32Array, x: number, y: number, z: number) {
    const { nx, ny, nz, h } = this;
    let gx = (x - this.ox) / h;
    let gy = (y - this.oy) / h;
    let gz = (z - this.oz) / h;
    gx = gx < 0 ? 0 : gx > nx - 1.001 ? nx - 1.001 : gx;
    gy = gy < 0 ? 0 : gy > ny - 1.001 ? ny - 1.001 : gy;
    gz = gz < 0 ? 0 : gz > nz - 1.001 ? nz - 1.001 : gz;
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const k = Math.floor(gz);
    const fx = gx - i;
    const fy = gy - j;
    const fz = gz - k;
    const b = i + j * nx + k * nx * ny;
    const sy = nx;
    const sz = nx * ny;
    const c00 = f[b] + (f[b + 1] - f[b]) * fx;
    const c10 = f[b + sy] + (f[b + sy + 1] - f[b + sy]) * fx;
    const c01 = f[b + sz] + (f[b + sz + 1] - f[b + sz]) * fx;
    const c11 = f[b + sz + sy] + (f[b + sz + sy + 1] - f[b + sz + sy]) * fx;
    const c0 = c00 + (c10 - c00) * fy;
    const c1 = c01 + (c11 - c01) * fy;
    return c0 + (c1 - c0) * fz;
  }

  /**
   * Remove everything inside a view-aligned cone (a cylinder in screen space).
   * m = 3x3 row-major local->world rotation. (cx,cy) / r are given on the z=0 plane.
   */
  carveCone(m: ArrayLike<number>, D: number, cx: number, cy: number, r: number, rough = 0.012) {
    const { nx, ny, nz, h, ox, oy, oz, sdf } = this;
    const hx = m[0] * h;
    const hy = m[3] * h;
    const hz = m[6] * h;
    let idx = 0;
    for (let k = 0; k < nz; k++) {
      const lz = oz + k * h;
      for (let j = 0; j < ny; j++) {
        const ly = oy + j * h;
        const wx0 = m[0] * ox + m[1] * ly + m[2] * lz;
        const wy0 = m[3] * ox + m[4] * ly + m[5] * lz;
        const wz0 = m[6] * ox + m[7] * ly + m[8] * lz;
        for (let i = 0; i < nx; i++, idx++) {
          const wx = wx0 + i * hx;
          const wy = wy0 + i * hy;
          const wz = wz0 + i * hz;
          const s = D / (D - wz);
          const ddx = wx * s - cx;
          const ddy = wy * s - cy;
          const dd = Math.sqrt(ddx * ddx + ddy * ddy) - r;
          let d = dd / s;
          if (d > 0.06) continue;
          if (d > -0.06 && rough > 0) {
            d += this.cnoise.noise((ox + i * h) * 8, ly * 8, lz * 8) * rough;
          }
          if (-d > sdf[idx]) sdf[idx] = -d;
        }
      }
    }
  }

  /** Drop any piece that is no longer attached to the main body. */
  pruneIslands(): { count: number; x: number; y: number; z: number } | null {
    const { nx, ny, nz, sdf } = this;
    const total = nx * ny * nz;
    const label = new Int32Array(total);
    const stack = new Int32Array(total);
    const sizes: number[] = [0];
    let nl = 0;
    const sy = nx;
    const sz = nx * ny;
    for (let s = 0; s < total; s++) {
      if (sdf[s] >= 0 || label[s] !== 0) continue;
      nl++;
      let sp = 0;
      stack[sp++] = s;
      label[s] = nl;
      let cnt = 0;
      while (sp > 0) {
        const v = stack[--sp];
        cnt++;
        const x = v % nx;
        const y = Math.floor(v / nx) % ny;
        const z = Math.floor(v / sz);
        if (x > 0 && sdf[v - 1] < 0 && !label[v - 1]) (label[v - 1] = nl), (stack[sp++] = v - 1);
        if (x < nx - 1 && sdf[v + 1] < 0 && !label[v + 1]) (label[v + 1] = nl), (stack[sp++] = v + 1);
        if (y > 0 && sdf[v - sy] < 0 && !label[v - sy]) (label[v - sy] = nl), (stack[sp++] = v - sy);
        if (y < ny - 1 && sdf[v + sy] < 0 && !label[v + sy]) (label[v + sy] = nl), (stack[sp++] = v + sy);
        if (z > 0 && sdf[v - sz] < 0 && !label[v - sz]) (label[v - sz] = nl), (stack[sp++] = v - sz);
        if (z < nz - 1 && sdf[v + sz] < 0 && !label[v + sz]) (label[v + sz] = nl), (stack[sp++] = v + sz);
      }
      sizes.push(cnt);
    }
    if (nl <= 1) return null;
    let best = 1;
    for (let l = 2; l <= nl; l++) if (sizes[l] > sizes[best]) best = l;
    let count = 0;
    let sx = 0;
    let sY = 0;
    let sZ = 0;
    for (let v = 0; v < total; v++) {
      const l = label[v];
      if (l !== 0 && l !== best) {
        sdf[v] = Math.abs(sdf[v]) + 0.02;
        count++;
        if (count % 7 === 0) {
          sx += v % nx;
          sY += Math.floor(v / nx) % ny;
          sZ += Math.floor(v / sz);
        }
      }
    }
    if (count === 0) return null;
    const c = Math.floor(count / 7) || 1;
    return {
      count,
      x: this.ox + (sx / c) * this.h,
      y: this.oy + (sY / c) * this.h,
      z: this.oz + (sZ / c) * this.h,
    };
  }

  private ins: Uint8Array | null = null;

  /** Surface-nets mesh with SDF normals and stone vertex colours. */
  buildMesh(): MeshData {
    const { nx, ny, nz, h, ox, oy, oz, sdf } = this;
    const T0 = performance.now();
    const cx = nx - 1;
    const cy = ny - 1;
    const cz = nz - 1;
    const sy = nx;
    const sz = nx * ny;
    if (!this.ins) this.ins = new Uint8Array(nx * ny * nz);
    const ins = this.ins;
    let i0 = nx;
    let i1 = -1;
    let j0 = ny;
    let j1 = -1;
    let k0 = nz;
    let k1 = -1;
    {
      let g = 0;
      for (let k = 0; k < nz; k++) {
        for (let j = 0; j < ny; j++) {
          let any = false;
          let first = -1;
          let last = -1;
          for (let i = 0; i < nx; i++, g++) {
            if (sdf[g] < 0) {
              ins[g] = 1;
              if (first < 0) first = i;
              last = i;
              any = true;
            } else ins[g] = 0;
          }
          if (any) {
            if (first < i0) i0 = first;
            if (last > i1) i1 = last;
            if (j < j0) j0 = j;
            if (j > j1) j1 = j;
            if (k < k0) k0 = k;
            if (k > k1) k1 = k;
          }
        }
      }
    }
    let nv = 0;
    const pos: number[] = [];
    const cellVert = new Int32Array(cx * cy * cz);
    if (i1 >= 0) {
      const ci0 = Math.max(0, i0 - 1);
      const ci1 = Math.min(cx - 1, i1);
      const cj0 = Math.max(0, j0 - 1);
      const cj1 = Math.min(cy - 1, j1);
      const ck0 = Math.max(0, k0 - 1);
      const ck1 = Math.min(cz - 1, k1);
      const v = new Float32Array(8);
      for (let k = ck0; k <= ck1; k++) {
        for (let j = cj0; j <= cj1; j++) {
          let base = ci0 + j * nx + k * sz;
          for (let i = ci0; i <= ci1; i++, base++) {
            const sum =
              ins[base] +
              ins[base + 1] +
              ins[base + sy] +
              ins[base + sy + 1] +
              ins[base + sz] +
              ins[base + sz + 1] +
              ins[base + sz + sy] +
              ins[base + sz + sy + 1];
            if (sum === 0 || sum === 8) continue;
            v[0] = sdf[base];
            v[1] = sdf[base + 1];
            v[2] = sdf[base + sy];
            v[3] = sdf[base + sy + 1];
            v[4] = sdf[base + sz];
            v[5] = sdf[base + sz + 1];
            v[6] = sdf[base + sz + sy];
            v[7] = sdf[base + sz + sy + 1];
            let ax = 0;
            let ay = 0;
            let az = 0;
            let cnt = 0;
            for (let e = 0; e < 12; e++) {
              const a = EDGE_A[e];
              const b = EDGE_B[e];
              const va = v[a];
              const vb = v[b];
              if (va < 0 === vb < 0) continue;
              const t = va / (va - vb);
              ax += (a & 1) + ((b & 1) - (a & 1)) * t;
              ay += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
              az += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t;
              cnt++;
            }
            pos.push(ox + (i + ax / cnt) * h, oy + (j + ay / cnt) * h, oz + (k + az / cnt) * h);
            cellVert[i + j * cx + k * cx * cy] = ++nv;
          }
        }
      }
    }

    const T1 = performance.now();
    const idxs: number[] = [];
    const cdim = [cx, cy, cz];
    const cstr = [1, cx, cx * cy];
    const p = [0, 0, 0];
    const q = [0, 0, 0, 0];
    const emit = (a: number, inside: boolean) => {
      const u = (a + 1) % 3;
      const w = (a + 2) % 3;
      const pa = p[a];
      const pu = p[u];
      const pw = p[w];
      if (pa >= cdim[a] || pu < 1 || pw < 1 || pu >= cdim[u] + 1 || pw >= cdim[w] + 1) return;
      const base = pa * cstr[a];
      const su = cstr[u];
      const sw = cstr[w];
      const c00 = cellVert[base + pu * su + pw * sw] - 1;
      const c10 = cellVert[base + (pu - 1) * su + pw * sw] - 1;
      const c11 = cellVert[base + (pu - 1) * su + (pw - 1) * sw] - 1;
      const c01 = cellVert[base + pu * su + (pw - 1) * sw] - 1;
      if (c00 < 0 || c10 < 0 || c11 < 0 || c01 < 0) return;
      if (inside) {
        q[0] = c00;
        q[1] = c10;
        q[2] = c11;
        q[3] = c01;
      } else {
        q[0] = c00;
        q[1] = c01;
        q[2] = c11;
        q[3] = c10;
      }
      const d02 = dist2(pos, q[0], q[2]);
      const d13 = dist2(pos, q[1], q[3]);
      if (d02 <= d13) idxs.push(q[0], q[1], q[2], q[0], q[2], q[3]);
      else idxs.push(q[0], q[1], q[3], q[1], q[2], q[3]);
    };
    if (i1 >= 0) {
      for (let k = Math.max(1, k0 - 1); k <= Math.min(nz - 2, k1 + 1); k++) {
        for (let j = Math.max(1, j0 - 1); j <= Math.min(ny - 2, j1 + 1); j++) {
          let g = Math.max(1, i0 - 1) + j * nx + k * sz;
          for (let i = Math.max(1, i0 - 1); i <= Math.min(nx - 2, i1 + 1); i++, g++) {
            const s0 = ins[g];
            const dx = s0 !== ins[g + 1];
            const dy = s0 !== ins[g + sy];
            const dz = s0 !== ins[g + sz];
            if (!dx && !dy && !dz) continue;
            p[0] = i;
            p[1] = j;
            p[2] = k;
            if (dx) emit(0, s0 === 1);
            if (dy) emit(1, s0 === 1);
            if (dz) emit(2, s0 === 1);
          }
        }
      }
    }

    const T2 = performance.now();
    const positions = new Float32Array(pos);
    const normals = new Float32Array(positions.length);
    const colors = new Float32Array(positions.length);
    const e = h * 0.9;
    for (let n = 0; n < nv; n++) {
      const x = positions[n * 3];
      const y = positions[n * 3 + 1];
      const z = positions[n * 3 + 2];
      let gx = this.sample(sdf, x + e, y, z) - this.sample(sdf, x - e, y, z);
      let gy = this.sample(sdf, x, y + e, z) - this.sample(sdf, x, y - e, z);
      let gz = this.sample(sdf, x, y, z + e) - this.sample(sdf, x, y, z - e);
      const gl = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
      gx /= gl;
      gy /= gl;
      gz /= gl;
      normals[n * 3] = gx;
      normals[n * 3 + 1] = gy;
      normals[n * 3 + 2] = gz;
      // ambient occlusion from the field
      let occ = 0;
      const ds = [0.05, 0.11, 0.2];
      const ws = [0.5, 0.32, 0.22];
      for (let t = 0; t < 3; t++) {
        const dv = ds[t];
        const sv = this.sample(sdf, x + gx * dv, y + gy * dv, z + gz * dv);
        occ += Math.max(0, dv - sv) * (ws[t] / dv);
      }
      const ao = Math.max(0.42, 1 - occ * 0.9);
      // colour
      const fresh = smooth(0.016, 0.06, -this.sample(this.sdf0, x, y, z));
      const col = this.colorAt(x, y, z, fresh);
      colors[n * 3] = col[0] * ao;
      colors[n * 3 + 1] = col[1] * ao;
      colors[n * 3 + 2] = col[2] * ao;
    }
    this.prof = [T1 - T0, T2 - T1, performance.now() - T2];
    return { positions, normals, colors, indices: new Uint32Array(idxs) };
  }

  private colorAt(x: number, y: number, z: number, fresh: number): [number, number, number] {
    const n = this.rnoise;
    const t1 = n.fbm(x * 0.9 + 3, y * 0.9, z * 0.9, 3) * 0.5 + 0.5;
    let c = mix3(C_GREY, C_TAN, smooth(0.25, 0.75, t1));
    const t2 = n.fbm(x * 1.7 + 17, y * 1.7 + 5, z * 1.7, 3);
    c = mix3(c, C_DARK, smooth(0.05, 0.45, t2) * 0.7);
    const t3 = n.fbm(x * 2.3 + 40, y * 2.3, z * 2.3 + 8, 2);
    c = mix3(c, C_RUST, smooth(0.22, 0.55, t3) * 0.35);
    const sp = 1 + n.noise(x * 17, y * 17, z * 17) * 0.09;
    c = [c[0] * sp, c[1] * sp, c[2] * sp];
    if (fresh <= 0.001) return c;
    const f1 = n.fbm(x * 2.2 + 70, y * 2.2, z * 2.2, 3) * 0.5 + 0.5;
    let fc = mix3(C_FRESH_A, C_FRESH_B, smooth(0.3, 0.7, f1));
    const band = Math.sin((x * 1.3 + y * 0.7 + z * 1.1) * 38 + n.noise(x * 3, y * 3, z * 3) * 6);
    fc = mix3(fc, C_FRESH_C, Math.max(0, band) * 0.35);
    return mix3(c, fc, fresh);
  }
}

const EDGE_A = [0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3];
const EDGE_B = [1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7];

function dist2(pos: number[], a: number, b: number) {
  const dx = pos[a * 3] - pos[b * 3];
  const dy = pos[a * 3 + 1] - pos[b * 3 + 1];
  const dz = pos[a * 3 + 2] - pos[b * 3 + 2];
  return dx * dx + dy * dy + dz * dz;
}
