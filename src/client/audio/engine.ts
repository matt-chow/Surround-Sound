/** The device's one AudioContext. Sources connect to `input`; the DSP chain (audio/graph.ts) sits between input and the speakers. */
export class AudioEngine {
  readonly ctx: AudioContext;
  readonly input: GainNode;
  readonly master: GainNode;
  readonly analyser: AnalyserNode;
  /** The node the chain ends in; graph.ts rebuilds what sits between input and this. */
  readonly out: GainNode;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: "playback" });
    this.input = new GainNode(this.ctx); // "max" channel mode: a 5.1 source stays 6 channels for discrete routing
    this.out = new GainNode(this.ctx);
    this.master = new GainNode(this.ctx, { gain: 0.8 });
    this.analyser = new AnalyserNode(this.ctx, { fftSize: 1024, smoothingTimeConstant: 0.6 });
    this.input.connect(this.out);
    this.out.connect(this.master).connect(this.analyser);
    this.master.connect(this.ctx.destination);
  }

  get running() {
    return this.ctx.state === "running";
  }

  /** Must run inside a user gesture on most browsers (autoplay policy). */
  async unlock() {
    if (this.ctx.state !== "running") await this.ctx.resume().catch(() => {});
    // A one-sample silent buffer completes the unlock on iOS Safari.
    const src = new AudioBufferSourceNode(this.ctx, { buffer: this.ctx.createBuffer(1, 1, this.ctx.sampleRate) });
    src.connect(this.ctx.destination);
    src.start();
    return this.running;
  }

  setVolume(volume: number, muted: boolean) {
    this.master.gain.setTargetAtTime(muted ? 0 : volume ** 2, this.ctx.currentTime, 0.03); // squared: closer to perceived loudness
  }
}
