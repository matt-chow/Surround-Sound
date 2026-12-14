import type { AudioEngine } from "../audio/engine";
import { ctxTimeAt } from "../audio/timebase";
import { localNow } from "../sync/clock";
import type { Adapter } from "./types";

/**
 * Decoded audio played on the Web Audio clock: the precise engine. Starts are scheduled to the
 * sample, and drift against the room clock is corrected with tiny playbackRate changes.
 */
export class BufferAdapter implements Adapter {
  readonly engine = "buffer" as const;
  readonly dsp = true;
  duration = NaN;
  channels = 2;
  private buffer?: AudioBuffer;
  private src?: AudioBufferSourceNode;
  /** Context time (as heard) when `basePos` was playing, and the rate since then. */
  private baseCtx = 0;
  private basePos = 0;
  private rate = 1;
  onEnded?: () => void;

  constructor(
    private audio: AudioEngine,
    private load: () => Promise<ArrayBuffer>,
  ) {}

  async prepare(): Promise<void> {
    if (this.buffer) return;
    const data = await this.load();
    try {
      this.buffer = await this.audio.ctx.decodeAudioData(data);
    } catch {
      throw new Error("This browser couldn't decode the audio file.");
    }
    this.duration = this.buffer.duration;
    this.channels = this.buffer.numberOfChannels;
  }

  start(at: number, position: number) {
    if (!this.buffer) return;
    this.stopSource();
    const ctx = this.audio.ctx;
    let when = ctxTimeAt(ctx, at);
    // How far "heard" time trails render time right now; scheduling happens in render time.
    const lag = ctx.currentTime - ctxTimeAt(ctx, localNow());
    let startAt = when + lag;
    const earliest = ctx.currentTime + 0.03;
    if (startAt < earliest) {
      position += (earliest - startAt) * this.rate;
      when += earliest - startAt;
      startAt = earliest;
    }
    if (position >= this.buffer.duration) return;
    const src = new AudioBufferSourceNode(ctx, { buffer: this.buffer, playbackRate: this.rate });
    src.connect(this.audio.input);
    src.onended = () => {
      if (this.src === src) {
        this.src = undefined;
        this.onEnded?.();
      }
    };
    src.start(startAt, Math.max(0, position));
    this.src = src;
    this.baseCtx = when;
    this.basePos = position;
  }

  heard(): number | null {
    if (!this.src) return null;
    const now = ctxTimeAt(this.audio.ctx, localNow());
    if (now < this.baseCtx) return null; // scheduled, not audible yet
    return this.basePos + (now - this.baseCtx) * this.rate;
  }

  setRate(rate: number) {
    if (!this.src || rate === this.rate) return;
    const pos = this.heard();
    if (pos !== null) {
      this.basePos = pos;
      this.baseCtx = ctxTimeAt(this.audio.ctx, localNow());
    }
    this.rate = rate;
    this.src.playbackRate.setValueAtTime(rate, this.audio.ctx.currentTime);
  }

  pause() {
    this.stopSource();
  }

  setVolume() {}

  destroy() {
    this.stopSource();
    this.buffer = undefined;
  }

  private stopSource() {
    const s = this.src;
    this.src = undefined;
    this.rate = 1;
    try {
      s?.stop();
    } catch {
      /* never started */
    }
    s?.disconnect();
  }
}
