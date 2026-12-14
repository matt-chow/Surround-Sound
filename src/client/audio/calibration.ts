/**
 * Calibration: synchronized test clicks, speaker identification chimes, and the experimental
 * microphone measurement. Microphone audio is processed in memory on the measuring device only,
 * never stored or sent; only the resulting millisecond numbers are shared.
 */
import { localNow } from "../sync/clock";
import type { AudioEngine } from "./engine";
import { ctxTimeAt } from "./timebase";

export const SPEED_OF_SOUND = 343; // m/s at ~20 °C

/** Context render time for something that should be *heard* at local time `at`. */
function renderTime(ctx: AudioContext, at: number) {
  return ctxTimeAt(ctx, at) + (ctx.currentTime - ctxTimeAt(ctx, localNow()));
}

function playBuffer(audio: AudioEngine, buf: AudioBuffer, at: number) {
  const src = new AudioBufferSourceNode(audio.ctx, { buffer: buf });
  src.connect(audio.master); // after routing: every device hears its test tone even as a sub or "off"
  src.start(Math.max(audio.ctx.currentTime + 0.01, renderTime(audio.ctx, at)));
}

function click(sr: number): AudioBuffer {
  const n = Math.round(sr * 0.012);
  const buf = new AudioBuffer({ length: n, sampleRate: sr });
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.sin((2 * Math.PI * 2000 * i) / sr) * Math.exp(-i / (sr * 0.002)) * 0.9;
  return buf;
}

function chime(sr: number): AudioBuffer {
  const n = Math.round(sr * 0.9);
  const buf = new AudioBuffer({ length: n, sampleRate: sr });
  const d = buf.getChannelData(0);
  [660, 880, 990].forEach((f, k) => {
    const s0 = Math.round(sr * 0.25 * k);
    for (let i = s0; i < n; i++) d[i] += Math.sin((2 * Math.PI * f * (i - s0)) / sr) * Math.exp(-(i - s0) / (sr * 0.12)) * 0.3;
  });
  return buf;
}

/** Eight clicks, half a second apart, starting at local time `at`. Every device plays the same schedule. */
export function playClicks(audio: AudioEngine, at: number) {
  const b = click(audio.ctx.sampleRate);
  for (let i = 0; i < 8; i++) playBuffer(audio, b, at + i * 500);
}

export function playChime(audio: AudioEngine, at: number) {
  playBuffer(audio, chime(audio.ctx.sampleRate), at);
}

// ---------- microphone measurement ----------

export const CHIRP_MS = 30;
const SEARCH_MS = 200;

/** Hann-windowed linear sweep 1.5 to 6 kHz: a sharp, unambiguous correlation peak. */
export function makeChirp(sr: number): Float32Array {
  const n = Math.round((sr * CHIRP_MS) / 1000);
  const out = new Float32Array(n);
  const f0 = 1500;
  const f1 = 6000;
  const T = n / sr;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const phase = 2 * Math.PI * (f0 * t + ((f1 - f0) / (2 * T)) * t * t);
    out[i] = Math.sin(phase) * 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  return out;
}

export function playChirp(audio: AudioEngine, at: number) {
  const c = makeChirp(audio.ctx.sampleRate);
  const buf = new AudioBuffer({ length: c.length, sampleRate: audio.ctx.sampleRate });
  buf.copyToChannel(c as Float32Array<ArrayBuffer>, 0);
  playBuffer(audio, buf, at);
}

/** Cross-correlation peak of `tpl` within signal[from, to). psr: peak over RMS of the correlation (higher = clearer). */
export function correlate(signal: Float32Array, tpl: Float32Array, from: number, to: number): { index: number; psr: number } {
  from = Math.max(0, from);
  to = Math.min(signal.length - tpl.length, to);
  let best = -Infinity;
  let index = -1;
  let sumSq = 0;
  let count = 0;
  for (let i = from; i < to; i++) {
    let acc = 0;
    for (let j = 0; j < tpl.length; j++) acc += signal[i + j] * tpl[j];
    const a = Math.abs(acc);
    sumSq += a * a;
    count++;
    if (a > best) {
      best = a;
      index = i;
    }
  }
  const rms = Math.sqrt(sumSq / Math.max(1, count));
  return { index, psr: rms > 0 ? best / rms : 0 };
}

/** Map a peak-to-RMS ratio to 0..1. Below ~4 the peak is indistinguishable from noise. */
export const confidence = (psr: number) => Math.max(0, Math.min(1, (psr - 4) / 10));

export interface Measured {
  id: string;
  /** Arrival minus scheduled time, ms. Includes everything unknown: output latency error, distance, mic input latency (common to all). */
  residualMs: number;
  confidence: number;
}

