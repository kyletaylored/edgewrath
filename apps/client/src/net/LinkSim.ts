/**
 * Client-side network conditioner for testing (PRD M2: 150 ms RTT, 2% loss).
 * Delays each direction by half the RTT (± jitter) and drops a percentage of
 * messages, preserving order like a real stream would.
 */
export class LinkSim {
  private lastOut = 0;
  private lastIn = 0;
  sent = 0;
  dropped = 0;

  constructor(
    public rttMs: number,
    public lossPct: number,
    public jitterMs = Math.min(15, rttMs * 0.1),
  ) {}

  get active(): boolean {
    return this.rttMs > 0 || this.lossPct > 0;
  }

  private schedule(fn: () => void, dir: "out" | "in"): void {
    this.sent++;
    if (this.lossPct > 0 && Math.random() * 100 < this.lossPct) {
      this.dropped++;
      return;
    }
    if (this.rttMs <= 0) {
      fn();
      return;
    }
    const now = performance.now();
    const delay = this.rttMs / 2 + (Math.random() * 2 - 1) * this.jitterMs;
    const last = dir === "out" ? this.lastOut : this.lastIn;
    const at = Math.max(last, now + delay);
    if (dir === "out") this.lastOut = at;
    else this.lastIn = at;
    setTimeout(fn, at - now);
  }

  outgoing(fn: () => void): void {
    this.schedule(fn, "out");
  }

  incoming(fn: () => void): void {
    this.schedule(fn, "in");
  }
}
