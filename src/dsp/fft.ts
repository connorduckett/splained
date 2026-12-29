/** In-place complex radix-2 FFT with cached twiddles. */
export class FFT {
  readonly n: number;
  private cos: Float64Array;
  private sin: Float64Array;
  private rev: Uint32Array;
  constructor(n: number) {
    if (n < 2 || n & (n - 1)) throw new Error("FFT size must be a power of two");
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r = (r << 1) | ((i >> b) & 1);
      this.rev[i] = r >>> 0;
    }
  }
  forward(re: Float64Array, im: Float64Array) {
    const { n, cos, sin, rev } = this;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let s = 0; s < n; s += size) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const a = s + k, b = a + half, c = cos[t], d = sin[t];
          const xr = re[b] * c + im[b] * d, xi = im[b] * c - re[b] * d;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }
  /** Unscaled inverse: swap the parts, transform, swap back. */
  inverse(re: Float64Array, im: Float64Array) {
    this.forward(im, re);
  }
}

const ffts = new Map<number, FFT>();
export const fftOf = (n: number) => ffts.get(n) ?? (ffts.set(n, new FFT(n)), ffts.get(n)!);

const hanns = new Map<number, Float64Array>();
export function hann(n: number) {
  let w = hanns.get(n);
  if (!w) {
    w = new Float64Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    hanns.set(n, w);
  }
  return w;
}

/** Transforms two real signals at once: a goes in the real part, b in the imaginary part. */
export function fftPair(a: Float64Array, b: Float64Array, ar: Float64Array, ai: Float64Array, br: Float64Array, bi: Float64Array) {
  const n = a.length;
  fftOf(n).forward(a, b);
  for (let k = 0; k <= n / 2; k++) {
    const m = (n - k) & (n - 1);
    ar[k] = 0.5 * (a[k] + a[m]); ai[k] = 0.5 * (b[k] - b[m]);
    br[k] = 0.5 * (b[k] + b[m]); bi[k] = 0.5 * (a[m] - a[k]);
  }
}
