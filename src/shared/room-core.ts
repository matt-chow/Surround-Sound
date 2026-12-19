/**
 * The room as a pure state machine: every rule (capacity, host permissions, readiness, ownership
 * transfer, expiry) lives here so it can be unit-tested without a Durable Object.
 * The Durable Object only does I/O: sockets, storage, alarms, token hashing.
 */
import {
  HOST_GRACE_MS,
  IDLE_MS,
  LAYOUT_ROLES,
  MAX_DEVICES,
  MAX_QUEUE,
  STALE_DEVICE_MS,
  type ClientMsg,
  type Device,
  type Playback,
  type Role,
  type RoomView,
  type ServerMsg,
  type Settings,
} from "./protocol";

export interface RoomState extends Omit<RoomView, "roles"> {
  createdAt: number;
  lastActivity: number;
  /** deviceId -> SHA-256 hex of its session token. */
  tokens: Record<string, string>;
  lastStallAt: number;
}

export interface Outcome {
  changed: boolean;
  error?: { code: string; message: string };
  /** Extra messages for everyone (the room snapshot is sent separately when changed). */
  broadcast: ServerMsg[];
  direct: { to: string; msg: ServerMsg }[];
  close: { id: string; reason: "kicked" | "left" }[];
  /** The room is over: close everything and delete storage. */
  expire?: boolean;
}

const out = (changed = false): Outcome => ({ changed, broadcast: [], direct: [], close: [] });
const fail = (code: string, message: string): Outcome => ({ ...out(), error: { code, message } });

/** How far ahead a start is scheduled so every device can line up its first sample. */
export const leadMs = (s: Settings) => (s.mode === "physical" ? 700 : 400);
/** How long a preparing room waits for slow devices before starting anyway. */
export const prepareTimeoutMs = (s: Settings) => (s.recovery === "wait" ? 10_000 : 2_500);
export const STALL_COOLDOWN_MS = 20_000;

export const DEFAULT_SETTINGS: Settings = {
  mode: "physical",
  recovery: "wait",
  correction: "smooth",
  layout: "full",
  repeat: "off",
  shuffle: false,
  crossoverHz: 100,
};

export function newDevice(id: string, name: string, now: number, output: boolean): Device {
  return { id, name, joinedAt: now, connected: false, seenAt: now, output, channel: "auto", volume: 0.8, muted: false, offsetMs: 0, allowRemote: false };
}

export function newRoom(code: string, now: number, host: Device, tokenHash: string): RoomState {
  return {
    code,
    hostId: host.id,
    devices: [host],
    queue: [],
    playback: { itemId: null, status: "stopped", position: 0, anchor: now, epoch: 1, ready: [], failed: {} },
    settings: { ...DEFAULT_SETTINGS },
    createdAt: now,
    lastActivity: now,
    tokens: { [host.id]: tokenHash },
    lastStallAt: 0,
  };
}

/** Frees slots held by devices that dropped long ago, then adds the device if there is room. */
export function join(s: RoomState, d: Device, tokenHash: string, now: number): boolean {
  for (const x of [...s.devices]) if (!x.connected && x.id !== s.hostId && now - x.seenAt > STALE_DEVICE_MS) removeDevice(s, x.id);
  if (s.devices.length >= MAX_DEVICES) return false;
  s.devices.push(d);
  s.tokens[d.id] = tokenHash;
  s.lastActivity = now;
  return true;
}

export function assignRoles(s: Pick<RoomState, "devices" | "settings">): Record<string, Role> {
  const roles: Record<string, Role> = {};
  const layout = LAYOUT_ROLES[s.settings.layout];
  const explicit = new Set(s.devices.filter((d) => d.channel !== "auto").map((d) => d.channel));
  const free = layout.filter((r) => !explicit.has(r));
  const pool = free.length ? free : layout;
  let i = 0;
  for (const d of [...s.devices].sort((a, b) => a.joinedAt - b.joinedAt)) {
    if (!d.output) roles[d.id] = "off";
    else if (d.channel !== "auto") roles[d.id] = d.channel;
    else roles[d.id] = pool[i++ % pool.length];
  }
  return roles;
}

export function view(s: RoomState): RoomView {
  const { code, hostId, hostGraceUntil, devices, queue, playback, settings, diag } = s;
  return { code, hostId, hostGraceUntil, devices, queue, playback, settings, roles: assignRoles(s), diag };
}

