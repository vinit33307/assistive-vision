// Section 4.7 / Table 4.2 - client-side performance measurement.
// Records per-module latency (detection, OCR, server requests, end-to-end
// command-to-speech) so the evaluation chapter can report measured numbers.

export class Metrics {
  constructor(limit = 1000) {
    this.limit = limit;
    this.samples = []; // { t, name, ms }
    this.frameTimes = [];
  }

  record(name, ms) {
    this.samples.push({ t: new Date().toISOString(), name, ms });
    if (this.samples.length > this.limit) this.samples.shift();
  }

  tickFrame() {
    const t = performance.now();
    this.frameTimes.push(t);
    while (this.frameTimes.length && t - this.frameTimes[0] > 5000) this.frameTimes.shift();
  }

  /** Detection passes per second over the last 5 s. */
  get fps() {
    const f = this.frameTimes;
    if (f.length < 2) return 0;
    return ((f.length - 1) * 1000) / (f.at(-1) - f[0]);
  }

  summary() {
    const by = new Map();
    for (const s of this.samples) {
      if (!by.has(s.name)) by.set(s.name, []);
      by.get(s.name).push(s.ms);
    }
    return [...by].map(([name, arr]) => {
      const sorted = [...arr].sort((a, b) => a - b);
      const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
      return { name, n: arr.length, mean: arr.reduce((a, b) => a + b, 0) / arr.length, p50: q(0.5), p95: q(0.95) };
    });
  }

  toCSV() {
    const env = `# userAgent: ${navigator.userAgent.replace(/[\r\n]/g, ' ')}\n`;
    return env + 'timestamp,metric,ms\n' + this.samples.map((s) => `${s.t},${s.name},${s.ms.toFixed(1)}`).join('\n');
  }
}
