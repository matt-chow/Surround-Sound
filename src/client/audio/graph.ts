/**
 * Per-device signal chain between the source and the speakers:
 * channel routing (role) -> bass management -> optional surround processing -> 3-band EQ -> balance.
 *
 * Stereo sources: roles other than L/R/full are *derived* from two channels (a passive matrix), so
 * "5.1" here is virtual surround, never discrete. A real 6-channel source (decoded 5.1) is routed
 * discretely, one channel per role, and the UI says which one is happening.
 */
import { LAYOUT_ROLES, type Layout, type Role } from "../../shared/protocol";
import type { AudioEngine } from "./engine";

export interface Mix {
  /** Gain per source channel (stereo: [L, R]; discrete: [L, R, C, LFE, SL, SR]). */
  gains: number[];
  /** true: source keeps its own stereo image. */
  stereo: boolean;
  lowpassHz?: number;
  highpassHz?: number;
  /** Surround processing for derived rear channels: a short delay and a darker tone (Haas + rolloff). */
  delayMs?: number;
  rearLowpassHz?: number;
  discrete: boolean;
}

export interface MixOptions {
  layout: Layout;
  crossoverHz: number;
  surroundFx: boolean;
}

const DISCRETE_INDEX: Partial<Record<Role, number>> = { L: 0, R: 1, C: 2, LFE: 3, SL: 4, SR: 5 };

export function roleMix(role: Role, sourceChannels: number, o: MixOptions): Mix {
  const managed = LAYOUT_ROLES[o.layout].includes("LFE") && role !== "LFE" && role !== "full" && role !== "M";
  const hp = managed ? o.crossoverHz : undefined;
  const discrete = sourceChannels >= 6 && role in DISCRETE_INDEX;
  if (role === "off") return { gains: [0, 0], stereo: false, discrete: false };
  if (role === "full") return { gains: [1, 1], stereo: true, discrete: false };
  if (discrete) {
    const gains = [0, 0, 0, 0, 0, 0];
    gains[DISCRETE_INDEX[role]!] = 1;
    return { gains, stereo: false, discrete: true, highpassHz: hp, lowpassHz: role === "LFE" ? o.crossoverHz : undefined };
  }
  const fx = o.surroundFx ? { delayMs: 12, rearLowpassHz: 7000 } : {};
  switch (role) {
    case "M":
      return { gains: [0.5, 0.5], stereo: false, discrete: false };
    case "L":
      return { gains: [1, 0], stereo: false, discrete: false, highpassHz: hp };
    case "R":
      return { gains: [0, 1], stereo: false, discrete: false, highpassHz: hp };
    case "C":
      return { gains: [0.5, 0.5], stereo: false, discrete: false, highpassHz: hp };
    case "LFE":
      return { gains: [0.5, 0.5], stereo: false, discrete: false, lowpassHz: o.crossoverHz };
    // Rear = mostly the side's own channel minus some of the other: extracts ambience (difference signal).
    case "SL":
      return { gains: [0.7, -0.5], stereo: false, discrete: false, highpassHz: hp, ...fx };
    case "SR":
      return { gains: [-0.5, 0.7], stereo: false, discrete: false, highpassHz: hp, ...fx };
  }
}

export interface Eq {
  low: number;
  mid: number;
  high: number;
}

export const EQ_PRESETS: Record<string, Eq> = {
  Flat: { low: 0, mid: 0, high: 0 },
  Warm: { low: 3, mid: -1, high: -2 },
  Bright: { low: -1, mid: 0, high: 4 },
  Vocal: { low: -2, mid: 3, high: 1 },
  "Bass boost": { low: 6, mid: 0, high: 0 },
  Night: { low: -5, mid: 1, high: -2 },
};

/** Rebuilds the routing when role/source/layout change; EQ and balance update in place. */
export class Dsp {
  private nodes: AudioNode[] = [];
  private low: BiquadFilterNode;
  private mid: BiquadFilterNode;
  private high: BiquadFilterNode;
  private pan: StereoPannerNode;
  private key = "";
  mix?: Mix;

  constructor(private audio: AudioEngine) {
    const ctx = audio.ctx;
    this.low = new BiquadFilterNode(ctx, { type: "lowshelf", frequency: 200 });
    this.mid = new BiquadFilterNode(ctx, { type: "peaking", frequency: 1000, Q: 0.8 });
    this.high = new BiquadFilterNode(ctx, { type: "highshelf", frequency: 4000 });
    this.pan = new StereoPannerNode(ctx);
    this.low.connect(this.mid).connect(this.high).connect(this.pan).connect(audio.out);
    audio.input.disconnect();
    this.route("full", 2, { layout: "full", crossoverHz: 100, surroundFx: true });
  }

  route(role: Role, sourceChannels: number, o: MixOptions) {
    const key = JSON.stringify([role, sourceChannels >= 6, o]);
    if (key === this.key) return;
    this.key = key;
    const ctx = this.audio.ctx;
    this.nodes.forEach((n) => n.disconnect());
    this.audio.input.disconnect();
    this.nodes = [];
    const mix = (this.mix = roleMix(role, sourceChannels, o));
    const keep = <T extends AudioNode>(n: T) => (this.nodes.push(n), n);

    if (role === "off") return;
    // Down to stereo first ("speakers" downmix) unless routing a discrete multichannel source.
    const down = keep(new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers" }));
    if (mix.stereo) {
      this.audio.input.connect(down).connect(this.low);
      return;
    }
    const n = mix.discrete ? 6 : 2;
    const split = keep(new ChannelSplitterNode(ctx, { numberOfOutputs: n }));
    if (mix.discrete) this.audio.input.connect(split);
    else this.audio.input.connect(down).connect(split);
    const sum = keep(new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit" }));
    mix.gains.forEach((g, i) => g && split.connect(keep(new GainNode(ctx, { gain: g })), i).connect(sum));
    let tail: AudioNode = sum;
    const chain = (node: AudioNode) => (tail = tail.connect(keep(node)));
    if (mix.highpassHz) chain(new BiquadFilterNode(ctx, { type: "highpass", frequency: mix.highpassHz, Q: 0.707 }));
    if (mix.lowpassHz) {
      chain(new BiquadFilterNode(ctx, { type: "lowpass", frequency: mix.lowpassHz, Q: 0.707 }));
      chain(new BiquadFilterNode(ctx, { type: "lowpass", frequency: mix.lowpassHz, Q: 0.707 })); // 4th order: keep voices out of the sub
    }
    if (mix.delayMs) chain(new DelayNode(ctx, { delayTime: mix.delayMs / 1000 }));
    if (mix.rearLowpassHz) chain(new BiquadFilterNode(ctx, { type: "lowpass", frequency: mix.rearLowpassHz }));
    // Mono into a stereo chain plays on both of this device's speakers.
    tail.connect(this.low);
  }

  setEq(eq: Eq) {
    const t = this.audio.ctx.currentTime;
    this.low.gain.setTargetAtTime(eq.low, t, 0.05);
    this.mid.gain.setTargetAtTime(eq.mid, t, 0.05);
    this.high.gain.setTargetAtTime(eq.high, t, 0.05);
  }

  setBalance(b: number) {
    this.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, b)), this.audio.ctx.currentTime, 0.05);
  }
}
