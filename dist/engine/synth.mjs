// Calibrated pressure-signal synthesis + sound-level-meter processing.
// Tonal: per-rotor harmonic series with independent RPM wander (flight-controller corrections).
// Broadband: FFT-shaped random-phase noise from the 1/3-octave prediction, modulated by
// each rotor's blade-passage envelope (the audible "swish"), plus room background noise.
import { fft } from './fft.mjs';
import { BANDS, weightGain } from './atmosphere.mjs';
import { Voice, voiceData } from './voice.mjs';
const TAU = 2 * Math.PI, P0 = 20e-6;

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function gauss(rand) { return Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(TAU * rand()); }

// Spectral density (Pa^2/Hz) at f from band mean squares, log-log interpolation.
const XS = BANDS.map(b => Math.log10(b.fc));
function density(ms) {
  const L = ms.map((v, i) => Math.log10(Math.max(v, 1e-30) / (BANDS[i].hi - BANDS[i].lo)));
  return f => densityAt(L, f);
}
function densityAt(L, f) {
  const d = L, xs = XS, x = Math.log10(f);
  if (x <= xs[0]) return 10 ** d[0] * (f / BANDS[0].fc) ** 2;
  if (x >= xs[xs.length - 1]) return 10 ** d[d.length - 1] * (BANDS[BANDS.length - 1].fc / f) ** 4;
  let i = Math.min(xs.length - 2, Math.max(0, Math.floor((x - xs[0]) * 10)));
  while (i > 0 && xs[i] > x) i--;
  while (xs[i + 1] < x) i++;
  const t = (x - xs[i]) / (xs[i + 1] - xs[i]);
  return 10 ** (d[i] * (1 - t) + d[i + 1] * t);
}

export function backgroundBands(LA) {
  // Ventilation-like spectrum falling ~4.5 dB/octave, scaled to the requested dB(A).
  const shape = BANDS.map(b => 10 ** (-0.45 * Math.log2(b.fc / 31.5)));
  const a = shape.reduce((s, v, i) => s + v * weightGain(BANDS[i].fc, 'A') ** 2, 0);
  const k = (P0 * P0 * 10 ** (LA / 10)) / a;
  return shape.map(v => v * k);
}

// Random-phase noise shaped to 1/3-octave mean squares (Pa^2), returned per weighting.
function shapedNoise(ms, n, fs, rand, weights = ['z', 'a', 'c']) {
  const out = {}, bufs = {};
  for (const w of weights) bufs[w] = [new Float64Array(n), new Float64Array(n)];
  const df = fs / n, dens = density(ms);
  for (let k = 1; k < n / 2; k++) {
    // Pre-compensate the mean high-frequency loss of the voice's fractional (linear) read head.
    const f = k * df, omega = TAU * f / fs, comp = 1 / Math.sqrt(Math.max(0.25, 1 - (1 - Math.cos(omega)) / 3));
    const ph = TAU * rand(), mag = comp * n * Math.sqrt(dens(f) * df / 2), c = Math.cos(ph), s = Math.sin(ph);
    for (const w of weights) {
      const g = w === 'z' ? 1 : weightGain(f, w === 'a' ? 'A' : 'C'), [re, im] = bufs[w];
      re[k] = mag * g * c; im[k] = mag * g * s; re[n - k] = re[k]; im[n - k] = -im[k];
    }
  }
  for (const w of weights) { fft(bufs[w][0], bufs[w][1], 1); out[w] = Float32Array.from(bufs[w][0], v => v / n); }
  return out;
}

/**
 * Offline microphone signal for the virtual sound level meter (A/C/Z exact per component),
 * plus the data the real-time AudioWorklet needs to play the same voice live.
 */
export function synthesize(result, { fs = 48000, n = 1 << 18, seed = 7, background = 35, feel = {} } = {}) {
  const z = new Float32Array(n), a = new Float32Array(n), c = new Float32Array(n);
  const rand = rng(seed);
  const data = voiceData(result, seed + 1);
  const K = data.K, wa = new Float32Array(K + 1), wc = new Float32Array(K + 1);
  for (let k = 1; k <= K; k++) { wa[k] = weightGain(k * data.f0, 'A'); wc[k] = weightGain(k * data.f0, 'C'); }
  const bb = result.broadband.map(v => v || 0);
  const noise = shapedNoise(bb, n, fs, rand);
  const bg = background > 0 ? shapedNoise(backgroundBands(background), n, fs, rand) : null;
  const voice = new Voice(data, { fs, seed, feel, noise, background: bg, weights: { a: wa, c: wc } });
  voice.render(n, { z, a, c });
  // Real-time payload: shorter loops are enough for noise (decorrelated read heads per rotor).
  const L = Math.min(n, 1 << 18);
  return {
    fs, z, a, c, stats: meter(z, a, c, fs),
    live: { data, noise: noise.z.slice(0, L), background: bg ? bg.z.slice(0, L) : null, feel }
  };
}

// Sound-level-meter processing (IEC 61672 time weighting F = 125 ms).
export function meter(z, a, c, fs) {
  const n = a.length, k = 1 - Math.exp(-1 / (0.125 * fs)), hop = Math.round(fs / 10);
  let ea = 0, ez = 0, peakC = 0;
  for (let i = 0; i < n; i++) { ea += a[i] * a[i]; ez += z[i] * z[i]; peakC = Math.max(peakC, Math.abs(c[i])); }
  ea /= n; ez /= n;
  let y = ea; // start settled
  const laf = [];
  for (let i = 0; i < n; i++) { y += k * (a[i] * a[i] - y); if (i % hop === hop - 1) laf.push(10 * Math.log10(y / (P0 * P0))); }
  const sorted = [...laf].sort((p, q) => p - q), pct = p => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    LAeq: 10 * Math.log10(ea / (P0 * P0)), LZeq: 10 * Math.log10(ez / (P0 * P0)),
    LAFmax: sorted.at(-1), LAFmin: sorted[0], LA10: pct(0.9), LA90: pct(0.1),
    LCpeak: 20 * Math.log10(peakC / P0), laf: Float32Array.from(laf), seconds: n / fs
  };
}
