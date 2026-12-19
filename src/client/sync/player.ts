/**
 * Follows the server's playback state on this device: loads the current item with the best engine,
 * acknowledges readiness, starts on the shared schedule, measures drift against the room clock and
 * corrects it, reports stalls/ends, and sends diagnostics to the host.
 */
import type { Device, RoomView } from "../../shared/protocol";
import type { AudioEngine } from "../audio/engine";
import { outputLatencySec } from "../audio/timebase";
import { createAdapter } from "../media/factory";
import type { FileShare, Transfer } from "../media/p2p";
import type { Adapter } from "../media/types";
import type { Connection } from "../net/connection";
import { localNow } from "./clock";
import { Smoother, decide, type Engine } from "./drift";

export type Phase = "controller" | "idle" | "loading" | "ready" | "playing" | "buffering" | "paused" | "error" | "blocked";

export interface PlayerView {
  phase: Phase;
  error?: string;
  engine?: Engine;
  dsp: boolean;
  channels: number;
  /** Smoothed measured drift, ms (positive = ahead). null when not measurable. */
  driftMs: number | null;
  transfer?: Transfer;
  view?: HTMLElement;
  /** Last calibration's confidence for this device, 0..1 (set by calibration). */
  calConfidence: number | null;
}

const LOOP_MS = 250;
const STATUS_MS = 5000;
const SETTLE_MS = 1500;

export class SyncPlayer {
  view: PlayerView = { phase: "idle", dsp: false, channels: 2, driftMs: null, calConfidence: null };
  private room?: RoomView;
  private adapter?: Adapter;
  private loading?: Promise<Adapter>;
  private key?: string;
  private stamp?: string;
  private started = false;
  private settleUntil = 0;
  private smoother = new Smoother(5);
  private timers: number[] = [];
  private wakeLock?: { release(): Promise<void> } | null;

  constructor(
    private conn: Connection,
    private audio: AudioEngine,
    private files: FileShare,
    private onChange: () => void,
  ) {
    this.timers.push(window.setInterval(() => this.correct(), LOOP_MS), window.setInterval(() => this.report(), STATUS_MS));
    document.addEventListener("visibilitychange", this.onVisible);
  }

  private get me(): Device | undefined {
    return this.room?.devices.find((d) => d.id === this.conn.session.deviceId);
  }

  update(room: RoomView) {
    const diagOpened = room.diag && !this.room?.diag;
    this.room = room;
    if (diagOpened) this.report(); // fill the host's table now instead of in up to 5 s
    const me = this.me;
    if (!me) return;
    this.audio.setVolume(me.volume, me.muted);
    this.adapter?.setVolume(me.volume, me.muted);
    const pb = room.playback;
    const item = pb.itemId ? room.queue.find((q) => q.id === pb.itemId) : undefined;

    if (!me.output || !item) {
      this.drop();
      this.set({ phase: me.output ? "idle" : "controller", error: undefined });
      return;
    }
    const key = `${item.id}`;
    if (key !== this.key) {
      this.drop();
      this.key = key;
      this.set({ phase: "loading", error: undefined });
      this.loading = createAdapter(item, me.id, this.audio, this.files).then((a) => {
        if (this.key !== key) {
          a.destroy();
          throw new Error("superseded");
        }
        this.attach(a);
        return a;
      });
      this.loading.catch(() => {});
    }
    const stamp = `${pb.epoch}:${pb.status}`;
    if (stamp !== this.stamp) {
      this.stamp = stamp;
      void this.follow(stamp);
    }
  }

  /** Inside a tap: resume audio and restart a refused start. */
  async unlock() {
    await this.audio.unlock();
    if (this.view.phase === "blocked") {
      this.set({ phase: "loading" });
      const pb = this.room?.playback;
      if (pb?.status === "playing" && this.adapter) this.startNow(this.adapter);
    }
  }

  destroy() {
    this.timers.forEach(clearInterval);
    document.removeEventListener("visibilitychange", this.onVisible);
    this.drop();
  }

  /** Expected position at local time `at` for this device, including its manual offset. */
  expectedAt(at: number): number {
    const pb = this.room!.playback;
    return pb.position + (this.conn.clock.serverNow(at) - (this.me?.offsetMs ?? 0) - pb.anchor) / 1000;
  }

  private attach(a: Adapter) {
    this.adapter = a;
    const me = this.me;
    if (me) a.setVolume(me.volume, me.muted);
    a.onEnded = () => {
      const pb = this.room?.playback;
      if (pb?.status === "playing") this.conn.send({ t: "ended", epoch: pb.epoch });
    };
    a.onStall = (stalled) => {
      const pb = this.room?.playback;
      if (pb?.status !== "playing") return;
      if (stalled) {
        this.set({ phase: "buffering" });
        this.conn.send({ t: "stall", epoch: pb.epoch });
      } else {
        this.set({ phase: "playing" });
        this.settle();
      }
    };
    a.onBlocked = () => this.set({ phase: "blocked" });
    this.set({ engine: a.engine, dsp: a.dsp, channels: a.channels, view: a.view });
  }

