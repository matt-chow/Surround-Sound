/**
 * One joined room on this device: the connection, the sync player, the DSP chain, local file sharing
 * and calibration, exposed to React as a subscribable snapshot.
 */
import type { ClientMsg, Device, Diag, DeviceEdit, RoomView, ServerMsg } from "../shared/protocol";
import { analyse, MicRecorder, playChime, playChirp, playClicks, solveOffsets, type Measured } from "./audio/calibration";
import { AudioEngine } from "./audio/engine";
import { Dsp, EQ_PRESETS, type Eq } from "./audio/graph";
import { FileShare } from "./media/p2p";
import { Connection, type ConnState, type Session } from "./net/connection";
import { localNow } from "./sync/clock";
import { SyncPlayer, type PlayerView } from "./sync/player";

export interface Prefs {
  eq: Eq;
  preset: string;
  balance: number;
  surroundFx: boolean;
}

export type CalState =
  | { step: "idle" }
  | { step: "listening" }
  | { step: "measuring"; until: number }
  | { step: "done"; results: Measured[]; proposed: Record<string, number> }
  | { step: "error"; message: string };

export interface Snapshot {
  conn: ConnState;
  endedReason?: string;
  room?: RoomView;
  me?: Device;
  isHost: boolean;
  player: PlayerView;
  prefs: Prefs;
  diags: Record<string, Diag & { at: number }>;
  notice?: { text: string; at: number };
  cal: CalState;
  audioReady: boolean;
}

const PREFS_KEY = "ss:prefs";
const loadPrefs = (): Prefs => {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "");
    if (p && typeof p === "object") return { eq: EQ_PRESETS.Flat, preset: "Flat", balance: 0, surroundFx: true, ...p };
  } catch {
    /* first run */
  }
  return { eq: EQ_PRESETS.Flat, preset: "Flat", balance: 0, surroundFx: true };
};

export const sessionKey = (code: string) => `ss:session:${code}`;

export class RoomClient {
  readonly conn: Connection;
  readonly audio = new AudioEngine();
  readonly files: FileShare;
  readonly player: SyncPlayer;
  private dsp = new Dsp(this.audio);
  private mic?: MicRecorder;
  private listeners = new Set<() => void>();
  private snap: Snapshot;

  constructor(readonly session: Session) {
    this.snap = { conn: "connecting", isHost: false, player: { phase: "idle", dsp: false, channels: 2, driftMs: null, calConfidence: null }, prefs: loadPrefs(), diags: {}, cal: { step: "idle" }, audioReady: false };
    this.files = new FileShare(
      (to, data) => this.send({ t: "signal", to, data }),
      () => this.emit({ player: { ...this.player.view, transfer: this.transferProgress() } }),
    );
    this.conn = new Connection(session, this.onMessage, (s) => this.emit({ conn: s, endedReason: this.conn?.endedReason }));
    this.player = new SyncPlayer(this.conn, this.audio, this.files, () => {
      this.emit({ player: { ...this.player.view, transfer: this.transferProgress() } });
      this.route(); // source channel count is known once media loads
    });
    this.applyPrefs();
    this.audio.ctx.addEventListener("statechange", () => this.emit({ audioReady: this.audio.running }));
  }

