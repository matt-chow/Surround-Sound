import type { QueueItem } from "../../shared/protocol";
import type { AudioEngine } from "../audio/engine";
import { BufferAdapter } from "./buffer";
import { ElementAdapter } from "./element";
import type { FileShare } from "./p2p";
import { waitFor, type Adapter } from "./types";
import { YouTubeAdapter } from "./youtube";

export interface Probe {
  cors: boolean;
  type: string;
  size?: number;
  video: boolean;
  /** "" = this browser says it can't play the type. */
  support: CanPlayTypeResult | "unknown";
}

const VIDEO_EXT = /\.(mp4|m4v|webm|mov|ogv)(\?|#|$)/i;
const EXT_TYPE: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg; codecs=opus", wav: "audio/wav", flac: "audio/flac", webm: "video/webm", mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime" };

/** What we can learn about a link before playing it: CORS, type, size, and whether this browser can play it. */
export async function probeUrl(url: string): Promise<Probe> {
  let cors = false;
  let type = "";
  let size: number | undefined;
  for (const init of [{ method: "HEAD" }, { headers: { Range: "bytes=0-1" } }] as RequestInit[]) {
    try {
      const r = await fetch(url, { ...init, mode: "cors", cache: "no-store" });
      void r.body?.cancel();
      if (!r.ok && r.status !== 206) continue;
      cors = true;
      type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      const range = r.headers.get("content-range")?.match(/\/(\d+)$/);
      size = range ? Number(range[1]) : Number(r.headers.get("content-length")) || undefined;
      break;
    } catch {
      /* no CORS, or network error: element playback may still work */
    }
  }
  const ext = url.split(/[?#]/)[0].split(".").pop()?.toLowerCase() ?? "";
  if (!type || type === "application/octet-stream" || type === "binary/octet-stream") type = EXT_TYPE[ext] ?? "";
  if (type.startsWith("text/") || type.includes("html")) type = "text/html";
  const video = type.startsWith("video/") || (!type && VIDEO_EXT.test(url));
  const support = type === "text/html" ? "" : type ? document.createElement(video ? "video" : "audio").canPlayType(type) : "unknown";
  return { cors, type, size, video, support };
}

/** Decoding holds raw PCM in memory (~384 KB per second at 48 kHz stereo); stay well inside what the device has. */
export function fitsDecoded(durationSec: number, sampleRate: number) {
  const gb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  const budget = Math.min(400e6, gb * 1024 ** 3 * 0.06);
  return durationSec * sampleRate * 2 * 4 <= budget;
}

async function durationOf(src: string, cors: boolean): Promise<number> {
  const el = document.createElement("audio");
  el.preload = "metadata";
  if (cors) el.crossOrigin = "anonymous";
  el.src = src;
  try {
    await waitFor(el, "loadedmetadata", 15_000, "The media took too long to start loading.");
    return el.duration;
  } finally {
    el.removeAttribute("src");
    el.load();
  }
}

/** Pick the most precise engine this device can use for the item. Rejects with a person-readable Error. */
export async function createAdapter(item: QueueItem, me: string, audio: AudioEngine, files: FileShare): Promise<Adapter> {
  const m = item.media;
  if (m.kind === "youtube") return new YouTubeAdapter(m.videoId);

  if (m.kind === "url") {
    const p = await probeUrl(m.url);
    if (p.support === "") throw new Error(p.type === "text/html" ? "That link is a web page, not a media file." : `This browser can't play ${p.type || "this format"}.`);
    if (!p.video && p.cors) {
      const d = await durationOf(m.url, true).catch(() => NaN);
      if (Number.isFinite(d) && fitsDecoded(d, audio.ctx.sampleRate))
        return new BufferAdapter(audio, async () => {
          const r = await fetch(m.url, { mode: "cors" });
          if (!r.ok) throw new Error(`The server refused the file (${r.status}).`);
          return r.arrayBuffer();
        });
    }
    return new ElementAdapter(audio, m.url, p.video, p.cors);
  }

  const blob = m.ownerId === me ? files.local(m.sha256) : await files.get(m.ownerId, m.sha256, m.size);
  if (!blob) throw new Error("This file is no longer available on the device that shared it.");
  const url = URL.createObjectURL(blob);
  const video = m.mime.startsWith("video/");
  if (!video) {
    const d = await durationOf(url, false).catch(() => NaN);
    if (Number.isFinite(d) && fitsDecoded(d, audio.ctx.sampleRate)) {
      URL.revokeObjectURL(url);
      return new BufferAdapter(audio, () => blob.arrayBuffer());
    }
  }
  return new ElementAdapter(audio, url, video, true);
}