export const currentPosition = (p: Playback, now: number) => (p.status === "playing" ? Math.max(0, p.position + (now - p.anchor) / 1000) : p.position);

const required = (s: RoomState) => s.devices.filter((d) => d.connected && d.output).map((d) => d.id);

function prepare(s: RoomState, now: number, itemId: string, position: number) {
  const item = s.queue.find((q) => q.id === itemId);
  const p = s.playback;
  s.playback = {
    itemId,
    status: "preparing",
    position: item?.durationSec ? Math.min(position, item.durationSec) : position,
    anchor: now,
    epoch: p.epoch + 1,
    ready: [],
    failed: {},
    deadline: now + prepareTimeoutMs(s.settings),
  };
  maybeStart(s, now);
}

function start(s: RoomState, now: number) {
  const p = s.playback;
  s.playback = { ...p, status: "playing", anchor: now + leadMs(s.settings), deadline: undefined };
}

function maybeStart(s: RoomState, now: number) {
  const p = s.playback;
  if (p.status !== "preparing") return;
  const req = required(s);
  const pending = req.filter((id) => !p.ready.includes(id) && !(id in p.failed));
  if (pending.length) return;
  // Everyone who should play failed to load it: hold here so the host sees why.
  if (req.length && req.every((id) => id in p.failed)) s.playback = { ...p, status: "paused", deadline: undefined };
  else start(s, now);
}

function stop(s: RoomState) {
  const p = s.playback;
  s.playback = { itemId: null, status: "stopped", position: 0, anchor: p.anchor, epoch: p.epoch + 1, ready: [], failed: {} };
}

function step(s: RoomState, now: number, dir: 1 | -1, auto: boolean) {
  const q = s.queue;
  const idx = q.findIndex((x) => x.id === s.playback.itemId);
  if (!q.length) return stop(s);
  if (auto && s.settings.repeat === "one" && idx >= 0) return prepare(s, now, q[idx].id, 0);
  let next: number;
  if (s.settings.shuffle && q.length > 1 && dir === 1) {
    next = Math.floor(Math.random() * (q.length - 1));
    if (next >= idx) next++;
  } else next = idx + dir;
  if (next >= q.length) {
    if (s.settings.repeat === "off") return stop(s);
    next = 0;
  }
  if (next < 0) next = 0;
  prepare(s, now, q[next].id, 0);
}

function removeDevice(s: RoomState, id: string) {
  s.devices = s.devices.filter((d) => d.id !== id);
  delete s.tokens[id];
  const p = s.playback;
  p.ready = p.ready.filter((x) => x !== id);
  delete p.failed[id];
}

function transferHost(s: RoomState, to: string) {
  s.hostId = to;
  s.hostGraceUntil = undefined;
  s.diag = undefined; // the new host hasn't opened Diagnostics
}

/** Earliest-joined connected device other than the current host. */
function successor(s: RoomState): string | undefined {
  return [...s.devices].filter((d) => d.connected && d.id !== s.hostId).sort((a, b) => a.joinedAt - b.joinedAt)[0]?.id;
}

export function connect(s: RoomState, id: string, now: number): Outcome {
  const d = s.devices.find((x) => x.id === id);
  if (!d) return fail("unknown_device", "This device is no longer in the room.");
  d.connected = true;
  d.seenAt = now;
  if (id === s.hostId) s.hostGraceUntil = undefined;
  // The host's grace ran out while nobody else was here: the first one back takes over.
  else if (!s.devices.find((x) => x.id === s.hostId)?.connected && s.hostGraceUntil !== undefined && now >= s.hostGraceUntil) transferHost(s, id);
  maybeStart(s, now);
  return out(true);
}

export function disconnect(s: RoomState, id: string, now: number): Outcome {
  const d = s.devices.find((x) => x.id === id);
  if (!d) return out();
  d.connected = false;
  d.seenAt = now;
  if (id === s.hostId) {
    s.hostGraceUntil = now + HOST_GRACE_MS;
    s.diag = undefined;
  }
  maybeStart(s, now); // the room may have been waiting only on this device
  return out(true);
}

