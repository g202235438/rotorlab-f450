// Measured-recording analysis and model calibration.
// A calibration profile is a SOURCE correction: lift scale (aerodynamics) plus per-BPF-harmonic
// tone offsets and per-1/3-octave broadband offsets, fitted at the recording condition and
// then applied wherever the same propeller/frame is simulated.
import { fft } from './fft.mjs';
import { BANDS, weightGain } from './atmosphere.mjs';
import { levels } from './scene.mjs';
const P0 = 20e-6, HARMONICS = 12;

// ---------- WAV ----------
export function parseWav(buffer) {
  const v = new DataView(buffer), tag = i => String.fromCharCode(v.getUint8(i), v.getUint8(i + 1), v.getUint8(i + 2), v.getUint8(i + 3));
  if (v.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw Error('WAV(RIFF/WAVE) 파일이 아닙니다.');
  let fmt = null, data = null;
  for (let i = 12; i + 8 <= v.byteLength;) {
    const id = tag(i), size = v.getUint32(i + 4, true);
    if (id === 'fmt ') fmt = { format: v.getUint16(i + 8, true), channels: v.getUint16(i + 10, true), fs: v.getUint32(i + 12, true), bits: v.getUint16(i + 22, true), sub: size >= 26 ? v.getUint16(i + 32, true) : 0 };
    if (id === 'data') data = { at: i + 8, size: Math.min(size, v.byteLength - i - 8) };
    i += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw Error('WAV 형식 정보(fmt/data)를 찾지 못했습니다.');
  const format = fmt.format === 0xFFFE ? fmt.sub : fmt.format, bytes = fmt.bits / 8, frame = bytes * fmt.channels;
  const n = Math.floor(data.size / frame), x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = data.at + i * frame;
    if (format === 3) x[i] = bytes === 8 ? v.getFloat64(p, true) : v.getFloat32(p, true);
    else if (format === 1) {
      if (bytes === 2) x[i] = v.getInt16(p, true) / 32768;
      else if (bytes === 3) { const b = v.getUint8(p) | v.getUint8(p + 1) << 8 | v.getInt8(p + 2) << 16; x[i] = b / 8388608; }
      else if (bytes === 4) x[i] = v.getInt32(p, true) / 2147483648;
      else if (bytes === 1) x[i] = (v.getUint8(p) - 128) / 128;
      else throw Error(fmt.bits + '비트 PCM은 지원하지 않습니다.');
    } else throw Error('압축 WAV는 지원하지 않습니다. PCM 또는 float WAV로 저장하세요.');
  }
  return { fs: fmt.fs, x, channels: fmt.channels, bits: fmt.bits, seconds: n / fmt.fs };
}
export function encodeWav(x, fs) { // 32-bit float mono, full scale 1.0
  const b = new ArrayBuffer(44 + x.length * 4), v = new DataView(b), tag = (i, s) => [...s].forEach((c, j) => v.setUint8(i + j, c.charCodeAt(0)));
  tag(0, 'RIFF'); v.setUint32(4, b.byteLength - 8, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 3, true); v.setUint16(22, 1, true); v.setUint32(24, fs, true); v.setUint32(28, fs * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 32, true);
  tag(36, 'data'); v.setUint32(40, x.length * 4, true);
  for (let i = 0; i < x.length; i++) v.setFloat32(44 + i * 4, x[i], true);
  return b;
}

// ---------- Spectrum ----------
// Welch PSD (Hann, 50% overlap), one-sided, units FS^2/Hz.
export function welch(x, fs, start = 0, duration = Infinity) {
  const lo = Math.max(0, Math.round(start * fs)), hi = Math.min(x.length, lo + Math.round(Math.min(duration, x.length / fs) * fs));
  let nfft = 1; while (nfft < fs / 3) nfft <<= 1; // df <= ~3 Hz
  while (nfft > 1024 && hi - lo < nfft * 2) nfft >>= 1;
  if (hi - lo < nfft) throw Error('분석 구간이 너무 짧습니다. 최소 1초 이상을 사용하세요.');
  const w = Float64Array.from({ length: nfft }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / nfft));
  const norm = w.reduce((s, a) => s + a * a, 0) * fs, psd = new Float64Array(nfft / 2 + 1), re = new Float64Array(nfft), im = new Float64Array(nfft);
  let frames = 0, ms = 0, clipped = 0;
  for (let i = lo; i < hi; i++) { ms += x[i] * x[i]; if (Math.abs(x[i]) >= .999) clipped++; }
  for (let k = lo; k + nfft <= hi; k += nfft / 2) {
    let mean = 0; for (let j = 0; j < nfft; j++) mean += x[k + j]; mean /= nfft;
    for (let j = 0; j < nfft; j++) { re[j] = (x[k + j] - mean) * w[j]; im[j] = 0; }
    fft(re, im, -1);
    for (let j = 0; j <= nfft / 2; j++) psd[j] += (re[j] ** 2 + im[j] ** 2) * (j === 0 || j === nfft / 2 ? 1 : 2) / norm;
    frames++;
  }
  for (let j = 0; j < psd.length; j++) psd[j] /= frames;
  return { psd, df: fs / nfft, fs, nfft, frames, ms: ms / (hi - lo), seconds: (hi - lo) / fs, clipped: clipped / (hi - lo) };
}
export function bandsOf(psd, df) {
  return BANDS.map(b => {
    let s = 0;
    const i0 = Math.max(1, Math.floor(b.lo / df)), i1 = Math.min(psd.length - 1, Math.ceil(b.hi / df));
    for (let i = i0; i <= i1; i++) {
      const f0 = Math.max(b.lo, (i - .5) * df), f1 = Math.min(b.hi, (i + .5) * df);
      if (f1 > f0) s += psd[i] * (f1 - f0);
    }
    return s;
  });
}
const levelA = (bands) => bands.reduce((s, v, i) => s + v * weightGain(BANDS[i].fc, 'A') ** 2, 0);

