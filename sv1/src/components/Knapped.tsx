import { useMemo, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { mulberry32 } from "../game/noise";

/** Flat polygon with chipped corners and slightly uneven edges (px-based so it scales with any box). */
export function knapClip(seed: number, cut = 10, jag = 4, per = 2): string {
  const r = mulberry32(seed * 977 + 13);
  const c = () => Math.round(r() < 0.25 ? 1 + r() * 3 : cut * (0.35 + r() * 0.85));
  const j = () => Math.round(r() * jag * 10) / 10;
  const stops = () => {
    const n = per + (r() < 0.5 ? 1 : 0);
    const a: number[] = [];
    for (let i = 0; i < n; i++) a.push(Math.round((14 + (72 * (i + r() * 0.8)) / n) * 10) / 10);
    return a.sort((x, y) => x - y);
  };
  const pts: string[] = [];
  pts.push(`0px ${c()}px`, `${c()}px 0px`);
  stops().forEach((p) => pts.push(`${p}% ${j()}px`));
  pts.push(`calc(100% - ${c()}px) 0px`, `100% ${c()}px`);
  stops().forEach((p) => pts.push(`calc(100% - ${j()}px) ${p}%`));
  pts.push(`100% calc(100% - ${c()}px)`, `calc(100% - ${c()}px) 100%`);
  stops()
    .reverse()
    .forEach((p) => pts.push(`${p}% calc(100% - ${j()}px)`));
  pts.push(`${c()}px 100%`, `0px calc(100% - ${c()}px)`);
  stops()
    .reverse()
    .forEach((p) => pts.push(`${j()}px ${p}%`));
  return `polygon(${pts.join(",")})`;
}

export const TONES = {
  ink: { a: "#3b3229", b: "#4a4036", c: "#2e261e", fg: "#f4eddb" },
  sand: { a: "#d8cdb0", b: "#e3d9c0", c: "#cabd9d", fg: "#3b3229" },
  ochre: { a: "#c28f45", b: "#d3a35c", c: "#b27f38", fg: "#2b2218" },
  bone: { a: "#ece4cf", b: "#f5eedc", c: "#e1d7bd", fg: "#3b3229" },
} as const;
export type Tone = keyof typeof TONES;

function facets(seed: number, tone: Tone) {
  const t = TONES[tone];
  const r = mulberry32(seed * 31 + 7);
  const ang = Math.round(95 + r() * 90);
  const p1 = Math.round(22 + r() * 30);
  const p2 = Math.round(p1 + 14 + r() * 24);
  return `linear-gradient(${ang}deg, ${t.a} 0 ${p1}%, ${t.b} ${p1}% ${p2}%, ${t.c} ${p2}% 100%)`;
}

interface ShapeProps {
  seed: number;
  tone?: Tone;
  cut?: number;
  jag?: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

export function StonePanel({ seed, tone = "bone", cut = 16, jag = 6, className = "", style, children }: ShapeProps) {
  const clip = useMemo(() => knapClip(seed, cut, jag, 3), [seed, cut, jag]);
  const bg = useMemo(() => facets(seed, tone), [seed, tone]);
  return (
    <div className={className} style={{ clipPath: clip, background: bg, color: TONES[tone].fg, ...style }}>
      {children}
    </div>
  );
}

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement>, Omit<ShapeProps, "children" | "style" | "className"> {
  locked?: boolean;
}

export function StoneButton({ seed, tone = "ink", cut = 11, jag = 3.5, locked, className = "", style, children, ...rest }: BtnProps) {
  const clip = useMemo(() => knapClip(seed, cut, jag, 2), [seed, cut, jag]);
  const bg = useMemo(() => facets(seed, tone), [seed, tone]);
  return (
    <button
      {...rest}
      disabled={locked || rest.disabled}
      className={`stone-btn font-semibold tracking-wide ${className}`}
      style={{ clipPath: clip, background: bg, color: TONES[tone].fg, opacity: locked ? 0.45 : 1, ...style }}
    >
      {children}
    </button>
  );
}

/** irregular five-point star, flat two-tone */
export function StarShard({ on, size = 40, seed = 1, className = "", style }: { on: boolean; size?: number; seed?: number; className?: string; style?: CSSProperties }) {
  const { full, half } = useMemo(() => {
    const r = mulberry32(seed * 17 + 3);
    const pts: [number, number][] = [];
    for (let i = 0; i < 10; i++) {
      const a = (-90 + i * 36) * (Math.PI / 180);
      const rad = i % 2 === 0 ? 22 + r() * 3 - 1 : 10 + r() * 3 - 1;
      pts.push([26 + Math.cos(a) * rad, 27 + Math.sin(a) * rad]);
    }
    const f = pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ");
    const h = [[26, 27], pts[0], pts[1], pts[2], pts[3], pts[4], pts[5]].map((p) => (p as number[]).map((v) => v.toFixed(1)).join(",")).join(" ");
    return { full: f, half: h };
  }, [seed]);
  return (
    <svg width={size} height={size} viewBox="0 0 52 52" className={className} style={style} aria-hidden>
      <polygon points={full} fill={on ? "#c48e40" : "#d5c9ab"} />
      <polygon points={half} fill={on ? "#dba95c" : "#ddd2b6"} />
    </svg>
  );
}

/** tiny flake used for the level picker */
export function LevelFlake({ state, seed, onClick, label }: { state: "current" | "done" | "open" | "locked"; seed: number; onClick?: () => void; label: string }) {
  const pts = useMemo(() => {
    const r = mulberry32(seed * 53 + 11);
    const j = () => (r() - 0.5) * 3;
    const p: [number, number][] = [
      [14 + j(), 1 + j() * 0.3],
      [25 + j(), 12 + j()],
      [21 + j(), 29 + j()],
      [9 + j(), 31 + j() * 0.3],
      [2 + j(), 16 + j()],
    ];
    return p.map((q) => q.map((v) => v.toFixed(1)).join(",")).join(" ");
  }, [seed]);
  const fill = state === "current" ? "#3b3229" : state === "done" ? "#c48e40" : state === "open" ? "#cfc2a2" : "#ddd3ba";
  return (
    <button
      aria-label={label}
      onClick={onClick}
      disabled={state === "locked"}
      className="pointer-events-auto grid h-11 w-9 place-items-center transition-transform active:scale-90 disabled:cursor-default"
    >
      <svg width="27" height="33" viewBox="0 0 27 33" style={{ transform: `scale(${state === "current" ? 1.1 : 0.92})` }}>
        <polygon points={pts} fill={fill} />
        {state !== "locked" && <polygon points="14,2 25,12 14,17" fill="#fff" opacity="0.16" />}
      </svg>
    </button>
  );
}

export function IconRestart() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="miter">
      <path d="M17.5 8.5 L15 4.5 L9 3.5 L4.5 7 L3.5 13 L7 17.5 L13 18.5 L17.5 15" />
      <path d="M18.5 3.5 V9.5 H12.5" />
    </svg>
  );
}

export function IconSound({ on }: { on: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="miter">
      <path d="M3 8.5 H7 L12 4 V18 L7 13.5 H3 Z" fill="currentColor" stroke="none" />
      {on ? (
        <>
          <path d="M15 8 L17 11 L15 14" />
          <path d="M18 5 L21 11 L18 17" />
        </>
      ) : (
        <path d="M15.5 8 L20.5 14 M20.5 8 L15.5 14" />
      )}
    </svg>
  );
}
