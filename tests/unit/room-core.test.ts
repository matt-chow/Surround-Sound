import { describe, expect, test } from "vitest";
import { HOST_GRACE_MS, IDLE_MS, MAX_DEVICES, STALE_DEVICE_MS, parseClientMessage, youtubeId, type ClientMsg } from "../../src/shared/protocol";
import { assignRoles, connect, currentPosition, disconnect, handle, join, leadMs, newDevice, newRoom, nextAlarm, prepareTimeoutMs, tick, type RoomState } from "../../src/shared/room-core";

let n = 0;
const id = () => `i${++n}`;
const T0 = 1_000_000;

function room(devices = 3): RoomState {
  const s = newRoom("ABCDEF", T0, newDevice("host", "Host", T0, true), "h0");
  connect(s, "host", T0);
  for (let i = 1; i < devices; i++) {
    join(s, newDevice(`d${i}`, `D${i}`, T0 + i, true), `h${i}`, T0 + i);
    connect(s, `d${i}`, T0 + i);
  }
  return s;
}
const run = (s: RoomState, from: string, msg: ClientMsg, now = T0 + 100) => handle(s, from, msg, now, id);
const withTrack = (s: RoomState, count = 1) => {
  for (let i = 0; i < count; i++) run(s, "host", { t: "queue.add", title: `T${i}`, media: { kind: "url", url: `https://x.test/${i}.mp3` } });
  return s.queue.map((q) => q.id);
};

describe("capacity", () => {
  test("10 devices including host, the 11th is refused", () => {
    const s = room(MAX_DEVICES);
    expect(s.devices).toHaveLength(10);
    expect(join(s, newDevice("x", "X", T0, true), "hx", T0 + 50)).toBe(false);
  });
  test("long-gone devices free their slot", () => {
    const s = room(MAX_DEVICES);
    disconnect(s, "d3", T0 + 100);
    expect(join(s, newDevice("x", "X", T0, true), "hx", T0 + 200)).toBe(false);
    expect(join(s, newDevice("x", "X", T0, true), "hx", T0 + 100 + STALE_DEVICE_MS + 1)).toBe(true);
    expect(s.devices.map((d) => d.id)).not.toContain("d3");
    expect(s.tokens.d3).toBeUndefined();
  });
});

describe("host permissions", () => {
  test("listeners cannot control playback, queue or settings", () => {
    const s = room();
    for (const m of [{ t: "play" }, { t: "pause" }, { t: "next" }, { t: "settings", patch: { mode: "remote" } }, { t: "queue.add", title: "x", media: { kind: "youtube", videoId: "dQw4w9WgXcQ" } }, { t: "kick", id: "host" }] as ClientMsg[])
      expect(run(s, "d1", m).error?.code).toBe("not_host");
  });
  test("host needs permission to adjust a listener's speaker", () => {
    const s = room();
    expect(run(s, "host", { t: "device", id: "d1", patch: { volume: 0.2 } }).error?.code).toBe("no_permission");
    run(s, "d1", { t: "device", id: "d1", patch: { allowRemote: true } });
    expect(run(s, "host", { t: "device", id: "d1", patch: { volume: 0.2 } }).error).toBeUndefined();
    expect(s.devices.find((d) => d.id === "d1")!.volume).toBe(0.2);
    expect(run(s, "host", { t: "device", id: "d1", patch: { allowRemote: false } }).error?.code).toBe("forbidden");
    expect(run(s, "host", { t: "device", id: "d2", patch: { pos: { x: 0.2, y: 0.3 } } }).error).toBeUndefined();
  });
  test("a listener cannot change another listener", () => {
    const s = room();
    expect(run(s, "d1", { t: "device", id: "d2", patch: { muted: true } }).error?.code).toBe("not_host");
  });
  test("p2p items must be owned by the sender", () => {
    const s = room();
    const media = { kind: "p2p" as const, ownerId: "d1", size: 10, sha256: "a".repeat(64), mime: "audio/mpeg" };
    expect(run(s, "host", { t: "queue.add", title: "f", media }).error?.code).toBe("bad_owner");
  });
});

describe("ownership", () => {
  test("transfer to a connected device", () => {
    const s = room();
    run(s, "host", { t: "transfer", to: "d2" });
    expect(s.hostId).toBe("d2");
    expect(run(s, "host", { t: "pause" }).error?.code).toBe("not_host");
  });
  test("host disconnect: 60 s grace, then the earliest joined device takes over", () => {
    const s = room();
    disconnect(s, "host", T0 + 1000);
    expect(s.hostGraceUntil).toBe(T0 + 1000 + HOST_GRACE_MS);
    expect(nextAlarm(s)).toBe(T0 + 1000 + HOST_GRACE_MS);
    tick(s, T0 + 1000 + HOST_GRACE_MS - 1);
    expect(s.hostId).toBe("host");
    tick(s, T0 + 1000 + HOST_GRACE_MS);
    expect(s.hostId).toBe("d1");
  });
  test("host reconnecting within grace keeps ownership", () => {
    const s = room();
    disconnect(s, "host", T0 + 1000);
    connect(s, "host", T0 + 30_000);
    tick(s, T0 + 1000 + HOST_GRACE_MS);
    expect(s.hostId).toBe("host");
    expect(s.hostGraceUntil).toBeUndefined();
  });
  test("host leaving hands over immediately", () => {
    const s = room();
    run(s, "host", { t: "leave" });
    expect(s.hostId).toBe("d1");
  });
  test("if nobody was around when grace ran out, the first device back becomes host", () => {
    const s = room(2);
    disconnect(s, "d1", T0 + 10);
    disconnect(s, "host", T0 + 20);
    tick(s, T0 + 20 + HOST_GRACE_MS);
    expect(s.hostId).toBe("host");
    connect(s, "d1", T0 + 20 + HOST_GRACE_MS + 5);
    expect(s.hostId).toBe("d1");
  });
});

