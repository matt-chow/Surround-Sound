import { localNow } from "../sync/clock";

/**
 * Map between local wall time (ms, performance-based) and an AudioContext's clock, as *heard*:
 * getOutputTimestamp tells which context time is leaving the speakers right now, so output latency
 * the browser knows about is included. Older browsers fall back to currentTime minus reported latency.
 */
export function ctxTimeAt(ctx: AudioContext, local: number): number {
  const ts = ctx.getOutputTimestamp?.();
  if (ts?.performanceTime && ts.contextTime) return ts.contextTime + (local - (performance.timeOrigin + ts.performanceTime)) / 1000;
  return ctx.currentTime - outputLatencySec(ctx) + (local - localNow()) / 1000;
}

export const outputLatencySec = (ctx: AudioContext) => (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
