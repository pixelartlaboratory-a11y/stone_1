import * as THREE from "three";
import { Rock, FRESH_COLOR, CORTEX_COLOR, type MeshData } from "./rock";
import { LEVELS, HOLD_MS, starsFor, type LevelCfg } from "./levels";
import {
  MASK_RES,
  MASK_HALF,
  MASK_CELL,
  dropShape,
  rasterPolygon,
  rasterMesh,
  evaluate,
  coverInDisc,
} from "./frame";
import { sfx } from "./audio";

export type Phase = "aim" | "knap" | "done";
export interface Result {
  score: number;
  stars: number;
  passed: boolean;
}
export interface EngineEvents {
  phase(p: Phase): void;
  score(score: number, delta: number): void;
  time(left: number): void;
  result(r: Result): void;
  layout(l: { w: number; h: number; ppu: number }): void;
}

const FOV = 28;
const MAX_CHIPS = 110;

interface Hold {
  id: number;
  x: number;
  y: number;
  touch: boolean;
  t0: number;
  progress: number;
  fired: boolean;
  firedAt: number;
}

const GRAIN_GLSL = /* glsl */ `
float h31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vn(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h31(i), h31(i+vec3(1,0,0)), f.x), mix(h31(i+vec3(0,1,0)), h31(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i+vec3(0,0,1)), h31(i+vec3(1,0,1)), f.x), mix(h31(i+vec3(0,1,1)), h31(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float grain(vec3 p){ return vn(p*14.0)*0.5 + vn(p*37.0)*0.32 + vn(p*88.0)*0.18; }
`;