/**
 * New offsets that make every speaker arrive together at the microphone: delay the early ones to
 * match the latest, then shift so the smallest offset is zero. Low-confidence results keep their offset.
 */
export function solveOffsets(measured: Measured[], current: Record<string, number>, minConfidence = 0.35): Record<string, number> {
  const good = measured.filter((m) => m.confidence >= minConfidence);
  const out: Record<string, number> = {};
  if (!good.length) return out;
  const latest = Math.max(...good.map((m) => m.residualMs));
  for (const m of good) out[m.id] = (current[m.id] ?? 0) + (latest - m.residualMs);
  const min = Math.min(...Object.values(out));
  for (const k in out) out[k] = Math.round((out[k] - min) * 10) / 10;
  return out;
}

const WORKLET = `
class Rec extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage({ frame: currentFrame, data: ch.slice(0) });
    return true;
  }
}
registerProcessor("ss-recorder", Rec);`;

/** Microphone capture into memory with sample-frame timestamps. Stop releases the microphone. */
export class MicRecorder {
  private chunks: { frame: number; data: Float32Array }[] = [];
  private node?: AudioWorkletNode;
  private stream?: MediaStream;
  private srcNode?: MediaStreamAudioSourceNode;

  constructor(private ctx: AudioContext) {}

  static supported() {
    return !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== "undefined";
  }

  async open() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.srcNode = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "ss-recorder");
    this.node.port.onmessage = (e) => this.chunks.push(e.data);
    // Must reach the destination to be pulled; a zero gain keeps it silent.
    this.srcNode.connect(this.node).connect(new GainNode(this.ctx, { gain: 0 })).connect(this.ctx.destination);
  }

  /** Samples captured between local times [from, to], with the local time of the first sample. */
  take(from: number, to: number): { samples: Float32Array; startLocal: number } {
    // Map context frames to local time using the render clock right now.
    const nowLocal = localNow();
    const nowCtx = this.ctx.currentTime;
    const sr = this.ctx.sampleRate;
    const toLocal = (frame: number) => nowLocal + (frame / sr - nowCtx) * 1000;
    const kept = this.chunks.filter((c) => toLocal(c.frame + c.data.length) >= from && toLocal(c.frame) <= to);
    const total = kept.reduce((a, c) => a + c.data.length, 0);
    const samples = new Float32Array(total);
    let o = 0;
    for (const c of kept) {
      samples.set(c.data, o);
      o += c.data.length;
    }
    return { samples, startLocal: kept.length ? toLocal(kept[0].frame) : from };
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.srcNode?.disconnect();
    this.node?.disconnect();
    this.chunks = [];
    this.stream = undefined;
  }
}

/** Find each scheduled chirp in a recording. `expected` = local time each device's chirp should arrive. */
export function analyse(rec: { samples: Float32Array; startLocal: number }, sr: number, expected: { id: string; at: number }[]): Measured[] {
  const tpl = makeChirp(sr);
  const idx = (local: number) => Math.round(((local - rec.startLocal) / 1000) * sr);
  const win = Math.round((SEARCH_MS / 1000) * sr);
  return expected.map(({ id, at }) => {
    const centre = idx(at);
    const r = correlate(rec.samples, tpl, centre - win, centre + win);
    if (r.index < 0) return { id, residualMs: 0, confidence: 0 };
    return { id, residualMs: ((r.index - centre) / sr) * 1000, confidence: confidence(r.psr) };
  });
}

// ---------- placement ----------

export interface Placed {
  id: string;
  x: number;
  y: number;
}

/**
 * From a room plan (0..1 coordinates, front of the room at the top): which channel each speaker
 * suits, its distance to the listening spot, and the delay that would align arrivals there.
 * Distance delay is an *estimate* from the plan, not a measurement.
 */
export function placementAdvice(devices: Placed[], listener: { x: number; y: number }, room: { w: number; h: number }) {
  const rows = devices.map((d) => {
    const dx = (d.x - listener.x) * room.w;
    const dy = (d.y - listener.y) * room.h;
    const dist = Math.hypot(dx, dy);
    const angle = (Math.atan2(dx, -dy) * 180) / Math.PI; // 0 = straight ahead, + = right
    const a = Math.abs(angle);
    const role = a <= 12 ? "C" : a <= 75 ? (angle < 0 ? "L" : "R") : angle < 0 ? "SL" : "SR";
    return { id: d.id, dist, angle, role: role as "C" | "L" | "R" | "SL" | "SR", acousticMs: (dist / SPEED_OF_SOUND) * 1000 };
  });
  const far = Math.max(0, ...rows.map((r) => r.acousticMs));
  return rows.map((r) => ({ ...r, alignMs: Math.round((far - r.acousticMs) * 10) / 10 }));
}