/** Deadlines: preparing timeout, host grace, idle expiry. Called from the Durable Object alarm. */
export function tick(s: RoomState, now: number): Outcome {
  const o = out();
  const p = s.playback;
  if (p.status === "preparing" && p.deadline !== undefined && now >= p.deadline) {
    start(s, now);
    o.changed = true;
  }
  const host = s.devices.find((d) => d.id === s.hostId);
  if (s.hostGraceUntil !== undefined && now >= s.hostGraceUntil && !host?.connected) {
    const next = successor(s);
    if (next) {
      transferHost(s, next);
      o.changed = true;
    }
  }
  const anyone = s.devices.some((d) => d.connected);
  if (s.playback.status === "playing" && anyone) s.lastActivity = now; // music playing to a listener counts as activity
  if (now - s.lastActivity >= IDLE_MS) o.expire = true;
  return o;
}

export function nextAlarm(s: RoomState): number {
  const times = [s.lastActivity + IDLE_MS];
  if (s.playback.status === "preparing" && s.playback.deadline) times.push(s.playback.deadline);
  if (s.hostGraceUntil !== undefined) times.push(s.hostGraceUntil);
  // While playing, look in periodically so a long playlist keeps the room alive.
  if (s.playback.status === "playing") times.push(s.lastActivity + IDLE_MS / 2);
  return Math.min(...times);
}

const HOST_ONLY = new Set(["play", "pause", "seek", "next", "prev", "stop", "queue.add", "queue.remove", "queue.move", "settings", "transfer", "kick", "tone", "calibrate", "diag"]);
const PASSIVE = new Set(["ping", "status", "diag", "meta", "signal", "ready"]);