// Offset (dB) mapping FS^2 to (20 uPa)^2 from a calibrator recording (1 kHz tone at refDb).
export function calibratorOffset(x, fs, refDb = 94) {
  const { psd, df } = welch(x, fs);
  let s = 0;
  for (let i = Math.floor(900 / df); i <= Math.ceil(1100 / df); i++) s += psd[i] * df;
  if (!(s > 0)) throw Error('교정기 녹음에서 1 kHz 신호를 찾지 못했습니다.');
  const peak = psd.indexOf(Math.max(...psd.slice(1)));
  if (Math.abs(peak * df - 1000) > 60) throw Error(`교정기 녹음의 최대 성분이 ${Math.round(peak * df)} Hz입니다. 1 kHz 교정음이 맞는지 확인하세요.`);
  return refDb - 10 * Math.log10(s);
}

// ---------- Tones ----------
function median(a) { const s = [...a].sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; }
function toneAt(psd, df, f, spread = 0.015) {
  const c = f / df, half = Math.max(3, Math.ceil(c * spread));
  if (c + half + 40 >= psd.length || c - half - 40 < 1) return null;
  let pk = Math.round(c);
  for (let i = Math.round(c - half); i <= Math.round(c + half); i++) if (psd[i] > psd[pk]) pk = i;
  const side = [];
  for (let i = pk - 40; i <= pk + 40; i++) if (Math.abs(i - pk) > half + 3) side.push(psd[i]);
  const floor = median(side);
  let s = 0, nb = 0;
  for (let i = Math.round(c - half) - 2; i <= Math.round(c + half) + 2; i++) { s += psd[i]; nb++; }
  const power = Math.max(0, (s - floor * nb) * df);
  return { hz: pk * df, power, floor, prominence: 10 * Math.log10((psd[pk] + 1e-30) / (floor + 1e-30)) };
}
// Shaft rate from the BPF harmonic comb near a predicted guess.
export function detectRotation(psd, df, guessHz, passes, range = [0.7, 1.4]) {
  let best = { f0: null, score: -Infinity };
  const scores = [];
  for (let f0 = guessHz * range[0]; f0 <= guessHz * range[1]; f0 += df / (passes * 4)) {
    let score = 0;
    for (let h = 1; h <= 6; h++) {
      const c = Math.round(h * passes * f0 / df);
      if (c + 30 >= psd.length) break;
      const pk = Math.max(psd[c - 1], psd[c], psd[c + 1]);
      const fl = median([psd[c - 20], psd[c - 15], psd[c - 10], psd[c + 10], psd[c + 15], psd[c + 20]]);
      score += Math.log10((pk + 1e-30) / (fl + 1e-30));
    }
    scores.push(score);
    if (score > best.score) best = { f0, score };
  }
  const med = median(scores), sd = Math.sqrt(scores.reduce((s, v) => s + (v - med) ** 2, 0) / scores.length) || 1;
  // Refine: parabolic peak interpolation on several BPF harmonics (higher orders resolve finer),
  // weighted by peak prominence.
  let sw = 0, sf = 0;
  for (let h = 1; h <= 8; h++) {
    const c = h * passes * best.f0 / df, half = Math.max(2, Math.ceil(c * 0.006));
    if (c + half + 25 >= psd.length) break;
    let pk = Math.round(c);
    for (let i = Math.round(c - half); i <= Math.round(c + half); i++) if (psd[i] > psd[pk]) pk = i;
    const a = Math.log(psd[pk - 1] + 1e-30), b = Math.log(psd[pk] + 1e-30), g = Math.log(psd[pk + 1] + 1e-30);
    const off = Math.max(-0.5, Math.min(0.5, 0.5 * (a - g) / (a - 2 * b + g || 1)));
    const fl = median([psd[pk - 25], psd[pk - 18], psd[pk - 12], psd[pk + 12], psd[pk + 18], psd[pk + 25]]);
    const prom = Math.log10((psd[pk] + 1e-30) / (fl + 1e-30));
    if (prom < 0.6) continue;
    const wgt = prom * h; // relative bin error shrinks as 1/h
    sw += wgt; sf += wgt * (pk + off) * df / (h * passes);
  }
  const f0 = sw > 0 ? sf / sw : best.f0;
  return { f0, rpm: f0 * 60, confidence: (best.score - med) / sd };
}

