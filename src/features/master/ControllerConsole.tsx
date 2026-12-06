import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import {
  Award, BellRing, BookOpen, Coins, FileSignature, Fuel, Gauge, Gem, Landmark, ListOrdered,
  Music, Play, Pointer, Radar, Radio, Rewind, ShieldCheck, Tag, Users, Vibrate, VibrateOff,
  Volume2, VolumeX, Wallet, type LucideIcon,
} from "lucide-react";
import { deckSections, type DeckSection } from "./deckSections";
import "./console.css";

/* One cartridge per deck tab: one pictogram, one muted jewel tone, one shape, one pitch. */
const tiles: Record<DeckSection, { icon: LucideIcon; tone: string; shape: string }> = {
  command: { icon: Radar, tone: "#7fa58b", shape: "circle" },
  fleet: { icon: Users, tone: "#8c8fc4", shape: "squircle" },
  stream: { icon: Radio, tone: "#5f9ea6", shape: "hex" },
  dyno: { icon: Gauge, tone: "#c98d5a", shape: "octa" },
  house: { icon: Landmark, tone: "#a98bb8", shape: "circle" },
  throttle: { icon: Fuel, tone: "#c6735f", shape: "squircle" },
  forge: { icon: Music, tone: "#b58fa0", shape: "hex" },
  mint: { icon: Gem, tone: "#6fae9f", shape: "octa" },
  sales: { icon: Tag, tone: "#d0a65a", shape: "circle" },
  wallets: { icon: Wallet, tone: "#7d97b8", shape: "squircle" },
  queue: { icon: ListOrdered, tone: "#9aa66a", shape: "hex" },
  verifier: { icon: ShieldCheck, tone: "#6c9a78", shape: "octa" },
  contracts: { icon: FileSignature, tone: "#b88a72", shape: "circle" },
  reputation: { icon: Award, tone: "#c9a24f", shape: "squircle" },
  alerts: { icon: BellRing, tone: "#c27a7a", shape: "hex" },
  ledger: { icon: Coins, tone: "#a39566", shape: "octa" },
  runbook: { icon: BookOpen, tone: "#8496a3", shape: "circle" },
};
const count = deckSections.length;
const step = 360 / count;
const pentatonic = [0, 2, 4, 7, 9];
const pitchOf = (i: number) => 220 * 2 ** ((pentatonic[i % 5] + 12 * Math.floor(i / 5)) / 12);
const wrap = (i: number) => (i + count) % count;

type Prefs = { sound: boolean; haptics: boolean };
function readPrefs(): Prefs {
  try {
    return { sound: true, haptics: true, ...JSON.parse(localStorage.getItem("rise-console-prefs") ?? "{}") };
  } catch {
    return { sound: true, haptics: true };
  }
}

/* Warm, low-volume voice: marimba-ish ticks, a two-note chime, a rubbery boing, a rewind swoosh. */
function useVoice(prefs: Prefs) {
  const ctx = useRef<AudioContext | null>(null);
  const tone = useCallback((freq: number, at = 0, len = 0.35, type: OscillatorType = "sine", to?: number, gain = 0.05) => {
    if (!prefs.sound) return;
    try {
      ctx.current ??= new AudioContext();
      const c = ctx.current, t = c.currentTime + at;
      const o = c.createOscillator(), g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + len);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g).connect(c.destination);
      o.start(t);
      o.stop(t + len + 0.02);
    } catch { /* audio unavailable: animation and haptics still carry the cue */ }
  }, [prefs.sound]);
  const buzz = useCallback((pattern: number | number[]) => {
    if (prefs.haptics) navigator.vibrate?.(pattern);
  }, [prefs.haptics]);
  return {
    tick: (i: number) => { tone(pitchOf(i), 0, 0.28); tone(pitchOf(i) * 4, 0, 0.08, "sine", undefined, 0.012); buzz(8); },
    start: () => { tone(392, 0, 0.5, "triangle"); tone(587, 0.12, 0.7, "triangle"); buzz([12, 40, 12]); },
    chime: () => { tone(784, 0, 0.5); tone(1175, 0.1, 0.8); buzz([10, 30, 18]); },
    boing: () => { tone(330, 0, 0.35, "triangle", 140, 0.045); buzz(20); },
    rewind: () => { tone(900, 0, 0.32, "sine", 260, 0.035); buzz([6, 20, 6]); },
  };
}

export type ConsoleSignal = "attention" | "live";
const readWear = (): Partial<Record<DeckSection, number>> => {
  try { return JSON.parse(localStorage.getItem("rise-console-wear") ?? "{}"); } catch { return {}; }
};
/* Enamel wears with real use: about 60 launches of a tab takes it down to bare brass. */
const wearOf = (n = 0) => Math.min(1, Math.log2(1 + n) / 6);

type Props = {
  open: boolean;
  signals?: Partial<Record<DeckSection, ConsoleSignal>>;
  selected: DeckSection | null;
  labels: Record<DeckSection, string>;
  stop: ReactNode;
  onGo: (id: DeckSection) => void;
  onLeave: () => void;
};

