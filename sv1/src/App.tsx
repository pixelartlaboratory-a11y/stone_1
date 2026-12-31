import { useEffect, useRef, useState } from "react";
import { Engine, type Phase, type Result } from "./game/engine";
import { LEVELS } from "./game/levels";
import { sfx } from "./game/audio";
import { IconRestart, IconSound, LevelFlake, StarShard, StoneButton, StonePanel } from "./components/Knapped";

function ScoreNumber({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const cur = useRef(value);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      cur.current += (value - cur.current) * 0.2;
      if (Math.abs(value - cur.current) < 0.08) cur.current = value;
      if (ref.current) ref.current.textContent = String(Math.round(cur.current));
      if (cur.current !== value) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span ref={ref}>{Math.round(value)}</span>;
}

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const levelRef = useRef(0);
  const popKey = useRef(0);

  const [level, setLevel] = useState(0);
  const [run, setRun] = useState(0);
  const [unlocked, setUnlocked] = useState(0);
  const [phase, setPhase] = useState<Phase>("aim");
  const [score, setScore] = useState(0);
  const [pop, setPop] = useState<{ v: number; k: number } | null>(null);
  const [time, setTime] = useState(60);
  const [result, setResult] = useState<Result | null>(null);
  const [layout, setLayout] = useState({ w: 800, h: 600, ppu: 150 });
  const [muted, setMuted] = useState(false);
  const [struck, setStruck] = useState(false);

  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let eng: Engine;
    try {
      eng = new Engine(hostRef.current!, {
      phase: (p) => {
        setPhase(p);
        if (p !== "done") setResult(null);
      },
      score: (s, d) => {
        setScore(s);
        if (Math.abs(d) >= 0.5) {
          setPop({ v: d, k: ++popKey.current });
          setStruck(true);
        }
      },
      time: setTime,
      result: (r) => {
        setResult(r);
        if (r.passed) setUnlocked((u) => Math.max(u, Math.min(LEVELS.length - 1, levelRef.current + 1)));
        window.setTimeout(() => {
          for (let i = 0; i < r.stars; i++) sfx.star(i);
        }, 450);
      },
      layout: setLayout,
      });
    } catch {
      setFailed(true);
      return;
    }
    engine.current = eng;
    return () => {
      eng.dispose();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    levelRef.current = level;
    setPop(null);
    setResult(null);
    setStruck(false);
    engine.current?.loadLevel(level);
  }, [level, run]);

  const cfg = LEVELS[level];
  const last = level === LEVELS.length - 1;
  const retry = () => setRun((r) => r + 1);
  const next = () => {
    if (!last) setLevel(level + 1);
    else {
      setLevel(0);
      setRun((r) => r + 1);
    }
  };
  const toggleSound = () => {
    sfx.unlock();
    const m = !muted;
    setMuted(m);
    sfx.setMuted(m);
  };

  const compact = layout.h < 520;
  const scoreBottom = Math.min(layout.h / 2 + 1.18 * layout.ppu, layout.h - (compact ? 52 : 92));
  const liveStars = cfg.stars.filter((t) => score >= t).length;
  const mm = Math.floor(time / 60);
  const ss = String(time % 60).padStart(2, "0");

  return (
    <div className="stage">
      {/* soft floor shadow under the floating stone */}
      <div
        className="pointer-events-none absolute left-1/2"
        style={{
          width: 2.1 * layout.ppu,
          height: 0.3 * layout.ppu,
          top: layout.h / 2 + 1.12 * layout.ppu,
          transform: "translateX(-50%)",
          background: "radial-gradient(closest-side, rgba(74,58,38,0.30), rgba(74,58,38,0))",
          animation: phase === "aim" ? "floaty 3.7s ease-in-out infinite" : undefined,
          opacity: phase === "aim" ? undefined : 0.9,
        }}
      />

      <div ref={hostRef} className="absolute inset-0 touch-none" />
      {failed && (
        <div className="absolute inset-0 grid place-items-center px-8 text-center text-lg text-[#3b3229]/80">
          This game needs WebGL. Please try another browser.
        </div>
      )}

      {/* closeness score above the stone */}
      <div
        className="pointer-events-none absolute left-1/2 flex -translate-x-1/2 flex-col items-center"
        style={{ bottom: scoreBottom }}
      >
        <div className="relative leading-none">
          <div
            className={`font-bold tracking-tight transition-opacity duration-300 ${compact ? "text-[40px]" : "text-[56px] sm:text-[64px]"}`}
            style={{ opacity: phase === "aim" ? 0.62 : 1, fontVariantNumeric: "tabular-nums" }}
          >
            <ScoreNumber value={score} />
          </div>
          {pop && (
            <span
              key={pop.k}
              className="delta absolute left-full top-2 ml-2 whitespace-nowrap text-xl font-semibold"
              style={{ color: pop.v > 0 ? "var(--moss)" : "var(--rust)" }}
            >
              {pop.v > 0 ? "+" : "−"}
              {Math.abs(Math.round(pop.v))}
            </span>
          )}
        </div>
        {!compact && (
          <div className="mt-1 flex gap-1">
            {[0, 1, 2].map((i) => (
              <StarShard key={i} on={i < liveStars} size={22} seed={i + 4} />
            ))}
          </div>
        )}
      </div>

      {/* top left: levels + time */}
      <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 sm:left-4 sm:top-4">
        {LEVELS.map((l, i) => (
          <LevelFlake
            key={l.id}
            seed={i + 2}
            label={`Level ${l.id}`}
            state={i === level ? "current" : i < unlocked ? "done" : i === unlocked ? "open" : "locked"}
            onClick={() => i !== level && setLevel(i)}
          />
        ))}
        {phase === "knap" && (
          <span
            className={`ml-3 text-2xl font-semibold ${time <= 10 ? "tick" : ""}`}
            style={{ color: time <= 10 ? "var(--rust)" : "var(--ink)", fontVariantNumeric: "tabular-nums" }}
          >
            {mm}:{ss}
          </span>
        )}
      </div>

      {/* top right: tools */}
      <div className="pointer-events-none absolute right-2 top-2 flex gap-2 sm:right-4 sm:top-4">
        <StoneButton seed={21} tone="sand" cut={8} jag={2.5} onClick={toggleSound} aria-label="Sound" style={{ padding: 0 }} className="grid h-11 w-11 place-items-center">
          <IconSound on={!muted} />
        </StoneButton>
        <StoneButton seed={34} tone="sand" cut={8} jag={2.5} onClick={retry} aria-label="Restart level" style={{ padding: 0 }} className="grid h-11 w-11 place-items-center">
          <IconRestart />
        </StoneButton>
      </div>

      {/* bottom actions */}
      <div
        className={
          compact
            ? "pointer-events-none absolute right-4 top-1/2 flex -translate-y-1/2 flex-col items-center gap-3"
            : "pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 px-4 pb-[max(20px,env(safe-area-inset-bottom))]"
        }
      >
        {phase === "aim" && (
          <>
            {level === 0 && !compact && (
              <p key={`a${run}`} className="hint text-center text-[15px] text-[#3b3229]/70">
                Drag to turn the stone, then fit it under the outline
              </p>
            )}
            <StoneButton seed={5} tone="ink" onClick={() => engine.current?.lock()}>
              Fix
            </StoneButton>
          </>
        )}
        {phase === "knap" && (
          <>
            {level === 0 && !struck && !compact && (
              <p key={`k${run}`} className="hint text-center text-[15px] text-[#3b3229]/70">
                Press and hold to strike. Stay close to the line
              </p>
            )}
            <StoneButton seed={9} tone="sand" cut={9} className="!px-6 !py-3 !text-base" onClick={() => engine.current?.finish()}>
              Done
            </StoneButton>
          </>
        )}
        {phase === "done" && result && (
          <StonePanel seed={level * 7 + 3} tone="bone" cut={18} jag={6} className="panelin pointer-events-auto">
            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3 px-6 py-5">
              <div className="flex items-center gap-1">
                {[0, 1, 2].map((i) => (
                  <StarShard
                    key={i}
                    on={i < result.stars}
                    size={compact ? 38 : 46}
                    seed={i + 11}
                    className={i < result.stars ? "starpop" : ""}
                    style={i < result.stars ? { animationDelay: `${0.35 + i * 0.22}s` } : undefined}
                  />
                ))}
              </div>
              <div className="flex items-center gap-3">
                <StoneButton seed={13} tone="sand" cut={9} className="!px-5 !py-3 !text-base" onClick={retry}>
                  Retry
                </StoneButton>
                <StoneButton seed={17} tone="ink" cut={10} className="!px-6 !py-3 !text-base" locked={!result.passed} onClick={next}>
                  {last ? "Again" : "Next"}
                </StoneButton>
              </div>
            </div>
          </StonePanel>
        )}
      </div>
    </div>
  );
}
