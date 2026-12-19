// Integration: a real Worker + Durable Object, 10 simulated devices over WebSockets.
// Run against local dev:   npm run worker:dev   then   npm run test:integration
// Run against a deploy:    BASE=https://surround-sound-staging.<sub>.workers.dev npm run test:integration
import { test } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://localhost:8787";
const WS_BASE = BASE.replace(/^http/, "ws");

async function post(path, body) {
  const res = await fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

/** A simulated device: connects, says hello, records every message. */
class Device {
  constructor(code, session) {
    this.code = code;
    this.session = session;
    this.msgs = [];
    this.waiters = [];
  }
  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`${WS_BASE}/api/rooms/${this.code}/ws`);
      this.ws.onopen = () => this.send({ t: "hello", token: this.session.token });
      this.ws.onerror = reject;
      this.ws.onclose = (e) => {
        this.closed = e;
        this.flush();
      };
      this.ws.onmessage = (e) => {
        if (e.data === "ka") return void (this.keepalives = (this.keepalives ?? 0) + 1), this.flush();
        const m = JSON.parse(e.data);
        this.msgs.push(m);
        if (m.t === "welcome" || m.t === "room") this.room = m.room;
        if (m.t === "welcome") resolve(this);
        this.flush();
      };
    });
  }
  send(m) {
    this.ws.send(JSON.stringify(m));
  }
  flush() {
    this.waiters = this.waiters.filter((w) => !w());
  }
  /** Resolves when pred(device) holds. */
  until(pred, ms = 5000) {
    return new Promise((resolve, reject) => {
      const where = new Error().stack?.split("\n")[3]?.trim();
      const timer = setTimeout(() => reject(new Error(`timed out waiting ${where}`)), ms);
      const check = () => {
        if (!pred(this)) return false;
        clearTimeout(timer);
        resolve(this);
        return true;
      };
      if (!check()) this.waiters.push(check);
    });
  }
  last(t) {
    return this.msgs.findLast((m) => m.t === t);
  }
  close() {
    this.ws.close();
  }
}

test("10-device room: capacity, permissions, sync start, clock, transfer", async () => {
  const health = await fetch(BASE + "/api/health");
  assert.equal(health.status, 200);

  const created = await post("/api/rooms", { name: "Host", output: true });
  assert.equal(created.status, 200);
  const { code } = created.body;
  assert.match(code, /^[A-Z2-9]{6}$/);

  const info = await (await fetch(`${BASE}/api/rooms/${code}`)).json();
  assert.equal(info.host, "Host");

  const sessions = [created.body];
  for (let i = 1; i < 10; i++) {
    const r = await post(`/api/rooms/${code}/join`, { name: `Speaker ${i}` });
    assert.equal(r.status, 200, `join ${i}`);
    sessions.push(r.body);
  }
  const eleventh = await post(`/api/rooms/${code}/join`, { name: "Too many" });
  assert.equal(eleventh.status, 409);
  assert.equal(eleventh.body.error, "full");

  const devices = await Promise.all(sessions.map((s) => new Device(code, s).open()));
  const [host, a] = devices;
  await host.until((d) => d.room.devices.filter((x) => x.connected).length === 10);

  // Bad token is refused.
  const bad = new WebSocket(`${WS_BASE}/api/rooms/${code}/ws`);
  const badClose = await new Promise((r) => {
    bad.onopen = () => bad.send(JSON.stringify({ t: "hello", token: "x".repeat(43) }));
    bad.onclose = (e) => r(e.code);
  });
  assert.equal(badClose, 4401);

  // Clock: several pings, server time within a sane window of local time.
  const samples = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    host.send({ t: "ping", t0 });
    await host.until((d) => d.msgs.some((m) => m.t === "pong" && m.t0 === t0));
    samples.push({ rtt: Date.now() - t0 });
  }
  assert.ok(Math.min(...samples.map((s) => s.rtt)) < 2000);

  // Listener cannot control playback.
  a.send({ t: "play" });
  await a.until((d) => d.last("error")?.code === "not_host");

  // Host queues and plays: room waits for every device to report ready.
  host.send({ t: "queue.add", title: "Tone", media: { kind: "url", url: "https://example.com/tone.mp3" } });
  await host.until((d) => d.room.queue.length === 1);
  host.send({ t: "play" });
  await host.until((d) => d.room.playback.status === "preparing");
  const epoch = host.room.playback.epoch;
  for (const d of devices.slice(0, 9)) d.send({ t: "ready", epoch });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(host.room.playback.status, "preparing", "still waiting for the 10th device");
  devices[9].send({ t: "ready", epoch });
  await Promise.all(devices.map((d) => d.until((x) => x.room.playback.status === "playing")));
  const anchors = new Set(devices.map((d) => d.room.playback.anchor));
  assert.equal(anchors.size, 1, "every device got the same scheduled start");

  // Remote speaker control requires the listener's permission.
  host.send({ t: "device", id: a.session.deviceId, patch: { volume: 0.1 } });
  await host.until((d) => d.last("error")?.code === "no_permission");
  a.send({ t: "device", id: a.session.deviceId, patch: { allowRemote: true } });
  await host.until((d) => d.room.devices.find((x) => x.id === a.session.deviceId).allowRemote);
  host.send({ t: "device", id: a.session.deviceId, patch: { volume: 0.1 } });
  await a.until((d) => d.room.devices.find((x) => x.id === a.session.deviceId).volume === 0.1);

  // The idle keepalive is answered by auto-response: room code would have replied bad_message instead.
  a.ws.send("ka");
  await a.until((d) => d.keepalives === 1);

  // The host's diag flag reaches every device.
  host.send({ t: "diag", on: true });
  await a.until((d) => d.room.diag === true);

  // Diagnostics go to the host.
  a.send({ t: "status", diag: { rttMs: 20, offsetMs: 3, jitterMs: 1, driftMs: 2, engine: "buffer", buffering: false, outputLatencyMs: 12, calConfidence: null } });
  await host.until((d) => d.last("status")?.from === a.session.deviceId);

  // Ownership transfer.
  host.send({ t: "transfer", to: a.session.deviceId });
  await devices[5].until((d) => d.room.hostId === a.session.deviceId);
  host.send({ t: "pause" });
  await host.until((d) => d.last("error")?.code === "not_host");

  // Reconnect with the same token keeps identity.
  devices[3].close();
  await host.until((d) => !d.room.devices.find((x) => x.id === sessions[3].deviceId).connected);
  const again = await new Device(code, sessions[3]).open();
  assert.equal(again.last("welcome").you, sessions[3].deviceId);

  // Kick.
  a.send({ t: "kick", id: sessions[9].deviceId });
  await devices[9].until((d) => d.closed);
  await a.until((d) => d.room.devices.length === 9);

  for (const d of [...devices, again]) d.close();
});

test("unknown and malformed room codes", async () => {
  assert.equal((await fetch(`${BASE}/api/rooms/ZZZZZZ`)).status, 404);
  assert.equal((await fetch(`${BASE}/api/rooms/not-a-code`)).status, 404);
  assert.equal((await post(`/api/rooms/ZZZZZZ/join`, { name: "x" })).status, 404);
});
