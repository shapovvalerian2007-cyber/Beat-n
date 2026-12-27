/**
 * Lightweight radix-2 Cooley-Tukey FFT for fast offline audio spectral analysis.
 * Precomputes Hann window and twiddle tables for a fixed power-of-two size.
 */
export class FastFFT {
  readonly size: number;
  private readonly half: number;
  private readonly window: Float32Array;
  private readonly rev: Uint32Array;
  private readonly cosTable: Float32Array;
  private readonly sinTable: Float32Array;
  private readonly re: Float32Array;
  private readonly im: Float32Array;

  constructor(size: number) {
    if ((size & (size - 1)) !== 0 || size < 64) {
      throw new Error(`FFT size must be power of two >= 64, got ${size}`);
    }
    this.size = size;
    this.half = size >> 1;
    this.window = new Float32Array(size);
    this.rev = new Uint32Array(size);
    this.cosTable = new Float32Array(this.half);
    this.sinTable = new Float32Array(this.half);
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);

    const bits = Math.round(Math.log2(size));
    for (let i = 0; i < size; i++) {
      this.window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
      let x = i;
      let r = 0;
      for (let b = 0; b < bits; b++) {
        r = (r << 1) | (x & 1);
        x >>= 1;
      }
      this.rev[i] = r;
    }

    for (let i = 0; i < this.half; i++) {
      const angle = (-2 * Math.PI * i) / size;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }
  }

  /**
   * Computes magnitude spectrum (length = size / 2) from a PCM frame starting at offset.
   */
  computeMagnitudes(signal: Float32Array, offset: number, out: Float32Array): void {
    const n = this.size;
    const re = this.re;
    const im = this.im;
    const rev = this.rev;
    const win = this.window;
    const sigLen = signal.length;

    for (let i = 0; i < n; i++) {
      const idx = offset + i;
      const sample = idx < sigLen ? signal[idx] : 0;
      const r = rev[i];
      re[r] = sample * win[i];
      im[r] = 0;
    }

    for (let halfSize = 1; halfSize < n; halfSize <<= 1) {
      const step = halfSize << 1;
      const tableStep = this.half / halfSize;
      for (let i = 0; i < n; i += step) {
        let k = 0;
        for (let j = 0; j < halfSize; j++) {
          const i1 = i + j;
          const i2 = i1 + halfSize;
          const c = this.cosTable[k];
          const s = this.sinTable[k];
          const tre = re[i2] * c - im[i2] * s;
          const tim = re[i2] * s + im[i2] * c;
          re[i2] = re[i1] - tre;
          im[i2] = im[i1] - tim;
          re[i1] += tre;
          im[i1] += tim;
          k += tableStep;
        }
      }
    }

    const half = this.half;
    for (let i = 0; i < half; i++) {
      out[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
    }
  }
}