// ---------- Recording analysis ----------
export function analyzeRecording({ x, fs, start = 0, duration = Infinity, offsetDb = 0, background = null, shaftHz = null, passes = 2, motorOrders = [] }) {
  // Level convention: L = 10 log10(FS^2) + offsetDb  ->  Pa^2 = FS^2 * 10^(offset/10) * P0^2
  const g = 10 ** (offsetDb / 10) * P0 * P0;
  const w = welch(x, fs, start, duration);
  const psd = w.psd.map(v => v * g);
  let bands = bandsOf(psd, w.df);
  let bgBands = null;
  const reliable = bands.map(() => true);
  if (background) {
    const b = welch(background.x, background.fs, background.start || 0, background.duration || Infinity);
    if (Math.abs(b.df - w.df) > 1e-9) throw Error('배경 녹음의 샘플레이트가 본 녹음과 다릅니다.');
    bgBands = bandsOf(b.psd.map(v => v * g), b.df);
    bands = bands.map((v, i) => {
      const ratio = v / Math.max(bgBands[i], 1e-30);
      if (ratio < 2) { reliable[i] = false; return v; }          // < 3 dB above background
      if (ratio < 4) reliable[i] = 'weak';                         // 3-6 dB: corrected but flagged
      return v - bgBands[i];
    });
  }
  const tones = [];
  if (shaftHz > 0) for (let h = 1; h <= HARMONICS; h++) {
    const t = toneAt(psd, w.df, h * passes * shaftHz, 0.035); // real tones are smeared ~2% by flight-control RPM corrections
    tones.push(t && t.prominence >= 6 ? { h, hz: t.hz, ms: t.power, prominence: t.prominence } : { h, hz: h * passes * shaftHz, ms: null, prominence: t?.prominence ?? 0 });
  }
  // Broadband = running-median spectrum (removes narrow tones), background-corrected like the bands.
  let broadband = bandsOf(medianFilter(psd, Math.max(7, Math.round(45 / w.df)) | 1), w.df);
  if (bgBands) broadband = broadband.map((v, i) => reliable[i] ? Math.max(v * 0.05, v - bgBands[i]) : v);
  BANDS.forEach((b, i) => { if (b.fc < 50) reliable[i] = false; }); // room modes / handling noise
  const dB = v => 10 * Math.log10(v / (P0 * P0));
  return {
    df: w.df, fs, seconds: w.seconds, clipped: w.clipped, offsetDb,
    LAeq: dB(levelA(bands)), LZeq: dB(bands.reduce((a, b) => a + b, 0)),
    bands, broadband, bgBands, reliable, tones, psd: downsample(psd, w.df),
    // Motor electromagnetic tones: shaft orders that are not BPF multiples (no rotor tone overlap).
    motorTones: shaftHz > 0 ? motorOrders.filter(k => k % passes).map(k => { const t = toneAt(psd, w.df, k * shaftHz, 0.02); return { k, ms: t && t.prominence >= 6 ? t.power : null }; }) : []
  };
}
function medianFilter(a, width) {
  const h = width >> 1, out = new Float64Array(a.length), win = [];
  for (let i = 0; i < a.length; i++) {
    win.length = 0;
    for (let j = Math.max(0, i - h); j <= Math.min(a.length - 1, i + h); j++) win.push(a[j]);
    win.sort((p, q) => p - q); out[i] = win[win.length >> 1];
  }
  return out;
}
function downsample(psd, df, n = 360) {
  const out = [], lo = Math.log10(20), hi = Math.log10(Math.min(20000, (psd.length - 1) * df));
  for (let k = 0; k < n; k++) {
    const a = Math.max(1, Math.floor(10 ** (lo + (hi - lo) * k / n) / df)), b = Math.max(a + 1, Math.floor(10 ** (lo + (hi - lo) * (k + 1) / n) / df));
    let m = 0; for (let i = a; i < b && i < psd.length; i++) m = Math.max(m, psd[i]);
    out.push([a * df, 10 * Math.log10(m / (P0 * P0) + 1e-30)]);
  }
  return out;
}