  // ---------- React glue ----------
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  get = () => this.snap;
  private emit(p: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...p };
    this.listeners.forEach((l) => l());
  }

  send(msg: ClientMsg) {
    this.conn.send(msg);
  }

  /** Must run inside a tap. */
  async unlock() {
    await this.player.unlock();
    this.emit({ audioReady: this.audio.running });
  }

  editMe(patch: DeviceEdit) {
    this.send({ t: "device", id: this.session.deviceId, patch });
  }

  setPrefs(p: Partial<Prefs>) {
    const prefs = { ...this.snap.prefs, ...p };
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    this.emit({ prefs });
    this.applyPrefs();
  }

  leave() {
    this.send({ t: "leave" });
    localStorage.removeItem(sessionKey(this.session.code));
    this.destroy();
  }

  destroy() {
    this.player.destroy();
    this.files.close();
    this.mic?.stop();
    this.conn.close();
    void this.audio.ctx.close();
  }

  // ---------- calibration ----------
  /** Host only: ask every speaker to play test clicks together, or one speaker to chime. */
  tone(kind: "click" | "ident", target?: string) {
    this.send({ t: "tone", kind, target });
  }

  /** Experimental: this device listens while each speaker chirps in turn. Asks for the mic, keeps nothing. */
  async measure() {
    const room = this.snap.room;
    if (!room) return;
    if (!MicRecorder.supported()) return this.emit({ cal: { step: "error", message: "This browser can't record from the microphone for calibration." } });
    const order = room.devices.filter((d) => d.output && d.connected).map((d) => d.id);
    if (!order.length) return this.emit({ cal: { step: "error", message: "No connected speakers to measure." } });
    this.emit({ cal: { step: "listening" } });
    try {
      await this.audio.unlock();
      this.mic = new MicRecorder(this.audio.ctx);
      await this.mic.open();
    } catch (e) {
      this.mic?.stop();
      this.mic = undefined;
      const denied = e instanceof DOMException && e.name === "NotAllowedError";
      return this.emit({ cal: { step: "error", message: denied ? "Microphone access was refused, so nothing was measured." : "Couldn't open the microphone." } });
    }
    this.send({ t: "calibrate", order });
  }

  applyCalibration(offsets: Record<string, number>) {
    for (const [id, offsetMs] of Object.entries(offsets)) this.send({ t: "device", id, patch: { offsetMs } });
    this.emit({ cal: { step: "idle" } });
  }

  resetCalibration() {
    this.mic?.stop();
    this.mic = undefined;
    this.emit({ cal: { step: "idle" } });
  }

  // ---------- internals ----------
  private onMessage = (m: ServerMsg) => {
    switch (m.t) {
      case "welcome":
      case "room":
        this.onRoom(m.room);
        break;
      case "status":
        this.emit({ diags: { ...this.snap.diags, [m.from]: { ...m.diag, at: Date.now() } } });
        break;
      case "signal":
        this.files.handle(m.from, m.data);
        break;
      case "error":
        this.notice(m.message);
        break;
      case "tone": {
        const at = this.conn.clock.toLocal(m.at) + (this.snap.me?.offsetMs ?? 0);
        if (m.kind === "click" && this.snap.me?.output) playClicks(this.audio, at);
        if (m.kind === "ident" && m.target === this.session.deviceId) playChime(this.audio, at);
        break;
      }
      case "calibrate":
        this.onCalibrate(m.order, m.at, m.spacingMs, m.by);
        break;
      case "bye":
        localStorage.removeItem(sessionKey(this.session.code));
        break;
    }
  };

  private onRoom(room: RoomView) {
    const me = room.devices.find((d) => d.id === this.session.deviceId);
    this.emit({ room, me, isHost: room.hostId === this.session.deviceId });
    // Before the player: a stale clock is reset here, and the player waits for fresh samples.
    this.conn.setActive(!!room.diag || room.playback.status === "preparing" || room.playback.status === "playing");
    this.player.update(room);
    this.route();
    this.mediaSession(room);
  }

  private onCalibrate(order: string[], at: number, spacing: number, by: string) {
    const room = this.snap.room;
    if (!room) return;
    const i = order.indexOf(this.session.deviceId);
    const offsetOf = (id: string) => room.devices.find((d) => d.id === id)?.offsetMs ?? 0;
    if (i >= 0) playChirp(this.audio, this.conn.clock.toLocal(at + i * spacing) + offsetOf(this.session.deviceId));
    if (by !== this.session.deviceId || !this.mic) return;
    const expected = order.map((id, k) => ({ id, at: this.conn.clock.toLocal(at + k * spacing) + offsetOf(id) }));
    const end = expected[expected.length - 1].at + 600;
    this.emit({ cal: { step: "measuring", until: end } });
    window.setTimeout(() => {
      const mic = this.mic;
      if (!mic) return;
      const rec = mic.take(expected[0].at - 400, end);
      mic.stop(); // releases the microphone; samples are dropped with `rec` after analysis
      this.mic = undefined;
      const results = analyse(rec, this.audio.ctx.sampleRate, expected);
      const current = Object.fromEntries(room.devices.map((d) => [d.id, d.offsetMs]));
      this.emit({ cal: { step: "done", results, proposed: solveOffsets(results, current) } });
      const mine = results.find((r) => r.id === this.session.deviceId);
      if (mine) {
        this.player.view.calConfidence = mine.confidence;
        this.emit({ player: { ...this.player.view } });
      }
    }, Math.max(0, end - localNow()) + 300);
  }

  private route() {
    const room = this.snap.room;
    if (!room) return;
    const role = room.roles[this.session.deviceId] ?? "full";
    this.dsp.route(role, this.player.view.channels, { layout: room.settings.layout, crossoverHz: room.settings.crossoverHz, surroundFx: this.snap.prefs.surroundFx });
  }

  private applyPrefs() {
    this.dsp.setEq(this.snap.prefs.eq);
    this.dsp.setBalance(this.snap.prefs.balance);
    this.route();
  }

  private transferProgress() {
    const t = [...this.files.transfers.values()][0];
    return t ? { ...t } : undefined;
  }

  private notice(text: string) {
    this.emit({ notice: { text, at: Date.now() } });
  }

  private mediaSession(room: RoomView) {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const item = room.queue.find((q) => q.id === room.playback.itemId);
    ms.metadata = item ? new MediaMetadata({ title: item.title, artist: `Room ${room.code}` }) : null;
    ms.playbackState = room.playback.status === "playing" ? "playing" : room.playback.status === "paused" ? "paused" : "none";
    const host = room.hostId === this.session.deviceId;
    const set = (a: MediaSessionAction, fn: (() => void) | null) => {
      try {
        ms.setActionHandler(a, fn);
      } catch {
        /* unsupported action */
      }
    };
    set("play", host ? () => this.send({ t: "play" }) : null);
    set("pause", host ? () => this.send({ t: "pause" }) : null);
    set("nexttrack", host ? () => this.send({ t: "next" }) : null);
    set("previoustrack", host ? () => this.send({ t: "prev" }) : null);
  }
}
