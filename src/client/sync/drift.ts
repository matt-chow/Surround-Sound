import type { Correction, Mode } from "../../shared/protocol";

/** buffer: decoded audio on the Web Audio clock (sample-accurate). element: <audio>/<video>. youtube: IFrame player. */
export type Engine = "buffer" | "element" | "youtube";

export interface Policy {
  /** Drift inside this band is left alone (measurement noise). */
  deadbandMs: number;
  /** Up to this, nudge playback rate; beyond, jump. 0 = never nudge. */
  smoothMaxMs: number;
  /** Largest rate change, as a fraction (0.003 = 0.3%, about 5 cents if pitch is not preserved). */
  maxRate: number;
  /** Seconds to close the gap when nudging. */
  horizonSec: number;
}

const POLICIES: Record<Engine, Record<Mode, Policy>> = {
  buffer: {
    physical: { deadbandMs: 2, smoothMaxMs: 40, maxRate: 0.003, horizonSec: 4 },
    remote: { deadbandMs: 25, smoothMaxMs: 250, maxRate: 0.003, horizonSec: 8 },
  },
  element: {
    physical: { deadbandMs: 12, smoothMaxMs: 150, maxRate: 0.02, horizonSec: 2 },
    remote: { deadbandMs: 60, smoothMaxMs: 500, maxRate: 0.04, horizonSec: 4 },
  },
  // The IFrame player offers no fine rate control and no sample-accurate clock: jump only.
  youtube: {
    physical: { deadbandMs: 80, smoothMaxMs: 0, maxRate: 0, horizonSec: 1 },
    remote: { deadbandMs: 200, smoothMaxMs: 0, maxRate: 0, horizonSec: 1 },
  },
};

export const policyFor = (engine: Engine, mode: Mode) => POLICIES[engine][mode];

/** Target accuracy shown to people, per engine and mode. Never more precise than we can measure. */
export const targetMs = (engine: Engine, mode: Mode) => (mode === "remote" ? 250 : engine === "buffer" ? 10 : engine === "element" ? 30 : 100);

export type Action = { kind: "none"; rate: 1 } | { kind: "rate"; rate: number } | { kind: "seek" };

/** driftMs: actual minus expected; positive means this device is ahead. */
export function decide(driftMs: number, engine: Engine, mode: Mode, correction: Correction): Action {
  const p = policyFor(engine, mode);
  const a = Math.abs(driftMs);
  if (a <= p.deadbandMs) return { kind: "none", rate: 1 };
  if (correction === "smooth" && p.smoothMaxMs > 0 && a <= p.smoothMaxMs) {
    const r = Math.max(-p.maxRate, Math.min(p.maxRate, driftMs / 1000 / p.horizonSec));
    return { kind: "rate", rate: 1 - r };
  }
  return { kind: "seek" };
}

/** Rolling median, to keep a noisy currentTime from triggering corrections. */
export class Smoother {
  private xs: number[] = [];
  constructor(private n = 5) {}
  push(x: number) {
    this.xs.push(x);
    if (this.xs.length > this.n) this.xs.shift();
    const s = [...this.xs].sort((a, b) => a - b);
    return s[s.length >> 1];
  }
  reset() {
    this.xs = [];
  }
}