export default function ControllerConsole({ open, signals = {}, selected, labels, stop, onGo, onLeave }: Props) {
  const [wear, setWear] = useState(readWear);
  const [awake, setAwake] = useState(false);
  const [index, setIndex] = useState(() => Math.max(0, deckSections.indexOf(selected ?? "command")));
  const [turns, setTurns] = useState(index); // unwrapped, so the dial keeps rotating the short way
  const [trail, setTrail] = useState<number[]>([]);
  const [fx, setFx] = useState<"" | "go" | "boing" | "rewind" | "press">("");
  const [hint, setHint] = useState<"" | "start" | "turn">("");
  const [prefs, setPrefs] = useState(readPrefs);
  const [sheet, setSheet] = useState(false);
  const voice = useVoice(prefs);
  const pending = useRef<ReturnType<typeof setTimeout>>();
  const hold = useRef<ReturnType<typeof setTimeout>>();
  const drag = useRef<{ angle: number; carry: number } | null>(null);
  const plunger = useRef<HTMLButtonElement>(null);
  const dial = useRef<HTMLDivElement>(null);
  const id = deckSections[index];

  useEffect(() => {
    try { localStorage.setItem("rise-console-prefs", JSON.stringify(prefs)); } catch { /* per-viewer convenience only */ }
  }, [prefs]);
  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => (awake ? dial.current : plunger.current)?.focus());
  }, [open, awake]);
  /* The guide hand shows once per new screen, loops silently, then fades. */
  useEffect(() => {
    if (!open) return;
    const key = awake ? "turn" : "start";
    let seen = false;
    try { seen = sessionStorage.getItem("rise-console-hint-" + key) === "1"; sessionStorage.setItem("rise-console-hint-" + key, "1"); } catch { /* show it anyway */ }
    if (seen) return;
    setHint(key);
    const t = setTimeout(() => setHint(""), 4200);
    return () => clearTimeout(t);
  }, [open, awake]);
  useEffect(() => () => { clearTimeout(pending.current); clearTimeout(hold.current); }, []);

  const flash = (kind: typeof fx, ms = 650) => {
    setFx(kind);
    setTimeout(() => setFx(f => (f === kind ? "" : f)), ms);
  };
  const nudge = (dir: 1 | -1) => {
    if (!awake) return wake();
    setHint("");
    setTrail(t => [...t.slice(-49), index]);
    const next = wrap(index + dir);
    setIndex(next);
    setTurns(t => t + dir);
    voice.tick(next);
  };
  function wake() {
    flash("press", 260);
    voice.start();
    setAwake(true);
  }
  const go = () => {
    if (!awake) return wake();
    if (pending.current) return;
    flash("go", 900);
    voice.chime();
    /* 300 ms grace window: OOPS inside it cancels the launch. */
    pending.current = setTimeout(() => {
      pending.current = undefined;
      setWear(w => {
        const next = { ...w, [id]: (w[id] ?? 0) + 1 };
        try { localStorage.setItem("rise-console-wear", JSON.stringify(next)); } catch { /* wear is a per-device keepsake */ }
        return next;
      });
      onGo(id);
    }, 340);
  };
  const oops = () => {
    if (pending.current) {
      clearTimeout(pending.current);
      pending.current = undefined;
      setFx("rewind");
      voice.rewind();
      return;
    }
    if (!awake || !trail.length) {
      flash("boing", 500);
      voice.boing();
      return;
    }
    const back = trail[trail.length - 1];
    setTrail(t => t.slice(0, -1));
    let d = wrap(back - index);
    if (d > count / 2) d -= count;
    setTurns(t => t + d);
    setIndex(back);
    flash("rewind");
    voice.rewind();
  };

  /* Dial: drag around the knob in either direction; every 1/17 turn is one detent. A tap on
     either half nudges once that way. Wheel and arrow keys also step. */
  const angleOf = (e: ReactPointerEvent) => {
    const r = dial.current!.getBoundingClientRect();
    return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
  };
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { angle: angleOf(e), carry: 0 };
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const a = angleOf(e);
    let delta = a - d.angle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    d.angle = a;
    d.carry += delta;
    while (Math.abs(d.carry) >= step) {
      const dir = d.carry > 0 ? 1 : -1;
      d.carry -= dir * step;
      d.carry = d.carry || 0.0001; // marks this gesture as a drag, not a tap
      nudge(dir);
    }
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.carry !== 0) return;
    const r = dial.current!.getBoundingClientRect();
    nudge(e.clientX < r.left + r.width / 2 ? -1 : 1);
  };

  const startHold = () => {
    clearTimeout(hold.current);
    hold.current = setTimeout(() => { setSheet(true); voice.chime(); }, 3000);
  };
  const endHold = () => clearTimeout(hold.current);

  if (!open) return null;
  const visible = [-1, 0, 1].map(o => wrap(index + o));
  return (
    <div className={"rc" + (awake ? " rc-awake" : "") + (fx ? " rc-fx-" + fx : "")} role="dialog" aria-modal="true" aria-label="Pit Lane console"
      onKeyDown={e => {
        if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); nudge(-1); }
        else if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); nudge(1); }
        else if (e.key === "Enter" && e.target === dial.current) { e.preventDefault(); go(); }
        else if (e.key === "Backspace" || (e.key === "Escape" && !sheet)) { e.preventDefault(); oops(); }
        else if (e.key === "Escape") setSheet(false);
      }}>
      <div className="rc-body">
        <div className="rc-top">
        <div className="rc-stop">{stop}</div>

        <div className="rc-marquee" onPointerDown={startHold} onPointerUp={endHold} onPointerLeave={endHold} onPointerCancel={endHold}
          onContextMenu={e => e.preventDefault()} aria-live="polite">
          <span className="rc-bulbs" aria-hidden="true" />
          <strong>{awake ? labels[id] : "PIT LANE"}</strong>
        </div>
        </div>

        <div className="rc-plunger-well">
          <button ref={plunger} type="button" className="rc-plunger" aria-label="Push to start" onClick={wake}>
            <Play aria-hidden="true" />
          </button>
          {hint === "start" && <Pointer className="rc-hand rc-hand-start" aria-hidden="true" />}
        </div>

        <div className="rc-belt" aria-hidden="true">
          {visible.map((t, slot) => {
            const tile = tiles[deckSections[t]];
            const Icon = tile.icon;
            return (
              <span key={slot + "-" + t} className={"rc-tile rc-" + tile.shape + (slot === 1 ? " rc-on" : "")}
                data-signal={signals[deckSections[t]]}
                style={{ "--tone": tile.tone, "--wear": wearOf(wear[deckSections[t]]) } as CSSProperties}
                onClick={() => slot !== 1 && nudge(slot === 0 ? -1 : 1)}>
                <i className="rc-wear" />
                <Icon />
                {signals[deckSections[t]] && <i className="rc-pip" />}
              </span>
            );
          })}
        </div>

        <div className="rc-deck">
          <button type="button" className="rc-dome rc-go" aria-label={"Go: open " + labels[id]} onClick={go}>
            <Play aria-hidden="true" />
          </button>

          <div className="rc-dial-base">
            <span className="rc-ticks" aria-hidden="true">
              {deckSections.map((s, i) => <i key={s} className={(i === index ? "on " : "") + (signals[s] ?? "")} style={{ transform: `rotate(${i * step}deg)` }} />)}
            </span>
            <div ref={dial} className="rc-dial" role="slider" tabIndex={0} aria-label="Choose a tab"
              aria-valuemin={1} aria-valuemax={count} aria-valuenow={index + 1} aria-valuetext={labels[id] + (signals[id] === "attention" ? ", needs attention" : signals[id] === "live" ? ", live" : "")}
              style={{ "--turn": `${turns * step}deg` } as CSSProperties}
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; }}
              onWheel={e => nudge(e.deltaY > 0 || e.deltaX > 0 ? 1 : -1)}>
              <span className="rc-grip" aria-hidden="true" />
            </div>
            {hint === "turn" && <Pointer className="rc-hand rc-hand-turn" aria-hidden="true" />}
          </div>

          <button type="button" className="rc-dome rc-oops" aria-label="Oops: undo" onClick={oops}>
            <Rewind aria-hidden="true" />
          </button>
        </div>

        <div className="rc-plate" aria-label="RISE Pit Lane console, edition 1 of 1">
          <i className="rc-screw" aria-hidden="true" />
          <span aria-hidden="true">RISE · PIT LANE<small>Nº 001 OF 001</small></span>
          <i className="rc-screw" aria-hidden="true" />
        </div>

        {fx === "go" && (
          <span className="rc-confetti" aria-hidden="true">
            {Array.from({ length: 16 }, (_, i) => (
              <i key={i} style={{ "--a": `${i * 22.5}deg`, "--c": tiles[deckSections[(index + i) % count]].tone } as CSSProperties} />
            ))}
          </span>
        )}
      </div>

      {sheet && (
        <div className="rc-sheet" role="dialog" aria-label="Console settings">
          <button type="button" aria-pressed={prefs.sound} onClick={() => setPrefs(p => ({ ...p, sound: !p.sound }))}>
            {prefs.sound ? <Volume2 /> : <VolumeX />} Sound {prefs.sound ? "on" : "off"}
          </button>
          <button type="button" aria-pressed={prefs.haptics} onClick={() => setPrefs(p => ({ ...p, haptics: !p.haptics }))}>
            {prefs.haptics ? <Vibrate /> : <VibrateOff />} Haptics {prefs.haptics ? "on" : "off"}
          </button>
          <button type="button" onClick={() => { setSheet(false); onLeave(); }}>Full cockpit</button>
          <button type="button" onClick={() => setSheet(false)}>Done</button>
        </div>
      )}
    </div>
  );
}
