import type { AudioEngine } from "../audio/engine";
import { outputLatencySec } from "../audio/timebase";
import { localNow } from "../sync/clock";
import { mediaErrorText, waitFor, type Adapter } from "./types";

/**
 * <audio>/<video> playback. Used for video, long files, and links without CORS. With CORS the
 * element is routed through Web Audio (DSP on); without it the browser would output silence if
 * routed, so it plays directly and DSP is off.
 */
export class ElementAdapter implements Adapter {
  readonly engine = "element" as const;
  readonly channels = 2;
  readonly el: HTMLMediaElement;
  dsp = false;
  private routed?: MediaElementAudioSourceNode;
  private startTimer?: number;
  private playing = false;
  /** Learned delay between calling play() and audio actually advancing (ms). */
  private startLag = 60;
  onEnded?: () => void;
  onStall?: (stalled: boolean) => void;
  onBlocked?: () => void;

  constructor(
    private audio: AudioEngine,
    private src: string,
    video: boolean,
    private cors: boolean,
  ) {
    this.el = document.createElement(video ? "video" : "audio");
    this.el.preload = "auto";
    this.el.setAttribute("playsinline", "");
    if (video) this.el.className = "media-video";
    if ("preservesPitch" in this.el) this.el.preservesPitch = true;
    this.el.addEventListener("ended", () => {
      this.playing = false;
      this.onEnded?.();
    });
    this.el.addEventListener("waiting", () => this.playing && this.onStall?.(true));
    this.el.addEventListener("playing", () => this.onStall?.(false));
  }

  get view() {
    return this.el instanceof HTMLVideoElement ? this.el : undefined;
  }

  get duration() {
    return this.el.duration;
  }

  async prepare(position: number) {
    if (!this.el.src) {
      if (this.cors) this.el.crossOrigin = "anonymous";
      this.el.src = this.src;
      try {
        await waitFor(this.el, "loadedmetadata", 20_000, "The media took too long to start loading.");
      } catch (e) {
        if (!this.cors) throw e;
        // CORS was advertised but the media request failed with it: retry plainly, without DSP.
        this.cors = false;
        this.el.removeAttribute("crossorigin");
        this.el.src = this.src;
        await waitFor(this.el, "loadedmetadata", 20_000, "The media took too long to start loading.");
      }
      if (this.cors && !this.routed) {
        this.routed = this.audio.ctx.createMediaElementSource(this.el);
        this.routed.connect(this.audio.input);
        this.dsp = true;
      }
    }
    if (Math.abs(this.el.currentTime - position) > 0.05) this.el.currentTime = position;
    if (this.el.readyState < 3) await waitFor(this.el, "canplay", 30_000, "The media is buffering too slowly.").catch((e) => {
      if (this.el.error) throw new Error(mediaErrorText(this.el));
      throw e;
    });
  }

  start(at: number, position: number) {
    clearTimeout(this.startTimer);
    this.el.playbackRate = 1;
    const wait = at - localNow() - this.startLag;
    if (wait > 0) {
      if (Math.abs(this.el.currentTime - position) > 0.02) this.el.currentTime = position;
      this.startTimer = window.setTimeout(() => this.go(), wait);
    } else {
      this.el.currentTime = position + (localNow() - at + this.startLag) / 1000;
      this.go();
    }
  }

  private go() {
    const called = localNow();
    this.playing = true;
    this.el.play().then(
      () => {
        // Learn how late play() really starts, to schedule the next start better.
        const lag = localNow() - called;
        if (lag > 0 && lag < 500) this.startLag = this.startLag * 0.7 + lag * 0.3;
      },
      (e: DOMException) => {
        this.playing = false;
        if (e.name === "NotAllowedError") this.onBlocked?.();
      },
    );
  }

  heard(): number | null {
    if (!this.playing || this.el.paused) return null;
    return this.el.currentTime - (this.dsp ? outputLatencySec(this.audio.ctx) : 0);
  }

  setRate(rate: number) {
    this.el.playbackRate = rate;
  }

  pause() {
    clearTimeout(this.startTimer);
    this.playing = false;
    this.el.pause();
  }

  setVolume(volume: number, muted: boolean) {
    if (this.dsp) return; // the Web Audio master handles it
    this.el.volume = volume ** 2;
    this.el.muted = muted;
  }

  destroy() {
    this.pause();
    this.routed?.disconnect();
    if (this.src.startsWith("blob:")) URL.revokeObjectURL(this.src);
    this.el.removeAttribute("src");
    this.el.load();
    this.el.remove();
  }
}