describe("playback and readiness", () => {
  test("physical/wait: starts only when every output device is ready, scheduled ahead", () => {
    const s = room();
    const [a] = withTrack(s);
    run(s, "host", { t: "play" });
    expect(s.playback).toMatchObject({ status: "preparing", itemId: a, position: 0 });
    const e = s.playback.epoch;
    run(s, "host", { t: "ready", epoch: e });
    run(s, "d1", { t: "ready", epoch: e });
    expect(s.playback.status).toBe("preparing");
    run(s, "d2", { t: "ready", epoch: e - 1 }); // stale epoch ignored
    expect(s.playback.status).toBe("preparing");
    run(s, "d2", { t: "ready", epoch: e }, T0 + 500);
    expect(s.playback.status).toBe("playing");
    expect(s.playback.anchor).toBe(T0 + 500 + leadMs(s.settings));
  });
  test("controller-only devices are not waited for", () => {
    const s = room(2);
    run(s, "d1", { t: "device", id: "d1", patch: { output: false } });
    withTrack(s);
    run(s, "host", { t: "play" });
    run(s, "host", { t: "ready", epoch: s.playback.epoch });
    expect(s.playback.status).toBe("playing");
  });
  test("slow devices: deadline starts the room anyway", () => {
    const s = room();
    withTrack(s);
    run(s, "host", { t: "play" }, T0);
    expect(nextAlarm(s)).toBe(T0 + prepareTimeoutMs(s.settings));
    tick(s, T0 + prepareTimeoutMs(s.settings));
    expect(s.playback.status).toBe("playing");
  });
  test("independent recovery uses a short deadline", () => {
    const s = room();
    run(s, "host", { t: "settings", patch: { recovery: "independent", mode: "remote" } });
    expect(prepareTimeoutMs(s.settings)).toBeLessThan(5000);
  });
  test("a device failing to load does not block; all failing pauses with reasons", () => {
    const s = room(2);
    withTrack(s);
    run(s, "host", { t: "play" });
    const e = s.playback.epoch;
    run(s, "host", { t: "fail", epoch: e, reason: "CORS" });
    run(s, "d1", { t: "fail", epoch: e, reason: "CORS" });
    expect(s.playback.status).toBe("paused");
    expect(s.playback.failed).toEqual({ host: "CORS", d1: "CORS" });
  });
  test("pause captures the position; seek re-prepares", () => {
    const s = room(1);
    withTrack(s);
    run(s, "host", { t: "play" }, T0);
    run(s, "host", { t: "ready", epoch: s.playback.epoch }, T0);
    run(s, "host", { t: "pause" }, s.playback.anchor + 4000);
    expect(s.playback).toMatchObject({ status: "paused", position: 4 });
    run(s, "host", { t: "seek", position: 30 }, T0 + 9000);
    expect(s.playback).toMatchObject({ status: "paused", position: 30 });
    run(s, "host", { t: "play" }, T0 + 9500);
    expect(s.playback).toMatchObject({ status: "preparing", position: 30 });
    run(s, "host", { t: "seek", position: 50 }, T0 + 9600);
    expect(s.playback).toMatchObject({ status: "preparing", position: 50 });
  });
  test("position math", () => {
    const p = { itemId: "a", status: "playing" as const, position: 10, anchor: T0, epoch: 1, ready: [], failed: {} };
    expect(currentPosition(p, T0 + 2500)).toBe(12.5);
    expect(currentPosition(p, T0 - 500)).toBe(9.5);
    expect(currentPosition({ ...p, status: "paused" }, T0 + 9999)).toBe(10);
  });
  test("stall in wait mode re-buffers everyone once per cooldown", () => {
    const s = room(2);
    withTrack(s);
    run(s, "host", { t: "play" }, T0);
    tick(s, T0 + 60_000);
    const e = s.playback.epoch;
    run(s, "d1", { t: "stall", epoch: e }, T0 + 70_000);
    expect(s.playback.status).toBe("preparing");
    const e2 = s.playback.epoch;
    tick(s, T0 + 90_000);
    run(s, "d1", { t: "stall", epoch: e2 }, T0 + 80_000);
    expect(s.playback.epoch).toBe(e2);
  });
  test("ended advances; early ended is ignored; repeat and stop at end", () => {
    const s = room(1);
    const [a, b] = withTrack(s, 2);
    run(s, "host", { t: "meta", itemId: a, durationSec: 100 });
    run(s, "host", { t: "play" }, T0);
    run(s, "host", { t: "ready", epoch: s.playback.epoch }, T0);
    run(s, "host", { t: "ended", epoch: s.playback.epoch }, T0 + 5000);
    expect(s.playback.itemId).toBe(a);
    run(s, "host", { t: "ended", epoch: s.playback.epoch }, T0 + 101_000);
    expect(s.playback.itemId).toBe(b);
    run(s, "host", { t: "ready", epoch: s.playback.epoch }, T0 + 101_000);
    run(s, "host", { t: "ended", epoch: s.playback.epoch }, T0 + 400_000);
    expect(s.playback.status).toBe("stopped");
    run(s, "host", { t: "settings", patch: { repeat: "all" } });
    run(s, "host", { t: "play", itemId: b }, T0 + 500_000);
    run(s, "host", { t: "ready", epoch: s.playback.epoch }, T0 + 500_000);
    run(s, "host", { t: "ended", epoch: s.playback.epoch }, T0 + 900_000);
    expect(s.playback.itemId).toBe(a);
  });
  test("queue move and remove; removing the current item stops", () => {
    const s = room(1);
    const [a, b, c] = withTrack(s, 3);
    run(s, "host", { t: "queue.move", id: c, to: 0 });
    expect(s.queue.map((q) => q.id)).toEqual([c, a, b]);
    run(s, "host", { t: "play", itemId: a });
    run(s, "host", { t: "queue.remove", id: a });
    expect(s.playback.status).toBe("stopped");
    expect(s.queue.map((q) => q.id)).toEqual([c, b]);
  });
});

