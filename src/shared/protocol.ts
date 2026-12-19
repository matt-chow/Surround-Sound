/** Wire protocol shared by the Worker/Durable Object and the client. Every client message is validated by parseClientMessage. */

export const MAX_DEVICES = 10;
export const IDLE_MS = 30 * 60_000;
export const HOST_GRACE_MS = 60_000;
/** A device that dropped without leaving keeps its slot this long, then may be pruned to make room. */
export const STALE_DEVICE_MS = 2 * 60_000;
export const MAX_QUEUE = 100;
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 6;
/** Largest local file shared peer-to-peer. Receivers also hold it in memory, so keep phones in mind. */
export const MAX_P2P_BYTES = 150 * 1024 * 1024;
/** Idle socket keepalive. The Durable Object echoes it by auto-response, without waking or running room code. */
export const KEEPALIVE = "ka";

export type Mode = "physical" | "remote";
/** wait: everyone buffers together (start, seek, stalls). independent: start on a short timer, stragglers catch up alone. */
export type Recovery = "wait" | "independent";
export type Correction = "smooth" | "snap";
export type Layout = "full" | "mono" | "stereo" | "2.1" | "4.0" | "5.1";
export type Role = "full" | "M" | "L" | "R" | "C" | "LFE" | "SL" | "SR" | "off";
export type ChannelChoice = Role | "auto";
export type Repeat = "off" | "all" | "one";

export const LAYOUT_ROLES: Record<Layout, Role[]> = {
  full: ["full"],
  mono: ["M"],
  stereo: ["L", "R"],
  "2.1": ["L", "R", "LFE"],
  "4.0": ["L", "R", "SL", "SR"],
  "5.1": ["L", "R", "C", "LFE", "SL", "SR"],
};
export const ROLES: Role[] = ["full", "M", "L", "R", "C", "LFE", "SL", "SR", "off"];

export interface Settings {
  mode: Mode;
  recovery: Recovery;
  correction: Correction;
  layout: Layout;
  repeat: Repeat;
  shuffle: boolean;
  /** Low-pass crossover for the LFE role and high-pass for the rest when a layout has a sub. */
  crossoverHz: number;
}

export interface Device {
  id: string;
  name: string;
  joinedAt: number;
  connected: boolean;
  /** Last time it connected or disconnected. */
  seenAt: number;
  /** false: controller only, plays nothing. */
  output: boolean;
  channel: ChannelChoice;
  volume: number;
  muted: boolean;
  /** Manual timing offset; positive plays later. */
  offsetMs: number;
  /** Listener lets the host change volume, mute, channel and offset. */
  allowRemote: boolean;
  /** Position in the calibration room plan, 0..1 each. */
  pos?: { x: number; y: number };
}

export type Media =
  | { kind: "youtube"; videoId: string }
  | { kind: "url"; url: string }
  | { kind: "p2p"; ownerId: string; size: number; sha256: string; mime: string };

export interface QueueItem {
  id: string;
  title: string;
  media: Media;
  durationSec?: number;
}

export type PlayStatus = "stopped" | "preparing" | "playing" | "paused";

export interface Playback {
  itemId: string | null;
  status: PlayStatus;
  /** Seconds into the item at `anchor`. */
  position: number;
  /** Server ms. When playing, the item is at `position` at this instant and advances 1 s per s. */
  anchor: number;
  /** Bumped on every transport change; readiness and end reports carry it. */
  epoch: number;
  /** Devices that reported ready for this epoch. */
  ready: string[];
  /** Devices that could not load this item, with why. */
  failed: Record<string, string>;
  /** Server ms when a preparing room starts anyway. */
  deadline?: number;
}

/** What every device sees. Token hashes never leave the server. */
export interface RoomView {
  code: string;
  hostId: string;
  /** Server ms when host ownership moves if the host stays away. */
  hostGraceUntil?: number;
  devices: Device[];
  queue: QueueItem[];
  playback: Playback;
  settings: Settings;
  /** The role each device actually plays: its own choice, or the layout's assignment for "auto". */
  roles: Record<string, Role>;
  /** The host has Diagnostics or Calibrate open: only then do idle speakers send status reports and keep their clocks measured. */
  diag?: boolean;
}

export interface Diag {
  rttMs: number;
  offsetMs: number;
  jitterMs: number;
  driftMs: number | null;
  engine: string;
  buffering: boolean;
  outputLatencyMs: number | null;
  calConfidence: number | null;
  note?: string;
}

export type DeviceEdit = Partial<Pick<Device, "name" | "output" | "channel" | "volume" | "muted" | "offsetMs" | "allowRemote" | "pos">>;