export function handle(s: RoomState, from: string, msg: ClientMsg, now: number, newId: () => string): Outcome {
  const me = s.devices.find((d) => d.id === from);
  if (!me) return fail("unknown_device", "This device is no longer in the room.");
  if (HOST_ONLY.has(msg.t) && from !== s.hostId) return fail("not_host", "Only the host can do that.");
  if (!PASSIVE.has(msg.t)) s.lastActivity = now;
  const p = s.playback;

  switch (msg.t) {
    case "hello":
    case "ping":
      return out();

    case "play": {
      if (msg.itemId) {
        if (!s.queue.some((q) => q.id === msg.itemId)) return fail("no_item", "That item is no longer in the queue.");
        prepare(s, now, msg.itemId, msg.position ?? 0);
      } else if (p.itemId && (p.status === "paused" || p.status === "stopped")) prepare(s, now, p.itemId, msg.position ?? p.position);
      else if (!p.itemId && s.queue.length) prepare(s, now, s.queue[0].id, 0);
      else if (p.status === "playing" && msg.position !== undefined && p.itemId) prepare(s, now, p.itemId, msg.position);
      else return out();
      return out(true);
    }
    case "pause":
      if (p.status !== "playing" && p.status !== "preparing") return out();
      s.playback = { ...p, status: "paused", position: currentPosition(p, now), anchor: now, epoch: p.epoch + 1, deadline: undefined, ready: [] };
      return out(true);
    case "seek":
      if (!p.itemId) return out();
      if (p.status === "playing" || p.status === "preparing") prepare(s, now, p.itemId, msg.position);
      else s.playback = { ...p, position: msg.position, anchor: now, epoch: p.epoch + 1 };
      return out(true);
    case "stop":
      stop(s);
      return out(true);
    case "next":
      step(s, now, 1, false);
      return out(true);
    case "prev":
      if (p.itemId && currentPosition(p, now) > 3) prepare(s, now, p.itemId, 0);
      else step(s, now, -1, false);
      return out(true);

    case "queue.add": {
      if (s.queue.length >= MAX_QUEUE) return fail("queue_full", `The queue holds at most ${MAX_QUEUE} items.`);
      if (msg.media.kind === "p2p" && msg.media.ownerId !== from) return fail("bad_owner", "A local file can only be shared by the device that has it.");
      s.queue.push({ id: newId(), title: msg.title, media: msg.media });
      return out(true);
    }
    case "queue.remove": {
      const before = s.queue.length;
      s.queue = s.queue.filter((q) => q.id !== msg.id);
      if (s.queue.length === before) return out();
      if (p.itemId === msg.id) stop(s);
      return out(true);
    }
    case "queue.move": {
      const i = s.queue.findIndex((q) => q.id === msg.id);
      if (i < 0) return out();
      const [item] = s.queue.splice(i, 1);
      s.queue.splice(Math.min(msg.to, s.queue.length), 0, item);
      return out(true);
    }
    case "settings": {
      const was = s.settings;
      s.settings = { ...was, ...msg.patch };
      // A preparing room re-times its wait when the policy changes.
      if (p.status === "preparing" && was.recovery !== s.settings.recovery) p.deadline = p.anchor + prepareTimeoutMs(s.settings);
      return out(true);
    }
    case "transfer": {
      const t = s.devices.find((d) => d.id === msg.to);
      if (!t || !t.connected) return fail("not_connected", "Ownership can only go to a connected device.");
      transferHost(s, t.id);
      return out(true);
    }
    case "kick": {
      if (msg.id === from || !s.devices.some((d) => d.id === msg.id)) return out();
      removeDevice(s, msg.id);
      maybeStart(s, now);
      const o = out(true);
      o.close.push({ id: msg.id, reason: "kicked" });
      return o;
    }
    case "device": {
      const t = s.devices.find((d) => d.id === msg.id);
      if (!t) return fail("no_device", "That device left the room.");
      if (msg.id !== from) {
        if (from !== s.hostId) return fail("not_host", "Only the host can change other devices.");
        const keys = Object.keys(msg.patch);
        const remote = ["volume", "muted", "channel", "offsetMs"];
        if (keys.some((k) => k !== "pos" && !remote.includes(k))) return fail("forbidden", "That setting belongs to the listener.");
        if (keys.some((k) => remote.includes(k)) && !t.allowRemote) return fail("no_permission", `${t.name} hasn't allowed remote speaker control.`);
      }
      Object.assign(t, msg.patch);
      maybeStart(s, now); // switching a device to controller-only may unblock a start
      return out(true);
    }

    case "ready":
      if (msg.epoch !== p.epoch || p.ready.includes(from)) return out();
      p.ready.push(from);
      maybeStart(s, now);
      return out(true);
    case "fail":
      if (msg.epoch !== p.epoch) return out();
      p.failed[from] = msg.reason;
      maybeStart(s, now);
      return out(true);
    case "stall":
      if (msg.epoch !== p.epoch || p.status !== "playing" || s.settings.recovery !== "wait" || !p.itemId) return out();
      if (now - s.lastStallAt < STALL_COOLDOWN_MS) return out(); // flaky device: let it recover alone
      s.lastStallAt = now;
      prepare(s, now, p.itemId, currentPosition(p, now));
      return out(true);
    case "ended": {
      if (msg.epoch !== p.epoch || p.status !== "playing") return out();
      const item = s.queue.find((q) => q.id === p.itemId);
      // One device's early "ended" must not skip the track for everyone.
      if (item?.durationSec && currentPosition(p, now) < item.durationSec - 3) return out();
      step(s, now, 1, true);
      return out(true);
    }
    case "meta": {
      const item = s.queue.find((q) => q.id === msg.itemId);
      if (!item || item.durationSec) return out();
      item.durationSec = msg.durationSec;
      return out(true);
    }
    case "status": {
      const o = out();
      if (from !== s.hostId) o.direct.push({ to: s.hostId, msg: { t: "status", from, diag: msg.diag } });
      return o;
    }
    case "diag":
      if (!!s.diag === msg.on) return out();
      s.diag = msg.on || undefined;
      return out(true);
    case "signal": {
      const o = out();
      if (s.devices.some((d) => d.id === msg.to && d.connected)) o.direct.push({ to: msg.to, msg: { t: "signal", from, data: msg.data } });
      return o;
    }
    case "tone": {
      const o = out();
      o.broadcast.push({ t: "tone", kind: msg.kind, target: msg.target, at: now + 1000 });
      return o;
    }
    case "calibrate": {
      const order = msg.order.filter((id) => s.devices.some((d) => d.id === id && d.connected && d.output));
      if (!order.length) return fail("no_devices", "No connected speakers to calibrate.");
      const o = out();
      o.broadcast.push({ t: "calibrate", order, at: now + 2000, spacingMs: 700, by: from });
      return o;
    }
    case "leave": {
      const wasHost = from === s.hostId;
      removeDevice(s, from);
      if (wasHost) {
        const next = successor(s) ?? s.devices[0]?.id;
        if (next) transferHost(s, next);
      }
      maybeStart(s, now);
      const o = out(true);
      o.close.push({ id: from, reason: "left" });
      if (!s.devices.length) o.expire = true;
      return o;
    }
  }
}
