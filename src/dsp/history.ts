/** The most recent samples of one channel, addressed by absolute sample number. */
export class History {
  private buf: Float32Array;
  private mask: number;
  /** Samples written since the stream opened. */
  total = 0;
  constructor(capacity: number) {
    let n = 1;
    while (n < capacity) n <<= 1;
    this.buf = new Float32Array(n);
    this.mask = n - 1;
  }
  get capacity() { return this.buf.length; }
  push(x: Float32Array) {
    for (let i = 0; i < x.length; i++) this.buf[(this.total + i) & this.mask] = x[i];
    this.total += x.length;
  }
  has(start: number, n: number) {
    return start >= 0 && start + n <= this.total && start >= this.total - this.buf.length;
  }
  copy(start: number, out: Float64Array, window?: Float64Array) {
    for (let i = 0; i < out.length; i++) out[i] = this.buf[(start + i) & this.mask] * (window ? window[i] : 1);
  }
}