export type ClientMsg =
  | { t: "hello"; token: string }
  | { t: "ping"; t0: number }
  | { t: "play"; itemId?: string; position?: number }
  | { t: "pause" }
  | { t: "seek"; position: number }
  | { t: "next" }
  | { t: "prev" }
  | { t: "stop" }
  | { t: "queue.add"; title: string; media: Media }
  | { t: "queue.remove"; id: string }
  | { t: "queue.move"; id: string; to: number }
  | { t: "settings"; patch: Partial<Settings> }
  | { t: "transfer"; to: string }
  | { t: "kick"; id: string }
  | { t: "device"; id: string; patch: DeviceEdit }
  | { t: "ready"; epoch: number }
  | { t: "fail"; epoch: number; reason: string }
  | { t: "stall"; epoch: number }
  | { t: "ended"; epoch: number }
  | { t: "meta"; itemId: string; durationSec: number }
  | { t: "status"; diag: Diag }
  | { t: "diag"; on: boolean }
  | { t: "signal"; to: string; data: unknown }
  | { t: "tone"; kind: "click" | "ident"; target?: string }
  | { t: "calibrate"; order: string[] }
  | { t: "leave" };

export type ServerMsg =
  | { t: "welcome"; you: string; room: RoomView; now: number }
  | { t: "room"; room: RoomView }
  | { t: "pong"; t0: number; t1: number }
  | { t: "status"; from: string; diag: Diag }
  | { t: "signal"; from: string; data: unknown }
  | { t: "tone"; kind: "click" | "ident"; target?: string; at: number }
  | { t: "calibrate"; order: string[]; at: number; spacingMs: number; by: string }
  | { t: "error"; code: string; message: string }
  | { t: "bye"; reason: "kicked" | "expired" | "left" | "replaced" };

// ---------- validation (trust boundary) ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const num = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const bool = (v: unknown): v is boolean => typeof v === "boolean";
const oneOf = <T extends string>(v: unknown, xs: readonly T[]): v is T => typeof v === "string" && (xs as readonly string[]).includes(v);
const ID = 40;

export const YT_ID = /^[A-Za-z0-9_-]{11}$/;

export function parseMedia(v: unknown): Media | null {
  if (!isObj(v)) return null;
  if (v.kind === "youtube" && typeof v.videoId === "string" && YT_ID.test(v.videoId)) return { kind: "youtube", videoId: v.videoId };
  if (v.kind === "url" && str(v.url, 2048) && /^https?:\/\//i.test(v.url)) {
    try {
      new URL(v.url);
      return { kind: "url", url: v.url };
    } catch {
      return null;
    }
  }
  if (v.kind === "p2p" && str(v.ownerId, ID) && num(v.size, 1, MAX_P2P_BYTES) && typeof v.sha256 === "string" && /^[0-9a-f]{64}$/.test(v.sha256) && str(v.mime, 100))
    return { kind: "p2p", ownerId: v.ownerId, size: v.size, sha256: v.sha256, mime: v.mime };
  return null;
}

function parseSettings(v: unknown): Partial<Settings> | null {
  if (!isObj(v)) return null;
  const out: Partial<Settings> = {};
  if ("mode" in v) if (oneOf(v.mode, ["physical", "remote"] as const)) out.mode = v.mode; else return null;
  if ("recovery" in v) if (oneOf(v.recovery, ["wait", "independent"] as const)) out.recovery = v.recovery; else return null;
  if ("correction" in v) if (oneOf(v.correction, ["smooth", "snap"] as const)) out.correction = v.correction; else return null;
  if ("layout" in v) if (oneOf(v.layout, Object.keys(LAYOUT_ROLES) as Layout[])) out.layout = v.layout; else return null;
  if ("repeat" in v) if (oneOf(v.repeat, ["off", "all", "one"] as const)) out.repeat = v.repeat; else return null;
  if ("shuffle" in v) if (bool(v.shuffle)) out.shuffle = v.shuffle; else return null;
  if ("crossoverHz" in v) if (num(v.crossoverHz, 40, 250)) out.crossoverHz = v.crossoverHz; else return null;
  return out;
}

function parseDeviceEdit(v: unknown): DeviceEdit | null {
  if (!isObj(v)) return null;
  const out: DeviceEdit = {};
  if ("name" in v) if (str(v.name, 32)) out.name = v.name.trim() || "Device"; else return null;
  if ("output" in v) if (bool(v.output)) out.output = v.output; else return null;
  if ("channel" in v) if (oneOf(v.channel, [...ROLES, "auto"] as ChannelChoice[])) out.channel = v.channel; else return null;
  if ("volume" in v) if (num(v.volume, 0, 1)) out.volume = v.volume; else return null;
  if ("muted" in v) if (bool(v.muted)) out.muted = v.muted; else return null;
  if ("offsetMs" in v) if (num(v.offsetMs, -1000, 1000)) out.offsetMs = Math.round(v.offsetMs * 10) / 10; else return null;
  if ("allowRemote" in v) if (bool(v.allowRemote)) out.allowRemote = v.allowRemote; else return null;
  if ("pos" in v) if (isObj(v.pos) && num(v.pos.x, 0, 1) && num(v.pos.y, 0, 1)) out.pos = { x: v.pos.x, y: v.pos.y }; else return null;
  return out;
}

