/**
 * Server clock estimate from ping/pong samples (NTP-style). Each sample gives
 * offset = t1 - (t0 + t3) / 2 with error bounded by half its round trip, so the
 * estimate uses the median offset of the fastest third of recent samples.
 */
export const localNow = () => performance.timeOrigin + performance.now();

export interface Sample {
  rtt: number;
  offset: number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export class Clock {
  samples: Sample[] = [];
  constructor(private keep = 24) {}

  /** t0: local send, t1: server time, t3: local receive (all ms). */
  add(t0: number, t1: number, t3: number) {
    const rtt = t3 - t0;
    if (rtt < 0 || rtt > 10_000) return; // clock jumped (sleep) or a stuck socket: not a usable sample
    this.samples.push({ rtt, offset: t1 - (t0 + t3) / 2 });
    if (this.samples.length > this.keep) this.samples.shift();
  }

  /** Forget everything, e.g. after the device slept and its clocks may have jumped. */
  reset() {
    this.samples = [];
  }

  get synced() {
    return this.samples.length >= 3;
  }

  private best() {
    const s = [...this.samples].sort((a, b) => a.rtt - b.rtt);
    return s.slice(0, Math.max(3, Math.ceil(s.length / 3)));
  }

  /** Server ms minus local ms. */
  get offset() {
    return this.samples.length ? median(this.best().map((s) => s.offset)) : 0;
  }

  get rtt() {
    return this.samples.length ? median(this.samples.map((s) => s.rtt)) : 0;
  }

  get minRtt() {
    return this.samples.length ? Math.min(...this.samples.map((s) => s.rtt)) : 0;
  }

  get jitter() {
    if (this.samples.length < 2) return 0;
    const m = this.samples.reduce((a, s) => a + s.rtt, 0) / this.samples.length;
    return Math.sqrt(this.samples.reduce((a, s) => a + (s.rtt - m) ** 2, 0) / this.samples.length);
  }

  /** Worst-case error of the offset if the network path were fully asymmetric. Honest bound, usually pessimistic. */
  get uncertainty() {
    return this.minRtt / 2;
  }

  serverNow(local = localNow()) {
    return local + this.offset;
  }

  toLocal(server: number) {
    return server - this.offset;
  }
}