const BUMP_GLSL = /* glsl */ `
{
  float hg = grain(vObj);
  vec2 dH = vec2(dFdx(hg), dFdy(hg)) * 1.25;
  vec3 sX = normalize(dFdx(-vViewPosition));
  vec3 sY = normalize(dFdy(-vViewPosition));
  vec3 R1 = cross(sY, normal);
  vec3 R2 = cross(normal, sX);
  float fDet = dot(sX, R1);
  vec3 vGrad = sign(fDet) * (dH.x * R1 + dH.y * R2);
  normal = normalize(abs(fDet) * normal - vGrad);
}
`;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export class Engine {
  private host: HTMLElement;
  private ev: EngineEvents;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50);
  private group = new THREE.Group();
  private mesh: THREE.Mesh;
  private mat: THREE.MeshStandardMaterial;
  private overlay: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private diffCanvas = document.createElement("canvas");
  private chips: THREE.InstancedMesh;
  private chipData = {
    pos: new Float32Array(MAX_CHIPS * 3),
    vel: new Float32Array(MAX_CHIPS * 3),
    rot: new Float32Array(MAX_CHIPS * 3),
    spin: new Float32Array(MAX_CHIPS * 3),
    life: new Float32Array(MAX_CHIPS),
    max: new Float32Array(MAX_CHIPS),
    size: new Float32Array(MAX_CHIPS),
  };
  private chipNext = 0;
  private dummy = new THREE.Object3D();

  private w = 1;
  private h = 1;
  private dpr = 1;
  private ppu = 100;
  private D = 7;
  private viewH = 3.6;

  private cfg: LevelCfg = LEVELS[0];
  private rock: Rock | null = null;
  private md: MeshData | null = null;
  private F = new Uint8Array(MASK_RES * MASK_RES);
  private S = new Uint8Array(MASK_RES * MASK_RES);
  private prevS = new Uint8Array(MASK_RES * MASK_RES);
  private framePts: [number, number][] = [];
  private frameArea = 1;

  private phase: Phase = "aim";
  private q = new THREE.Quaternion();
  private qt = new THREE.Quaternion();
  private mat4 = new THREE.Matrix4();
  private drag: { id: number; v: THREE.Vector3 } | null = null;
  private hold: Hold | null = null;
  private hover: { x: number; y: number } | null = null;
  private fx: { x: number; y: number; r: number; t: number }[] = [];
  private curScore = 0;
  private timeLeft = 60;
  private lastTimeInt = 60;
  private t = 0;
  private bobAmp = 1;
  private intro = 0;
  private frameT = 0;
  private kick = 0;
  private maskDirty = false;
  private lastMask = 0;
  private raf = 0;
  private last = 0;
  private disposed = false;
  private ro: ResizeObserver;
  private hits = 0;

  constructor(host: HTMLElement, ev: EngineEvents) {
    this.host = host;
    this.ev = ev;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;";
    host.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.overlay = document.createElement("canvas");
    this.overlay.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;";
    host.appendChild(this.overlay);
    this.octx = this.overlay.getContext("2d")!;
    this.diffCanvas.width = MASK_RES;
    this.diffCanvas.height = MASK_RES;

    // lights
    this.scene.add(new THREE.HemisphereLight(0xfff3dc, 0x6f624e, 0.8));
    const key = new THREE.DirectionalLight(0xfff0d8, 3.3);
    key.position.set(-3.2, 4.2, 5.5);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xffe2b8, 0.7);
    fill.position.set(4, -2.5, 3.5);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xe6eeff, 1.1);
    rim.position.set(3.5, 2.5, -4);
    this.scene.add(rim);

    // rock material with fine procedural grain
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
    this.mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vObj;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vObj;\n" + GRAIN_GLSL)
        .replace(
          "#include <color_fragment>",
          "#include <color_fragment>\ndiffuseColor.rgb *= 0.74 + 0.5 * grain(vObj);"
        )
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + BUMP_GLSL);
    };
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
    this.scene.add(this.group);

    // chips
    const cg = new THREE.IcosahedronGeometry(1, 0);
    const cm = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
    this.chips = new THREE.InstancedMesh(cg, cm, MAX_CHIPS);
    this.chips.frustumCulled = false;
    const col = new THREE.Color();
    for (let i = 0; i < MAX_CHIPS; i++) {
      col.setHex(CORTEX_COLOR);
      this.chips.setColorAt(i, col);
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.chips.setMatrixAt(i, this.dummy.matrix);
    }
    this.scene.add(this.chips);

    // events
    host.addEventListener("pointerdown", this.onDown);
    host.addEventListener("pointermove", this.onMove);
    host.addEventListener("pointerup", this.onUp);
    host.addEventListener("pointercancel", this.onUp);
    host.addEventListener("pointerleave", this.onLeave);
    host.addEventListener("contextmenu", this.onCtx);
    window.addEventListener("blur", this.onBlur);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();

    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ───────────────────────── level handling
  loadLevel(index: number) {
    const cfg = LEVELS[clamp(index, 0, LEVELS.length - 1)];
    this.cfg = cfg;
    sfx.chargeStop();
    this.rock = new Rock(cfg.rock);
    this.setMesh(this.rock.buildMesh());

    this.framePts = dropShape(cfg.frame);
    rasterPolygon(this.framePts, this.F);
    let n = 0;
    for (let i = 0; i < this.F.length; i++) n += this.F[i];
    this.frameArea = n * MASK_CELL * MASK_CELL;

    const u1 = Math.random();
    const u2 = Math.random() * Math.PI * 2;
    const u3 = Math.random() * Math.PI * 2;
    this.qt.set(
      Math.sqrt(1 - u1) * Math.sin(u2),
      Math.sqrt(1 - u1) * Math.cos(u2),
      Math.sqrt(u1) * Math.sin(u3),
      Math.sqrt(u1) * Math.cos(u3)
    );
    this.q.copy(this.qt);
    this.group.quaternion.copy(this.q);
    this.group.scale.setScalar(0.7);
    this.group.position.set(0, 0, 0);

    this.phase = "aim";
    this.drag = null;
    this.hold = null;
    this.fx = [];
    this.hits = 0;
    this.bobAmp = 1;
    this.intro = 0;
    this.frameT = 0;
    this.kick = 0;
    this.timeLeft = cfg.time;
    this.lastTimeInt = cfg.time;
    for (let i = 0; i < MAX_CHIPS; i++) this.chipData.life[i] = 0;
    this.computeMask();
    this.curScore = evaluate(this.S, this.F, this.frameArea).score;
    this.ev.phase("aim");
    this.ev.time(cfg.time);
    this.ev.score(this.curScore, 0);
  }

  lock() {
    if (this.phase !== "aim" || !this.rock) return;
    this.drag = null;
    this.q.copy(this.qt);
    this.group.quaternion.copy(this.q);
    this.group.scale.setScalar(1);
    this.intro = 1;
    this.phase = "knap";
    this.computeMask();
    this.curScore = evaluate(this.S, this.F, this.frameArea).score;
    this.timeLeft = this.cfg.time;
    this.lastTimeInt = this.cfg.time;
    sfx.lock();
    this.ev.phase("knap");
    this.ev.score(this.curScore, 0);
    this.ev.time(this.cfg.time);
  }

  finish() {
    if (this.phase !== "knap") return;
    this.hold = null;
    sfx.chargeStop();
    this.phase = "done";
    this.maskDirty = false;
    this.buildDiff();
    const score = this.curScore;
    const stars = starsFor(score, this.cfg);
    this.ev.phase("done");
    this.ev.result({ score: Math.round(score), stars, passed: stars >= 3 });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    sfx.chargeStop();
    this.ro.disconnect();
    const h = this.host;
    h.removeEventListener("pointerdown", this.onDown);
    h.removeEventListener("pointermove", this.onMove);
    h.removeEventListener("pointerup", this.onUp);
    h.removeEventListener("pointercancel", this.onUp);
    h.removeEventListener("pointerleave", this.onLeave);
    h.removeEventListener("contextmenu", this.onCtx);
    window.removeEventListener("blur", this.onBlur);
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.chips.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.overlay.remove();
  }

  // ───────────────────────── geometry helpers
  private setMesh(md: MeshData) {
    this.md = md;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(md.positions, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(md.normals, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(md.colors, 3));
    geo.setIndex(new THREE.BufferAttribute(md.indices, 1));
    geo.computeBoundingSphere();
    const old = this.mesh.geometry;
    this.mesh.geometry = geo;
    old.dispose();
  }

  private m9(): number[] {
    this.mat4.makeRotationFromQuaternion(this.group.quaternion);
    const e = this.mat4.elements;
    return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
  }

  private computeMask() {
    if (!this.md) return;
    rasterMesh(this.md.positions, this.md.indices, this.m9(), this.D, 0, 0, this.S);
    this.maskDirty = false;
  }

  private toWorld(px: number, py: number): [number, number] {
    return [(px - this.w / 2) / this.ppu, -(py - this.h / 2) / this.ppu];
  }
  private toScreen(x: number, y: number): [number, number] {
    return [this.w / 2 + x * this.ppu, this.h / 2 - y * this.ppu];
  }

  private resize() {
    if (this.disposed) return;
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.w = w;
    this.h = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.overlay.width = Math.round(w * this.dpr);
    this.overlay.height = Math.round(h * this.dpr);
    const aspect = w / h;
    this.viewH = Math.max(h < 520 ? 3.5 : 3.45, 2.55 / aspect);
    this.D = this.viewH / 2 / Math.tan((FOV * Math.PI) / 360);
    this.camera.aspect = aspect;
    this.camera.position.set(0, 0, this.D);
    this.camera.near = 0.5;
    this.camera.far = this.D + 6;
    this.camera.updateProjectionMatrix();
    this.ppu = h / this.viewH;
    if (this.md) this.computeMask();
    this.ev.layout({ w, h, ppu: this.ppu });
  }

  // ───────────────────────── input
  private local(e: PointerEvent): [number, number] {
    const r = this.host.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private tb(px: number, py: number) {
    const rad = 1.5 * this.ppu;
    const x = (px - this.w / 2) / rad;
    const y = -(py - this.h / 2) / rad;
    const d2 = x * x + y * y;
    const z = d2 <= 0.5 ? Math.sqrt(1 - d2) : 0.5 / Math.sqrt(d2);
    return new THREE.Vector3(x, y, z).normalize();
  }

  private onCtx = (e: Event) => e.preventDefault();
  private onBlur = () => {
    this.drag = null;
    this.cancelHold();
  };

  private onDown = (e: PointerEvent) => {
    sfx.unlock();
    const [x, y] = this.local(e);
    const touch = e.pointerType !== "mouse";
    if (this.phase === "aim") {
      if (this.drag) return;
      if (e.button !== 0 && e.button !== 2 && touch === false) return;
      this.host.setPointerCapture(e.pointerId);
      this.drag = { id: e.pointerId, v: this.tb(x, y) };
    } else if (this.phase === "knap") {
      if (this.hold || (!touch && e.button !== 0)) return;
      this.host.setPointerCapture(e.pointerId);
      this.hold = { id: e.pointerId, x, y, touch, t0: -1, progress: 0, fired: false, firedAt: 0 };
    }
  };

  private onMove = (e: PointerEvent) => {
    const [x, y] = this.local(e);
    if (e.pointerType === "mouse") this.hover = { x, y };
    if (this.drag && e.pointerId === this.drag.id) {
      const v1 = this.tb(x, y);
      const v0 = this.drag.v;
      const axis = new THREE.Vector3().crossVectors(v0, v1);
      const len = axis.length();
      if (len > 1e-6) {
        const ang = Math.acos(clamp(v0.dot(v1), -1, 1)) * 1.25;
        const dq = new THREE.Quaternion().setFromAxisAngle(axis.divideScalar(len), ang);
        this.qt.premultiply(dq).normalize();
      }
      this.drag.v = v1;
    }
    if (this.hold && e.pointerId === this.hold.id) {
      this.hold.x = x;
      this.hold.y = y;
    }
  };

  private onUp = (e: PointerEvent) => {
    if (this.drag && e.pointerId === this.drag.id) this.drag = null;
    if (this.hold && e.pointerId === this.hold.id) this.cancelHold();
    if (e.pointerType !== "mouse") this.hover = null;
  };

  private onLeave = (e: PointerEvent) => {
    if (e.pointerType === "mouse") this.hover = null;
  };

  private cancelHold() {
    this.hold = null;
    sfx.chargeStop();
  }

  // ───────────────────────── striking
  private ringCenter(h: Hold): [number, number] {
    let y = h.y;
    if (h.touch) y -= this.cfg.radius * this.ppu + 36;
    return [clamp(h.x, 0, this.w), clamp(y, 0, this.h)];
  }

  private strike(cx: number, cy: number) {
    const rock = this.rock;
    if (!rock || !this.md) return;
    const r = this.cfg.radius;
    this.prevS.set(this.S);
    const m = this.m9();
    rock.carveCone(m, this.D, cx, cy, r);
    const island = rock.pruneIslands();
    this.setMesh(rock.buildMesh());
    this.computeMask();
    const prev = this.curScore;
    this.curScore = evaluate(this.S, this.F, this.frameArea).score;
    this.hits++;
    this.kick = 1;
    this.fx.push({ x: cx, y: cy, r, t: 0 });
    sfx.strike();
    if (navigator.vibrate) navigator.vibrate(18);

    // chips from removed silhouette cells
    const cells: number[] = [];
    const rc = Math.ceil(r / MASK_CELL) + 1;
    const ci = Math.round((cx + MASK_HALF) / MASK_CELL);
    const cj = Math.round((cy + MASK_HALF) / MASK_CELL);
    for (let j = cj - rc; j <= cj + rc; j++) {
      for (let i = ci - rc; i <= ci + rc; i++) {
        if (i < 0 || j < 0 || i >= MASK_RES || j >= MASK_RES) continue;
        const id = j * MASK_RES + i;
        if (this.prevS[id] && !this.S[id]) cells.push(id);
      }
    }
    const nChips = Math.min(18, 5 + Math.floor(cells.length / 22));
    for (let k = 0; k < nChips && cells.length; k++) {
      const id = cells[Math.floor(Math.random() * cells.length)];
      const px = -MASK_HALF + ((id % MASK_RES) + 0.5) * MASK_CELL;
      const py = -MASK_HALF + (Math.floor(id / MASK_RES) + 0.5) * MASK_CELL;
      const ox = px - cx;
      const oy = py - cy;
      const l = Math.hypot(ox, oy) || 1;
      const sp = 0.5 + Math.random() * 1.5;
      this.spawnChip(
        px,
        py,
        (Math.random() - 0.3) * 0.4,
        (ox / l) * sp + (Math.random() - 0.5) * 0.6,
        (oy / l) * sp + 0.9 + Math.random() * 1.1,
        0.3 + Math.random() * 1.2,
        0.012 + Math.random() * 0.03
      );
    }
    if (island) {
      const e = new THREE.Vector3(island.x, island.y, island.z).applyQuaternion(this.group.quaternion);
      for (let k = 0; k < 10; k++) {
        this.spawnChip(
          e.x + (Math.random() - 0.5) * 0.2,
          e.y + (Math.random() - 0.5) * 0.2,
          e.z,
          (Math.random() - 0.5) * 1.0,
          Math.random() * 0.8,
          Math.random() * 0.8,
          0.03 + Math.random() * 0.05
        );
      }
    }
    this.ev.score(this.curScore, this.curScore - prev);
  }

  private spawnChip(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number) {
    const d = this.chipData;
    const i = this.chipNext;
    this.chipNext = (this.chipNext + 1) % MAX_CHIPS;
    d.pos.set([x, y, z], i * 3);
    d.vel.set([vx, vy, vz], i * 3);
    d.rot.set([Math.random() * 6, Math.random() * 6, Math.random() * 6], i * 3);
    d.spin.set([(Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14], i * 3);
    d.max[i] = 0.7 + Math.random() * 0.5;
    d.life[i] = d.max[i];
    d.size[i] = size;
    const c = new THREE.Color(Math.random() < 0.55 ? FRESH_COLOR : CORTEX_COLOR);
    c.multiplyScalar(0.75 + Math.random() * 0.4);
    this.chips.setColorAt(i, c);
    if (this.chips.instanceColor) this.chips.instanceColor.needsUpdate = true;
  }

  private updateChips(dt: number) {
    const d = this.chipData;
    const dm = this.dummy;
    for (let i = 0; i < MAX_CHIPS; i++) {
      if (d.life[i] > 0) {
        d.life[i] -= dt;
        d.vel[i * 3 + 1] -= 7.5 * dt;
        for (let a = 0; a < 3; a++) {
          d.pos[i * 3 + a] += d.vel[i * 3 + a] * dt;
          d.rot[i * 3 + a] += d.spin[i * 3 + a] * dt;
        }
        const k = clamp(d.life[i] / 0.35, 0, 1);
        dm.position.set(d.pos[i * 3], d.pos[i * 3 + 1], d.pos[i * 3 + 2]);
        dm.rotation.set(d.rot[i * 3], d.rot[i * 3 + 1], d.rot[i * 3 + 2]);
        dm.scale.setScalar(d.size[i] * k);
        dm.updateMatrix();
        this.chips.setMatrixAt(i, dm.matrix);
        if (d.life[i] <= 0) {
          dm.scale.setScalar(0);
          dm.updateMatrix();
          this.chips.setMatrixAt(i, dm.matrix);
        }
      }
    }
    this.chips.instanceMatrix.needsUpdate = true;
  }

  // ───────────────────────── loop
  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;
    if (!this.rock) return;

    // rotation follow
    const k = 1 - Math.exp(-dt * 20);
    if (this.phase === "aim") {
      this.q.slerp(this.qt, k);
      this.group.quaternion.copy(this.q);
      if (this.q.angleTo(this.qt) > 1e-4 || this.intro < 1) this.maskDirty = true;
    }

    // float
    if (this.phase === "aim") this.bobAmp = 1;
    else this.bobAmp = Math.max(0, this.bobAmp - dt * 3);
    this.group.position.y = this.bobAmp * 0.05 * Math.sin(this.t * 1.7);

    // intro + kick
    this.intro = Math.min(1, this.intro + dt / 0.7);
    this.kick = Math.max(0, this.kick - dt * 6);
    const e = 1 - Math.pow(1 - this.intro, 3);
    const base = 0.7 + 0.3 * e;
    this.group.scale.setScalar(base * (1 - 0.018 * this.kick));
    this.frameT = Math.min(1, this.frameT + dt / 1.1);

    // live fit in the aim phase
    if (this.phase === "aim" && this.maskDirty && now - this.lastMask > 70) {
      this.lastMask = now;
      this.computeMask();
      const s = evaluate(this.S, this.F, this.frameArea).score;
      if (Math.abs(s - this.curScore) > 0.05) {
        this.curScore = s;
        this.ev.score(s, 0);
      }
    }

    // timer
    if (this.phase === "knap") {
      this.timeLeft -= dt;
      const ti = Math.max(0, Math.ceil(this.timeLeft));
      if (ti !== this.lastTimeInt) {
        this.lastTimeInt = ti;
        this.ev.time(ti);
      }
      if (this.timeLeft <= 0) this.finish();
    }

    // hold → strike
    if (this.phase === "knap" && this.hold) {
      const h = this.hold;
      if (!h.fired) {
        const [sx, sy] = this.ringCenter(h);
        const [wx, wy] = this.toWorld(sx, sy);
        const cover = coverInDisc(this.S, wx, wy, this.cfg.radius) >= 6;
        if (cover) {
          if (h.t0 < 0) {
            h.t0 = now;
            sfx.chargeStart();
          }
          h.progress = (now - h.t0) / HOLD_MS;
          if (h.progress >= 1) {
            h.progress = 1;
            h.fired = true;
            h.firedAt = now;
            sfx.chargeStop();
            this.strike(wx, wy);
          }
        } else if (h.t0 >= 0) {
          h.t0 = -1;
          h.progress = 0;
          sfx.chargeStop();
        }
      }
    }

    this.updateChips(dt);
    for (const f of this.fx) f.t += dt;
    this.fx = this.fx.filter((f) => f.t < 0.45);

    this.renderer.render(this.scene, this.camera);
    this.drawOverlay(now);
  };

  // ───────────────────────── overlay drawing
  private buildDiff() {
    const ctx = this.diffCanvas.getContext("2d")!;
    const img = ctx.createImageData(MASK_RES, MASK_RES);
    const d = img.data;
    for (let j = 0; j < MASK_RES; j++) {
      const row = MASK_RES - 1 - j;
      for (let i = 0; i < MASK_RES; i++) {
        const id = j * MASK_RES + i;
        const s = this.S[id];
        const f = this.F[id];
        const o = (row * MASK_RES + i) * 4;
        if (s && !f) {
          d[o] = 176;
          d[o + 1] = 78;
          d[o + 2] = 46;
          d[o + 3] = 150;
        } else if (f && !s) {
          d[o] = 64;
          d[o + 1] = 98;
          d[o + 2] = 128;
          d[o + 3] = 120;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  private path(ctx: CanvasRenderingContext2D, frac = 1) {
    const pts = this.framePts;
    const n = Math.max(2, Math.floor(pts.length * frac));
    ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      const p = pts[i % pts.length];
      const [x, y] = this.toScreen(p[0], p[1]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (frac >= 1) ctx.closePath();
  }

  private drawRing(x: number, y: number, h: Hold | null, covered: boolean, now: number) {
    const ctx = this.octx;
    const r = this.cfg.radius * this.ppu;
    ctx.save();
    // removal disc
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = covered ? "rgba(168,72,40,0.16)" : "rgba(110,100,88,0.08)";
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = "rgba(255,248,228,0.85)";
    ctx.setLineDash(covered ? [] : [7, 6]);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = covered ? "rgba(52,38,26,0.95)" : "rgba(52,38,26,0.5)";
    ctx.stroke();
    ctx.setLineDash([]);
    if (h) {
      const R = r + 9;
      // track
      ctx.beginPath();
      ctx.arc(x, y, R, 0, Math.PI * 2);
      ctx.lineWidth = 6;
      ctx.strokeStyle = "rgba(255,248,228,0.55)";
      ctx.stroke();
      const rem = h.fired ? 0 : 1 - h.progress;
      if (rem > 0.001) {
        const a0 = -Math.PI / 2;
        ctx.beginPath();
        ctx.arc(x, y, R, a0, a0 + Math.PI * 2 * rem);
        ctx.lineWidth = 8.5;
        ctx.strokeStyle = "rgba(255,248,228,0.95)";
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, R, a0, a0 + Math.PI * 2 * rem);
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = !covered ? "rgba(110,98,84,0.7)" : h.progress > 0.8 ? "#c2411f" : "#a2532b";
        ctx.stroke();
      }
      if (h.fired) {
        const k = clamp((now - h.firedAt) / 260, 0, 1);
        ctx.beginPath();
        ctx.arc(x, y, R + k * 18, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = `rgba(60,44,30,${0.8 * (1 - k)})`;
        ctx.stroke();
      }
      if (h.touch) {
        // finger marker
        ctx.beginPath();
        ctx.arc(h.x, clamp(h.y, 0, this.h), 5, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(52,38,26,0.55)";
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawOverlay(now: number) {
    const ctx = this.octx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);

    // result diff
    if (this.phase === "done") {
      const [x0, y0] = this.toScreen(-MASK_HALF, MASK_HALF);
      const size = MASK_HALF * 2 * this.ppu;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.diffCanvas, x0, y0, size, size);
    }

    // frame
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const frac = 1 - Math.pow(1 - this.frameT, 3);
    if (frac >= 1) {
      this.path(ctx, 1);
      ctx.fillStyle = "rgba(255,246,222,0.07)";
      ctx.fill();
    }
    this.path(ctx, frac);
    ctx.lineWidth = 5.5;
    ctx.strokeStyle = "rgba(44,32,22,0.5)";
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#fff6e0";
    ctx.stroke();

    // ring / hover
    if (this.phase === "knap") {
      if (this.hold && !(this.hold.fired && now - this.hold.firedAt > 340)) {
        const [sx, sy] = this.ringCenter(this.hold);
        const [wx, wy] = this.toWorld(sx, sy);
        const covered = coverInDisc(this.S, wx, wy, this.cfg.radius) >= 6;
        this.drawRing(sx, sy, this.hold, covered, now);
      } else if (this.hover) {
        ctx.save();
        ctx.globalAlpha = 0.55;
        const r = this.cfg.radius * this.ppu;
        ctx.beginPath();
        ctx.arc(this.hover.x, this.hover.y, r, 0, Math.PI * 2);
        ctx.setLineDash([3, 7]);
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = "rgba(52,38,26,0.9)";
        ctx.stroke();
        ctx.restore();
      }
    }

    // strike flashes
    for (const f of this.fx) {
      const [sx, sy] = this.toScreen(f.x, f.y);
      const k = f.t / 0.45;
      ctx.beginPath();
      ctx.arc(sx, sy, f.r * this.ppu * (1 + k * 0.45), 0, Math.PI * 2);
      ctx.lineWidth = 4 * (1 - k) + 0.5;
      ctx.strokeStyle = `rgba(255,246,224,${0.9 * (1 - k)})`;
      ctx.stroke();
    }
  }
}
