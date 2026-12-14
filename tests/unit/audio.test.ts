import { describe, expect, test } from "vitest";
import { analyse, confidence, correlate, makeChirp, placementAdvice, solveOffsets } from "../../src/client/audio/calibration";
import { roleMix } from "../../src/client/audio/graph";

const opts = { layout: "5.1" as const, crossoverHz: 100, surroundFx: true };

describe("routing", () => {
  test("stereo source: derived channels are virtual, mains are bass-managed when a sub exists", () => {
    expect(roleMix("L", 2, opts)).toMatchObject({ gains: [1, 0], highpassHz: 100, discrete: false });
    expect(roleMix("LFE", 2, opts)).toMatchObject({ gains: [0.5, 0.5], lowpassHz: 100 });
    expect(roleMix("SL", 2, opts)).toMatchObject({ delayMs: 12, discrete: false });
    expect(roleMix("SL", 2, { ...opts, surroundFx: false }).delayMs).toBeUndefined();
    expect(roleMix("L", 2, { ...opts, layout: "stereo" }).highpassHz).toBeUndefined();
  });
  test("a real 6-channel source routes discretely", () => {
    expect(roleMix("C", 6, opts)).toMatchObject({ gains: [0, 0, 1, 0, 0, 0], discrete: true });
    expect(roleMix("SR", 6, opts).gains[5]).toBe(1);
  });
  test("full mix keeps stereo; off is silent", () => {
    expect(roleMix("full", 2, opts).stereo).toBe(true);
    expect(roleMix("off", 2, opts).gains).toEqual([0, 0]);
  });
});

describe("acoustic calibration", () => {
  const sr = 48000;
  let seed = 3;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.2;

  test("finds a chirp in noise to the sample", () => {
    const tpl = makeChirp(sr);
    const sig = new Float32Array(sr).map(noise);
    const at = 20_000;
    tpl.forEach((v, i) => (sig[at + i] += v * 0.3));
    const r = correlate(sig, tpl, 10_000, 30_000);
    expect(r.index).toBe(at);
    expect(confidence(r.psr)).toBeGreaterThan(0.5);
  });
  test("pure noise gives low confidence", () => {
    const sig = new Float32Array(sr).map(noise);
    expect(confidence(correlate(sig, makeChirp(sr), 10_000, 30_000).psr)).toBeLessThan(0.35);
  });
  test("analyse + solve: recovers per-speaker lateness and equalises it", () => {
    const tpl = makeChirp(sr);
    const sig = new Float32Array(sr * 3).map(noise);
    const late = { a: 0, b: 12.5, c: 4 }; // ms each speaker arrives after schedule
    const expected = [
      { id: "a", at: 1000 },
      { id: "b", at: 1700 },
      { id: "c", at: 2400 },
    ];
    for (const e of expected) {
      const i = Math.round(((e.at + late[e.id as keyof typeof late]) / 1000) * sr);
      tpl.forEach((v, k) => (sig[i + k] += v * 0.3));
    }
    const m = analyse({ samples: sig, startLocal: 0 }, sr, expected);
    m.forEach((x) => expect(x.residualMs).toBeCloseTo(late[x.id as keyof typeof late], 0));
    const off = solveOffsets(m, { a: 0, b: 0, c: 0 });
    expect(off.b).toBe(0);
    expect(off.a).toBeCloseTo(12.5, 0);
    expect(off.c).toBeCloseTo(8.5, 0);
  });
  test("low-confidence measurements are not applied", () => {
    expect(solveOffsets([{ id: "a", residualMs: 5, confidence: 0.1 }], { a: 3 })).toEqual({});
  });
});

describe("placement", () => {
  test("suggests channels by angle and aligns arrivals at the listener", () => {
    const rows = placementAdvice(
      [
        { id: "l", x: 0.2, y: 0.1 },
        { id: "c", x: 0.5, y: 0.1 },
        { id: "r", x: 0.8, y: 0.1 },
        { id: "sl", x: 0.1, y: 0.9 },
      ],
      { x: 0.5, y: 0.6 },
      { w: 5, h: 4 },
    );
    expect(rows.map((r) => r.role)).toEqual(["L", "C", "R", "SL"]);
    const c = rows.find((r) => r.id === "c")!;
    expect(c.dist).toBeCloseTo(2, 5);
    expect(c.acousticMs).toBeCloseTo(5.83, 1);
    expect(Math.min(...rows.map((r) => r.alignMs))).toBe(0);
  });
});
