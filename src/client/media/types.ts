import type { Engine } from "../sync/drift";

/** One playable item on this device. Times are local wall ms (sync/clock localNow). */
export interface Adapter {
  readonly engine: Engine;
  /** Routed through Web Audio: channel routing, EQ, meters and calibration tones apply. */
  readonly dsp: boolean;
  /** Seconds; NaN until known. */
  readonly duration: number;
  /** Source channel count when known (6 = discrete 5.1 source). */
  readonly channels: number;
  /** Visible element to mount (video, YouTube player), if any. */
  readonly view?: HTMLElement;
  /** Load and buffer so a start at `position` can be immediate. Rejects with a person-readable Error. */
  prepare(position: number): Promise<void>;
  /** Make `position` be heard at local time `at`. A past `at` joins late at the matching position. */
  start(at: number, position: number): void;
  pause(): void;
  /** Position (s) being heard now, or null when not playing. */
  heard(): number | null;
  setRate(rate: number): void;
  /** For adapters outside Web Audio (dsp false). */
  setVolume(volume: number, muted: boolean): void;
  destroy(): void;
  onEnded?: () => void;
  onStall?: (stalled: boolean) => void;
  /** Playback was refused by the browser's autoplay policy; a tap is needed. */
  onBlocked?: () => void;
}

/** Resolves when `ev` fires on `el`, rejects on `error` or after `ms`. */
export function waitFor(el: EventTarget, ev: string, ms: number, timeoutMsg: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => () => {
      clearTimeout(t);
      el.removeEventListener(ev, ok);
      el.removeEventListener("error", bad);
      fn();
    };
    const ok = done(resolve);
    const bad = done(() => reject(new Error(mediaErrorText(el))));
    const t = setTimeout(done(() => reject(new Error(timeoutMsg))), ms);
    el.addEventListener(ev, ok);
    el.addEventListener("error", bad);
  });
}

export function mediaErrorText(el: EventTarget): string {
  const code = (el as HTMLMediaElement).error?.code;
  if (code === 4) return "This browser can't play this format, or the link isn't a media file.";
  if (code === 3) return "The file is damaged or uses an unsupported codec.";
  if (code === 2) return "A network error interrupted loading.";
  if (code === 1) return "Loading was aborted.";
  return "The media couldn't be loaded.";
}