describe("roles", () => {
  test("layout assigns roles in join order; explicit choices are respected; controllers are off", () => {
    const s = room(4);
    s.settings.layout = "2.1";
    expect(assignRoles(s)).toEqual({ host: "L", d1: "R", d2: "LFE", d3: "L" });
    s.devices.find((d) => d.id === "d1")!.channel = "LFE";
    s.devices.find((d) => d.id === "d3")!.output = false;
    expect(assignRoles(s)).toEqual({ host: "L", d1: "LFE", d2: "R", d3: "off" });
  });
});

describe("expiry", () => {
  test("30 minutes without activity expires the room", () => {
    const s = room(2);
    expect(tick(s, T0 + IDLE_MS - 1).expire).toBeFalsy();
    expect(tick(s, T0 + IDLE_MS + 10).expire).toBe(true);
  });
  test("music playing to connected devices keeps it alive", () => {
    const s = room(1);
    withTrack(s);
    run(s, "host", { t: "play" }, T0);
    run(s, "host", { t: "ready", epoch: s.playback.epoch }, T0);
    expect(tick(s, T0 + IDLE_MS / 2).expire).toBeFalsy();
    expect(tick(s, T0 + IDLE_MS + 10).expire).toBeFalsy();
  });
  test("pings do not count as activity", () => {
    const s = room(1);
    run(s, "host", { t: "ping", t0: 1 }, T0 + IDLE_MS - 10);
    expect(tick(s, T0 + IDLE_MS + 200).expire).toBe(true);
  });
});

describe("validation", () => {
  test("rejects malformed and out-of-range messages", () => {
    for (const raw of ["nope", "[]", '{"t":"seek","position":-1}', '{"t":"device","id":"x","patch":{"volume":2}}', '{"t":"queue.add","title":"x","media":{"kind":"url","url":"javascript:alert(1)"}}', '{"t":"settings","patch":{"layout":"7.1"}}', '{"t":"unknown"}', '{"t":"ready"}'])
      expect(parseClientMessage(raw)).toBeNull();
  });
  test("accepts well-formed messages", () => {
    expect(parseClientMessage('{"t":"device","id":"a","patch":{"volume":0.5,"channel":"SL"}}')).toEqual({ t: "device", id: "a", patch: { volume: 0.5, channel: "SL" } });
  });
  test("youtube ids from common link shapes", () => {
    for (const u of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3", "https://youtu.be/dQw4w9WgXcQ", "https://youtube.com/shorts/dQw4w9WgXcQ", "https://music.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"])
      expect(youtubeId(u)).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://evil.test/watch?v=dQw4w9WgXcQ")).toBeNull();
  });
});

describe("diagnostics flag", () => {
  test("only the host turns it on; it clears when the host drops or hands over", () => {
    const s = room(3);
    expect(run(s, "d1", { t: "diag", on: true }).error?.code).toBe("not_host");
    expect(run(s, "host", { t: "diag", on: true }).changed).toBe(true);
    expect(s.diag).toBe(true);
    expect(run(s, "host", { t: "diag", on: true }).changed).toBe(false);
    disconnect(s, "host", T0 + 200);
    expect(s.diag).toBeUndefined();
    connect(s, "host", T0 + 300);
    run(s, "host", { t: "diag", on: true });
    run(s, "host", { t: "transfer", to: "d1" });
    expect(s.diag).toBeUndefined();
    expect(parseClientMessage('{"t":"diag","on":"yes"}')).toBeNull();
  });
});
