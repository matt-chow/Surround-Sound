import type { ClientMsg, RoomView, ServerMsg } from "../../shared/protocol";
import { Clock, localNow } from "../sync/clock";

export interface Session {
  code: string;
  deviceId: string;
  token: string;
}

export type ConnState = "connecting" | "open" | "reconnecting" | "ended";

/** Close codes after which retrying cannot help. */
const FINAL: Record<number, string> = {
  4401: "This device's session is no longer valid for this room.",
  4404: "This room has ended.",
  4410: "This room expired after 30 minutes without activity.",
  4000: "You left the room.",
  4409: "This device opened the room in another tab.",
};

const PING_EVERY_MS = 10_000;
const DEAD_AFTER_MS = 25_000;

/**
 * One WebSocket to the room with automatic reconnect (exponential backoff), a heartbeat that also
 * feeds the clock estimate, and a fresh clock burst whenever the page wakes from background or sleep.
 */
export class Connection {
  readonly clock = new Clock();
  state: ConnState = "connecting";
  room?: RoomView;
  endedReason?: string;
  private ws?: WebSocket;
  private attempt = 0;
  private timers: number[] = [];
  private lastPong = 0;
  private closedByUs = false;

  constructor(
    readonly session: Session,
    private onMessage: (m: ServerMsg) => void,
    private onState: (s: ConnState) => void,
  ) {
    document.addEventListener("visibilitychange", this.onVisible);
    window.addEventListener("online", this.onOnline);
    this.open();
  }

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Re-measure the clock quickly: 8 pings 120 ms apart. */
  burst() {
    for (let i = 0; i < 8; i++) this.later(() => this.send({ t: "ping", t0: localNow() }), i * 120);
  }

  close() {
    this.closedByUs = true;
    document.removeEventListener("visibilitychange", this.onVisible);
    window.removeEventListener("online", this.onOnline);
    this.clearTimers();
    this.ws?.close();
    this.setState("ended");
  }

  private open() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/api/rooms/${this.session.code}/ws`);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: "hello", token: this.session.token } satisfies ClientMsg));
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === "pong") {
        this.lastPong = localNow();
        this.clock.add(m.t0, m.t1, this.lastPong);
      }
      if (m.t === "welcome") {
        this.attempt = 0;
        this.lastPong = localNow();
        this.setState("open");
        this.burst();
        this.heartbeat();
      }
      if (m.t === "welcome" || m.t === "room") this.room = m.room;
      this.onMessage(m);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.clearTimers();
      if (this.closedByUs) return;
      const final = FINAL[e.code];
      if (final) {
        this.endedReason = final;
        return this.setState("ended");
      }
      this.setState("reconnecting");
      const delay = Math.min(10_000, 500 * 2 ** this.attempt++) * (0.75 + Math.random() / 2);
      this.later(() => this.open(), delay);
    };
  }

  private heartbeat() {
    this.later(() => {
      if (localNow() - this.lastPong > DEAD_AFTER_MS) return this.ws?.close(); // half-open socket: force a reconnect
      this.send({ t: "ping", t0: localNow() });
      this.heartbeat();
    }, PING_EVERY_MS);
  }

  private onVisible = () => {
    if (document.visibilityState !== "visible") return;
    // Timers were throttled and the device may have slept: clocks can have jumped.
    this.clock.reset();
    if (this.ws?.readyState === WebSocket.OPEN) this.burst();
    else if (this.state === "reconnecting") this.reconnectNow();
  };

  private onOnline = () => {
    if (this.state === "reconnecting") this.reconnectNow();
  };

  private reconnectNow() {
    this.clearTimers();
    this.attempt = 0;
    this.open();
  }

  private setState(s: ConnState) {
    this.state = s;
    this.onState(s);
  }

  private later(fn: () => void, ms: number) {
    this.timers.push(window.setTimeout(fn, ms));
  }

  private clearTimers() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }
}

// ---------- HTTP ----------

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { "content-type": "application/json" } });
  } catch {
    throw new ApiError("offline", "Can't reach the room service. Check your connection.");
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new ApiError(body.error ?? "error", body.message ?? (res.status === 404 ? "No room with that code. It may have expired." : `Request failed (${res.status}).`));
  return body as T;
}

export const api = {
  create: (name: string, output: boolean) => call<Session>("/api/rooms", { method: "POST", body: JSON.stringify({ name, output }) }),
  join: (code: string, name: string, output: boolean) => call<Session>(`/api/rooms/${code}/join`, { method: "POST", body: JSON.stringify({ name, output }) }),
  info: (code: string) => call<{ code: string; devices: number; host: string }>(`/api/rooms/${code}`),
};