function parseDiag(v: unknown): Diag | null {
  if (!isObj(v)) return null;
  const n = (x: unknown) => (num(x, -1e7, 1e7) ? x : null);
  return {
    rttMs: n(v.rttMs) ?? 0,
    offsetMs: n(v.offsetMs) ?? 0,
    jitterMs: n(v.jitterMs) ?? 0,
    driftMs: n(v.driftMs),
    engine: typeof v.engine === "string" ? v.engine.slice(0, 20) : "?",
    buffering: v.buffering === true,
    outputLatencyMs: n(v.outputLatencyMs),
    calConfidence: n(v.calConfidence),
    note: typeof v.note === "string" ? v.note.slice(0, 120) : undefined,
  };
}

/** Returns null for anything malformed. Raw size is capped by the caller. */
export function parseClientMessage(raw: string): ClientMsg | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v) || typeof v.t !== "string") return null;
  const epoch = num(v.epoch, 0, 1e9);
  switch (v.t) {
    case "hello":
      return str(v.token, 100) ? { t: "hello", token: v.token } : null;
    case "ping":
      return num(v.t0, 0, 1e15) ? { t: "ping", t0: v.t0 } : null;
    case "play": {
      if (v.itemId !== undefined && !str(v.itemId, ID)) return null;
      if (v.position !== undefined && !num(v.position, 0, 1e6)) return null;
      return { t: "play", itemId: v.itemId as string | undefined, position: v.position as number | undefined };
    }
    case "pause":
    case "next":
    case "prev":
    case "stop":
    case "leave":
      return { t: v.t };
    case "seek":
      return num(v.position, 0, 1e6) ? { t: "seek", position: v.position } : null;
    case "queue.add": {
      const media = parseMedia(v.media);
      return media && str(v.title, 200) ? { t: "queue.add", title: v.title, media } : null;
    }
    case "queue.remove":
      return str(v.id, ID) ? { t: "queue.remove", id: v.id } : null;
    case "queue.move":
      return str(v.id, ID) && num(v.to, 0, MAX_QUEUE) ? { t: "queue.move", id: v.id, to: Math.floor(v.to) } : null;
    case "settings": {
      const patch = parseSettings(v.patch);
      return patch ? { t: "settings", patch } : null;
    }
    case "transfer":
    case "kick":
      return str(v.t === "transfer" ? v.to : v.id, ID) ? (v.t === "transfer" ? { t: "transfer", to: v.to as string } : { t: "kick", id: v.id as string }) : null;
    case "device": {
      const patch = parseDeviceEdit(v.patch);
      return patch && str(v.id, ID) ? { t: "device", id: v.id, patch } : null;
    }
    case "ready":
    case "stall":
    case "ended":
      return epoch ? { t: v.t, epoch: v.epoch as number } : null;
    case "fail":
      return epoch && str(v.reason, 200) ? { t: "fail", epoch: v.epoch as number, reason: v.reason } : null;
    case "meta":
      return str(v.itemId, ID) && num(v.durationSec, 0, 1e6) ? { t: "meta", itemId: v.itemId, durationSec: v.durationSec } : null;
    case "status": {
      const diag = parseDiag(v.diag);
      return diag ? { t: "status", diag } : null;
    }
    case "diag":
      return bool(v.on) ? { t: "diag", on: v.on } : null;
    case "signal":
      return str(v.to, ID) && v.data !== undefined ? { t: "signal", to: v.to, data: v.data } : null;
    case "tone":
      if (!oneOf(v.kind, ["click", "ident"] as const)) return null;
      if (v.target !== undefined && !str(v.target, ID)) return null;
      return { t: "tone", kind: v.kind, target: v.target as string | undefined };
    case "calibrate":
      return Array.isArray(v.order) && v.order.length > 0 && v.order.length <= MAX_DEVICES && v.order.every((x) => str(x, ID))
        ? { t: "calibrate", order: v.order as string[] }
        : null;
    default:
      return null;
  }
}

/** Accepts youtube.com/watch?v=, youtu.be/, /shorts/, /embed/, music.youtube.com, or a bare id. */
export function youtubeId(input: string): string | null {
  const s = input.trim();
  if (YT_ID.test(s)) return s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id = u.searchParams.get("v");
    const m = u.pathname.match(/^\/(shorts|embed|live|v)\/([^/?]+)/);
    if (!id && m) id = m[2];
  }
  return id && YT_ID.test(id) ? id : null;
}