export function passesOf(g) {
  const mid = g.stations[Math.floor(g.stations.length * .55)]?.elements.length || 2;
  return Math.max(1, g.tip === 'closed' ? Math.round(mid / 2) : mid);
}

// ---------- Fit + apply ----------
const clampDb = v => Math.max(-20, Math.min(20, v));
export function fitProfile(meas, scene, passes, meta = {}) {
  const tonal = [];
  for (let h = 1; h <= HARMONICS; h++) {
    const m = meas.tones.find(t => t.h === h), p = scene.tones[h * passes - 1];
    tonal.push(m?.ms && p?.rms > 0 ? clampDb(10 * Math.log10(m.ms / p.rms ** 2)) : null);
  }
  // Only bands where broadband predictably dominates are calibrated; in tone-dominated bands the
  // flight-control/turbulence "haystacks" around each harmonic are indistinguishable from broadband.
  // Strong low harmonics also spill skirts into neighbouring bands, so neighbours count too.
  const spec = scene.metrics?.spectrum || [];
  const tonalMs = spec.map(b => Number.isFinite(b.Z) ? 10 ** (b.Z / 10) * 4e-10 * b.tonalShare : 0);
  // Bands far below the broadband peak carry no weight and are dominated by room/handling noise.
  const bbMax = Math.max(...scene.broadband);
  const clean = i => { const leak = (tonalMs[i] || 0) + 0.08 * ((tonalMs[i - 1] || 0) + (tonalMs[i + 1] || 0)); return scene.broadband[i] > 3 * leak && scene.broadband[i] > 1e-3 * bbMax; };
  const raw = BANDS.map((_, i) => meas.reliable[i] && clean(i) && meas.broadband[i] > 0 && scene.broadband[i] > 0 ? clampDb(10 * Math.log10(meas.broadband[i] / scene.broadband[i])) : null);
  // Light smoothing across neighbouring bands (measurement variance per 1/3 octave is ~1-2 dB).
  const broadband = raw.map((v, i) => {
    if (v == null) return null;
    let s = 0, w = 0;
    for (const [j, k] of [[i - 1, .25], [i, .5], [i + 1, .25]]) if (raw[j] != null) { s += raw[j] * k; w += k; }
    return s / w;
  });
  // Single motor-noise gain from the clean (non-BPF) motor orders.
  const mo = (meas.motorTones || []).map(t => { const p = scene.tones[t.k - 1]; return t.ms && p?.motor > 0 ? 10 * Math.log10(t.ms / p.motor ** 2) : null; }).filter(v => v != null);
  const motor = mo.length ? clampDb(mo.reduce((a, b) => a + b, 0) / mo.length) : 0;
  return { version: 1, created: new Date().toISOString(), passes, tonal, broadband, motor, motorOrdersUsed: mo.length, ...meta };
}
function fill(list) { // interpolate interior gaps, fade to 0 over 3 steps beyond the ends
  const idx = list.map((v, i) => v == null ? null : i).filter(i => i != null);
  if (!idx.length) return list.map(() => 0);
  return list.map((v, i) => {
    if (v != null) return v;
    const a = idx.filter(j => j < i).at(-1), b = idx.find(j => j > i);
    if (a != null && b != null) return list[a] + (list[b] - list[a]) * (i - a) / (b - a);
    const e = a ?? b, d = Math.abs(i - e);
    return list[e] * Math.max(0, 1 - d / 3);
  });
}
export function applyProfile(scene, profile, passes) {
  if (!scene || !profile) return scene;
  const tonal = fill(profile.tonal), bb = fill(profile.broadband);
  const toneGain = k => { const h = k / passes; if (!Number.isInteger(h)) return 1; return 10 ** ((h <= tonal.length ? tonal[h - 1] : tonal.at(-1) * Math.max(0, 1 - (h - tonal.length) / 3)) / 20); };
  const s = { ...scene };
  const mg = 10 ** ((profile.motor || 0) / 20);
  s.tones = scene.tones.map(t => {
    const g = toneGain(t.k), m = t.motor || 0, rotorMs = Math.max(0, t.rms ** 2 - m * m);
    return { ...t, rms: Math.sqrt(rotorMs * g * g + m * m * mg * mg), direct: t.direct * g, tail: t.tail * g, motor: m * mg, motorTail: (t.motorTail || 0) * mg };
  });
  s.perRotor = scene.perRotor?.map(r => ({ ...r, re: r.re.map((v, k) => v * toneGain(k)), im: r.im.map((v, k) => v * toneGain(k)), motor: r.motor?.map(v => v * mg * mg) }));
  const bg = i => 10 ** (bb[i] / 10);
  s.broadband = scene.broadband.map((v, i) => v * bg(i));
  s.broadbandDirect = scene.broadbandDirect.map((v, i) => v * bg(i));
  s.tailBB = scene.tailBB.map((v, i) => v * bg(i));
  if (scene.power) s.power = { ...scene.power, tonal: scene.power.tonal.map((v, k) => v * toneGain(k) ** 2), broadband: scene.power.broadband.map((v, i) => v * bg(i)) };
  s.metrics = levels(s.tones, s.broadband, s.power, s.power?.rotors || 1);
  s.calibrated = true;
  return s;
}
