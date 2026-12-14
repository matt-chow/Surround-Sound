import { describe, expect, test } from "vitest";
import { Clock } from "../../src/client/sync/clock";
import { Smoother, decide } from "../../src/client/sync/drift";

describe("clock", () => {
  test("recovers a known offset from noisy, asymmetric samples", () => {
    const c = new Clock();
    const trueOffset = 12_345.6;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 24; i++) {
      const t0 = 1000 * i;
      const up = 10 + rnd() * (i % 4 === 0 ? 200 : 6); // occasional slow sample
      const down = 10 + rnd() * 6;
      c.add(t0, t0 + up + trueOffset, t0 + up + down);
    }
    expect(Math.abs(c.offset - trueOffset)).toBeLessThan(4);
    expect(c.synced).toBe(true);
    expect(c.uncertainty).toBeGreaterThan(9);
    expect(c.toLocal(c.serverNow(500))).toBeCloseTo(500);
  });
  test("ignores impossible samples and resets", () => {
    const c = new Clock();
    c.add(100, 5, 50);
    c.add(0, 5, 20_000);
    expect(c.samples).toHaveLength(0);
    c.add(0, 10, 4);
    c.reset();
    expect(c.synced).toBe(false);
  });
});

describe("drift correction", () => {
  test("deadband, smooth nudge, then jump", () => {
    expect(decide(1, "buffer", "physical", "smooth").kind).toBe("none");
    const ahead = decide(20, "buffer", "physical", "smooth");
    expect(ahead.kind).toBe("rate");
    if (ahead.kind === "rate") expect(ahead.rate).toBeLessThan(1);
    const behind = decide(-100, "element", "physical", "smooth");
    if (behind.kind !== "rate") throw new Error("expected rate");
    expect(behind.rate).toBeGreaterThan(1);
    expect(behind.rate).toBeLessThanOrEqual(1.02);
    expect(decide(500, "element", "physical", "smooth").kind).toBe("seek");
  });
  test("snap policy and YouTube never nudge rate", () => {
    expect(decide(30, "buffer", "physical", "snap").kind).toBe("seek");
    expect(decide(120, "youtube", "physical", "smooth").kind).toBe("seek");
    expect(decide(120, "youtube", "remote", "smooth").kind).toBe("none");
  });
  test("remote mode tolerates more", () => {
    expect(decide(40, "element", "remote", "smooth").kind).toBe("none");
  });
  test("median smoother rejects a spike", () => {
    const s = new Smoother(5);
    [1, 2, 1, 2].forEach((x) => s.push(x));
    expect(s.push(400)).toBe(2);
  });
});