  private async follow(stamp: string) {
    const pb = this.room!.playback;
    const epoch = pb.epoch;
    const current = () => this.stamp === stamp;
    try {
      const a = await this.loading!;
      if (!current()) return;
      this.started = false;
      if (pb.status === "preparing") {
        a.pause();
        this.set({ phase: "loading" });
        await a.prepare(pb.position);
        await this.clockReady(); // the room sets its start time once everyone is ready: be measured by then
        if (!current()) return;
        this.set({ phase: "ready", dsp: a.dsp, channels: a.channels });
        this.conn.send({ t: "ready", epoch });
        this.sendMeta(a);
      } else if (pb.status === "playing") {
        this.set({ phase: "loading" });
        await this.clockReady(); // expectedAt needs the clock
        await a.prepare(Math.max(0, this.expectedAt(localNow() + 1500)));
        if (!current()) return;
        this.sendMeta(a);
        this.startNow(a);
      } else {
        a.pause();
        this.releaseWake();
        this.set({ phase: pb.status === "paused" ? "paused" : "idle" });
        if (pb.status === "paused") await a.prepare(pb.position).catch(() => {});
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === "superseded" || !current()) return;
      this.set({ phase: "error", error: msg });
      if (pb.status === "preparing" || pb.status === "playing") this.conn.send({ t: "fail", epoch, reason: msg.slice(0, 200) });
    }
  }

  private startNow(a: Adapter) {
    const pb = this.room!.playback;
    const at = this.conn.clock.toLocal(pb.anchor) + (this.me?.offsetMs ?? 0);
    a.start(at, pb.position);
    this.started = true;
    this.settleUntil = Math.max(at, localNow()) + SETTLE_MS;
    this.smoother.reset();
    if (a.dsp && !this.audio.running) this.set({ phase: "blocked" });
    else this.set({ phase: "playing" });
    void this.holdWake();
  }

  /** Drift measurement and correction, a few times a second. */
  private correct() {
    const a = this.adapter;
    const room = this.room;
    if (!a || !room || !this.started || room.playback.status !== "playing" || !this.conn.clock.synced) return;
    const now = localNow();
    if (now < this.settleUntil) return;
    if (a.dsp && !this.audio.running) return this.set({ phase: "blocked" });
    const heard = a.heard();
    if (heard === null) return;
    const drift = this.smoother.push((heard - this.expectedAt(now)) * 1000);
    const act = decide(drift, a.engine, room.settings.mode, room.settings.correction);
    if (act.kind === "seek") {
      const at = now + (a.engine === "buffer" ? 100 : 300);
      a.start(at, this.expectedAt(at));
      this.settle();
    } else a.setRate(act.rate);
    if (this.view.driftMs === null || Math.abs(drift - this.view.driftMs) >= 0.5 || this.view.phase !== "playing") this.set({ driftMs: Math.round(drift * 10) / 10, phase: this.view.phase === "buffering" ? "buffering" : "playing" });
  }

  private settle() {
    this.settleUntil = localNow() + SETTLE_MS;
    this.smoother.reset();
  }

  private report() {
    const c = this.conn.clock;
    // Reports only feed the host's Diagnostics table: each one is a billed Durable Object message.
    if (this.conn.state !== "open" || !this.room?.diag || this.room.hostId === this.conn.session.deviceId) return;
    this.conn.send({
      t: "status",
      diag: {
        rttMs: Math.round(c.rtt * 10) / 10,
        offsetMs: Math.round(c.offset),
        jitterMs: Math.round(c.jitter * 10) / 10,
        driftMs: this.view.driftMs,
        engine: this.view.engine ?? (this.view.phase === "controller" ? "controller" : "idle"),
        buffering: this.view.phase === "buffering" || this.view.phase === "loading",
        outputLatencyMs: Math.round(outputLatencySec(this.audio.ctx) * 1000),
        calConfidence: this.view.calConfidence,
        note: this.view.error ?? (this.view.phase === "blocked" ? "Waiting for a tap to allow sound" : undefined),
      },
    });
  }

  private sendMeta(a: Adapter) {
    const item = this.room?.queue.find((q) => q.id === this.room?.playback.itemId);
    if (item && !item.durationSec && Number.isFinite(a.duration) && a.duration > 0) this.conn.send({ t: "meta", itemId: item.id, durationSec: Math.round(a.duration * 10) / 10 });
  }

  private clockReady(): Promise<void> {
    return new Promise((resolve) => {
      const t0 = localNow();
      const check = () => ((this.conn.clock.synced && this.conn.clockFresh) || localNow() - t0 > 3000 ? resolve() : setTimeout(check, 50));
      check();
    });
  }

  private onVisible = () => {
    if (document.visibilityState !== "visible") return;
    // Timers were throttled while hidden: hold corrections until the fresh clock burst lands.
    this.settleUntil = localNow() + SETTLE_MS;
    this.smoother.reset();
    this.wakeLock = undefined; // the browser drops wake locks when hidden
    if (this.room?.playback.status === "playing") void this.holdWake();
  };

  /** Keep the screen (and so the audio) from sleeping while this device plays. */
  private async holdWake() {
    const wl = (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (!wl || this.wakeLock || document.visibilityState !== "visible") return;
    this.wakeLock = null;
    try {
      this.wakeLock = await wl.request("screen");
    } catch {
      this.wakeLock = undefined;
    }
  }

  private releaseWake() {
    void this.wakeLock?.release().catch(() => {});
    this.wakeLock = undefined;
  }

  private drop() {
    this.adapter?.destroy();
    this.adapter = undefined;
    this.loading = undefined;
    this.key = undefined;
    this.stamp = undefined;
    this.started = false;
    this.releaseWake();
    this.set({ engine: undefined, view: undefined, driftMs: null, dsp: false });
  }

  private set(p: Partial<PlayerView>) {
    this.view = { ...this.view, ...p };
    this.onChange();
  }
}
