import { localNow } from "../sync/clock";
import type { Adapter } from "./types";

/**
 * YouTube through the official IFrame Player API. Every device streams on its own and the player
 * stays visible, as the API terms require. No extraction, no download, ads are left alone.
 * The audio never enters Web Audio, so routing/EQ/calibration tones are unavailable (dsp = false).
 */

interface YTPlayer {
  loadVideoById(o: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  setVolume(v: number): void;
  destroy(): void;
}
declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, o: object) => YTPlayer };
    onYouTubeIframeAPIReady?: () => void;
  }
}

const S = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

let apiLoading: Promise<void> | undefined;
function loadApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  apiLoading ??= new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve();
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => {
      apiLoading = undefined;
      reject(new Error("Couldn't load the YouTube player. A content blocker or network filter may be blocking youtube.com."));
    };
    document.head.append(s);
  });
  return apiLoading;
}

const ERRORS: Record<number, string> = {
  2: "That YouTube link isn't valid.",
  5: "YouTube couldn't play this video in this browser.",
  100: "This video is private, removed, or unavailable here.",
  101: "The video's owner doesn't allow playback on other sites.",
  150: "The video's owner doesn't allow playback on other sites.",
};

export class YouTubeAdapter implements Adapter {
  readonly engine = "youtube" as const;
  readonly dsp = false;
  readonly channels = 2;
  readonly view: HTMLElement;
  private player?: YTPlayer;
  private state = -1;
  private wantPlaying = false;
  private startTimer?: number;
  private blockTimer?: number;
  private volume = 80;
  private muted = false;
  /** Learned delay from playVideo() to the video actually running (ms). */
  private startLag = 250;
  private stateWaiters: ((s: number) => void)[] = [];
  private fatal?: string;
  onEnded?: () => void;
  onStall?: (stalled: boolean) => void;
  onBlocked?: () => void;

  constructor(private videoId: string) {
    this.view = document.createElement("div");
    this.view.className = "yt-frame";
    this.view.append(document.createElement("div"));
  }

  get duration() {
    const d = this.player?.getDuration?.();
    return d && d > 0 ? d : NaN;
  }

  async prepare(position: number) {
    if (this.fatal) throw new Error(this.fatal);
    if (!this.player) {
      await loadApi();
      await new Promise<void>((resolve, reject) => {
        this.player = new window.YT!.Player(this.view.firstElementChild as HTMLElement, {
          width: "100%",
          height: "100%",
          playerVars: { playsinline: 1, controls: 0, disablekb: 1, rel: 0, fs: 0, iv_load_policy: 3, origin: location.origin },
          events: {
            onReady: () => resolve(),
            onStateChange: (e: { data: number }) => this.onState(e.data),
            onError: (e: { data: number }) => {
              this.fatal = ERRORS[e.data] ?? "YouTube couldn't play this video.";
              reject(new Error(this.fatal));
              this.stateWaiters.forEach((w) => w(-2));
            },
          },
        });
        setTimeout(() => reject(new Error("The YouTube player didn't start. Check your connection.")), 20_000);
      });
      // Buffer by playing muted (always allowed), then pause at the start point.
      this.player!.mute();
      this.player!.loadVideoById({ videoId: this.videoId, startSeconds: position });
      await this.until((s) => s === S.PLAYING, 20_000, "The YouTube video is taking too long to buffer.");
      this.player!.pauseVideo();
    }
    if (this.fatal) throw new Error(this.fatal);
    this.player!.seekTo(position, true);
    if (!this.muted) this.player!.unMute();
  }

  start(at: number, position: number) {
    const p = this.player;
    if (!p) return;
    clearTimeout(this.startTimer);
    this.wantPlaying = true;
    const wait = at - localNow() - this.startLag;
    const go = () => {
      const lateBy = Math.max(0, localNow() + this.startLag - at) / 1000;
      if (lateBy > 0.05 || Math.abs(p.getCurrentTime() - position) > 0.1) p.seekTo(position + lateBy, true);
      const called = localNow();
      p.playVideo();
      this.until((s) => s === S.PLAYING, 3000, "")
        .then(() => {
          const lag = localNow() - called;
          if (lag > 30 && lag < 1500) this.startLag = this.startLag * 0.7 + lag * 0.3;
        })
        .catch(() => {});
      // Not playing after a while with nothing loading: the browser refused unmuted playback.
      clearTimeout(this.blockTimer);
      this.blockTimer = window.setTimeout(() => {
        if (this.wantPlaying && this.state !== S.PLAYING && this.state !== S.BUFFERING) this.onBlocked?.();
      }, 2500);
    };
    if (wait > 0) this.startTimer = window.setTimeout(go, wait);
    else go();
  }

  heard(): number | null {
    if (!this.player || this.state !== S.PLAYING) return null;
    return this.player.getCurrentTime();
  }

  setRate() {
    /* IFrame API only offers coarse rates (0.25 steps): correction is by seeking */
  }

  pause() {
    clearTimeout(this.startTimer);
    this.wantPlaying = false;
    this.player?.pauseVideo();
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = Math.round(volume * 100);
    this.muted = muted;
    if (!this.player) return;
    this.player.setVolume(this.volume);
    if (muted) this.player.mute();
    else if (this.state === S.PLAYING || this.state === S.PAUSED) this.player.unMute();
  }

  destroy() {
    clearTimeout(this.startTimer);
    clearTimeout(this.blockTimer);
    this.player?.destroy();
    this.view.remove();
  }

  private onState(s: number) {
    const was = this.state;
    this.state = s;
    // Paused from outside the room (lock screen, media keys) while the room plays: play on; drift correction then re-aligns.
    if (s === S.PAUSED && was === S.PLAYING && this.wantPlaying) this.player?.playVideo();
    this.stateWaiters.forEach((w) => w(s));
    if (s === S.ENDED) {
      this.wantPlaying = false;
      this.onEnded?.();
    }
    if (s === S.BUFFERING && this.wantPlaying) this.onStall?.(true);
    if (s === S.PLAYING) this.onStall?.(false);
  }

  private until(pred: (s: number) => boolean, ms: number, msg: string): Promise<void> {
    if (pred(this.state)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const w = (s: number) => {
        if (s === -2) return finish(() => reject(new Error(this.fatal)));
        if (pred(s)) finish(resolve);
      };
      const finish = (f: () => void) => {
        clearTimeout(t);
        this.stateWaiters = this.stateWaiters.filter((x) => x !== w);
        f();
      };
      const t = setTimeout(() => finish(() => reject(new Error(msg))), ms);
      this.stateWaiters.push(w);
    });
  }
}
