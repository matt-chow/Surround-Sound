/**
 * One Durable Object per room (SQLite-backed, Free plan). Uses the WebSocket Hibernation API so an
 * idle room costs no duration. All rules are in shared/room-core; this class is I/O only.
 */
import { DurableObject } from "cloudflare:workers";
import { KEEPALIVE, parseClientMessage, type ServerMsg } from "../shared/protocol";
import { connect, disconnect, handle, join, newDevice, newRoom, nextAlarm, tick, view, type Outcome, type RoomState } from "../shared/room-core";

const MAX_MSG_BYTES = 16 * 1024;
/** Unauthenticated sockets must say hello within this time. */
const HELLO_MS = 10_000;

interface Attachment {
  deviceId?: string;
  openedAt: number;
}

export const randomToken = (bytes = 32) => {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export const shortId = () => randomToken(6);

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

export class Room extends DurableObject<object> {
  private state?: RoomState;
  /** Per-socket message budget, refilled each second. In memory only: resets on hibernation, which is fine. */
  private budget = new Map<WebSocket, { n: number; at: number }>();

  constructor(ctx: DurableObjectState, env: object) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(KEEPALIVE, KEEPALIVE));
    ctx.blockConcurrencyWhile(async () => {
      this.state = await ctx.storage.get<RoomState>("room");
      if (!this.state) return;
      // After a restart the stored "connected" flags may be stale: trust only live sockets.
      const live = new Set(ctx.getWebSockets().map((ws) => (ws.deserializeAttachment() as Attachment | null)?.deviceId));
      for (const d of this.state.devices) d.connected = live.has(d.id);
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = Date.now();
    const op = url.pathname.split("/").pop();

    if (op === "ws") {
      if (!this.state) return json({ error: "no_room" }, 404);
      if (req.headers.get("Upgrade") !== "websocket") return json({ error: "expected_websocket" }, 426);
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ openedAt: now } satisfies Attachment);
      await this.schedule(Math.min(nextAlarm(this.state), now + HELLO_MS));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (op === "info") {
      if (!this.state) return json({ error: "no_room" }, 404);
      const host = this.state.devices.find((d) => d.id === this.state!.hostId);
      return json({ code: this.state.code, devices: this.state.devices.length, host: host?.name ?? "" });
    }

    const body = (await req.json().catch(() => ({}))) as { code?: string; name?: unknown; output?: unknown };
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 32) : "Device";
    const output = body.output !== false;
    const id = shortId();
    const token = randomToken();
    const hash = await sha256Hex(token);

    if (op === "create") {
      if (this.state) return json({ error: "exists" }, 409);
      this.state = newRoom(body.code!, now, newDevice(id, name, now, output), hash);
    } else if (op === "join") {
      if (!this.state) return json({ error: "no_room" }, 404);
      if (!join(this.state, newDevice(id, name, now, output), hash, now)) return json({ error: "full", message: "This room already has 10 devices." }, 409);
      this.broadcast({ t: "room", room: view(this.state) });
    } else return json({ error: "not_found" }, 404);

    await this.save();
    return json({ code: this.state.code, deviceId: id, token });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const now = Date.now();
    if (typeof raw !== "string" || raw.length > MAX_MSG_BYTES) return ws.close(1009, "message too large");
    if (!this.spend(ws, now)) return;
    const msg = parseClientMessage(raw);
    if (!msg) return this.send(ws, { t: "error", code: "bad_message", message: "Malformed message." });
    // Clock sync answers first, before any other work, to keep the round trip tight.
    if (msg.t === "ping") return this.send(ws, { t: "pong", t0: msg.t0, t1: Date.now() });
    const s = this.state;
    if (!s) return ws.close(4404, "room expired");
    const att = ws.deserializeAttachment() as Attachment;

    if (msg.t === "hello") {
      const hash = await sha256Hex(msg.token);
      const id = Object.keys(s.tokens).find((k) => s.tokens[k] === hash);
      if (!id) return ws.close(4401, "invalid session");
      for (const other of this.sockets(id)) if (other !== ws) other.close(4409, "replaced");
      ws.serializeAttachment({ ...att, deviceId: id } satisfies Attachment);
      this.apply(connect(s, id, now));
      this.send(ws, { t: "welcome", you: id, room: view(s), now: Date.now() });
      return this.commit();
    }
    if (!att.deviceId) return ws.close(4401, "say hello first");
    this.apply(handle(s, att.deviceId, msg, now, shortId), ws);
    await this.commit();
  }

  async webSocketClose(ws: WebSocket) {
    this.budget.delete(ws);
    const id = (ws.deserializeAttachment() as Attachment | null)?.deviceId;
    // Only the device's last socket going away means it disconnected.
    if (!id || !this.state || this.sockets(id).some((o) => o !== ws)) return;
    this.apply(disconnect(this.state, id, Date.now()));
    await this.commit();
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }

  async alarm() {
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment | null;
      if (!a?.deviceId && now - (a?.openedAt ?? 0) > HELLO_MS) ws.close(4401, "no hello");
    }
    if (!this.state) return;
    this.apply(tick(this.state, now));
    await this.commit();
  }

  // ---------- helpers ----------

  private dirty = false;

  private apply(o: Outcome, ws?: WebSocket) {
    const s = this.state!;
    if (o.error && ws) this.send(ws, { t: "error", ...o.error });
    for (const { to, msg } of o.direct) for (const w of this.sockets(to)) this.send(w, msg);
    for (const { id, reason } of o.close)
      for (const w of this.sockets(id)) {
        this.send(w, { t: "bye", reason });
        w.close(4000, reason);
      }
    if (o.changed) {
      this.dirty = true;
      this.broadcast({ t: "room", room: view(s) });
    }
    for (const m of o.broadcast) this.broadcast(m);
    if (o.expire) {
      this.broadcast({ t: "bye", reason: "expired" });
      for (const w of this.ctx.getWebSockets()) w.close(4410, "room expired");
      this.state = undefined;
    }
  }

  private async commit() {
    if (!this.state) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }
    if (this.dirty) await this.save();
    await this.schedule(nextAlarm(this.state));
  }

  private async save() {
    this.dirty = false;
    await this.ctx.storage.put("room", this.state);
  }

  private async schedule(at: number) {
    const cur = await this.ctx.storage.getAlarm();
    if (cur !== at) await this.ctx.storage.setAlarm(at);
  }

  private sockets(deviceId: string) {
    return this.ctx.getWebSockets().filter((w) => (w.deserializeAttachment() as Attachment | null)?.deviceId === deviceId);
  }

  private broadcast(msg: ServerMsg) {
    const data = JSON.stringify(msg);
    for (const w of this.ctx.getWebSockets()) if ((w.deserializeAttachment() as Attachment | null)?.deviceId) this.trySend(w, data);
  }

  private send(ws: WebSocket, msg: ServerMsg) {
    this.trySend(ws, JSON.stringify(msg));
  }

  private trySend(ws: WebSocket, data: string) {
    try {
      ws.send(data);
    } catch {
      /* socket already closing; its close handler cleans up */
    }
  }

  /** 40 messages/second per socket; beyond that messages are dropped. */
  private spend(ws: WebSocket, now: number) {
    const b = this.budget.get(ws) ?? { n: 40, at: now };
    b.n = Math.min(40, b.n + ((now - b.at) / 1000) * 40);
    b.at = now;
    this.budget.set(ws, b);
    if (b.n < 1) return false;
    b.n--;
    return true;
  }
}
