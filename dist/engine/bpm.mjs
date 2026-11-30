// Brooks-Pope-Marcolini (NASA RP-1218, 1989) self-noise per blade element:
// TBL-TE (pressure/suction/separation), LBL-VS and tip-vortex formation noise.
// Levels are 1/3-octave band SPL; observer-dependent parts (directivity, distance, Doppler)
// are applied separately so each element spectrum is evaluated once.
const log10 = Math.log10, DEG = 180 / Math.PI;

// Source-frequency grid (1/24 octave, 10 Hz .. 40 kHz).
export const GRID = Float64Array.from({ length: 24 * 12 + 1 }, (_, i) => 10 * 2 ** (i / 24));
const gridIndex = f => Math.log2(f / 10) * 24;

function boundaryLayer(Rc, a, tripped) {
  const L = log10(Rc);
  const d0 = tripped ? 10 ** (1.892 - 0.9045 * L + 0.0596 * L * L) : 10 ** (1.6569 - 0.9045 * L + 0.0596 * L * L);
  const ds0 = tripped ? (Rc <= 3e5 ? 0.0601 * Rc ** -0.114 : 10 ** (3.411 - 1.5397 * L + 0.1059 * L * L))
    : 10 ** (3.0187 - 1.5397 * L + 0.1059 * L * L);
  const dp = d0 * 10 ** (-0.04175 * a + 0.00106 * a * a);
  const dsp = ds0 * 10 ** (-0.0432 * a + 0.00113 * a * a);
  let dss;
  if (tripped) dss = a <= 5 ? ds0 * 10 ** (0.0679 * a) : a <= 12.5 ? ds0 * 0.381 * 10 ** (0.1516 * a) : ds0 * 14.296 * 10 ** (0.0258 * a);
  else dss = a <= 7.5 ? ds0 * 10 ** (0.0679 * a) : a <= 12.5 ? ds0 * 0.0162 * 10 ** (0.3066 * a) : ds0 * 52.42 * 10 ** (0.0258 * a);
  return { dp, dsp, dss };
}
const Amin = a => a < 0.204 ? Math.sqrt(67.552 - 886.788 * a * a) - 8.219 : a <= 0.244 ? -32.665 * a + 3.981 : -142.795 * a ** 3 + 103.656 * a * a - 57.757 * a + 6.006;
const Amax = a => a < 0.13 ? Math.sqrt(67.552 - 886.788 * a * a) - 8.219 : a <= 0.321 ? -15.901 * a + 1.098 : -4.669 * a ** 3 + 3.491 * a * a - 16.699 * a + 1.149;
const Bmin = b => b < 0.13 ? Math.sqrt(16.888 - 886.788 * b * b) - 4.109 : b <= 0.145 ? -83.607 * b + 8.138 : -817.810 * b ** 3 + 355.210 * b * b - 135.024 * b + 10.619;
const Bmax = b => b < 0.10 ? Math.sqrt(16.888 - 886.788 * b * b) - 4.109 : b <= 0.187 ? -31.330 * b + 1.854 : -80.541 * b ** 3 + 44.174 * b * b - 39.381 * b + 2.344;
function A(ratio, Rc) {
  const a = Math.abs(log10(ratio));
  const a0 = Rc < 9.52e4 ? 0.57 : Rc <= 8.57e5 ? -9.57e-13 * (Rc - 8.57e5) ** 2 + 1.13 : 1.13;
  const AR = (-20 - Amin(a0)) / (Amax(a0) - Amin(a0));
  return Amin(a) + AR * (Amax(a) - Amin(a));
}
function B(ratio, Rc) {
  const b = Math.abs(log10(ratio));
  const b0 = Rc < 9.52e4 ? 0.30 : Rc <= 8.57e5 ? -4.48e-13 * (Rc - 8.57e5) ** 2 + 0.56 : 0.56;
  const BR = (-20 - Bmin(b0)) / (Bmax(b0) - Bmin(b0));
  return Bmin(b) + BR * (Bmax(b) - Bmin(b));
}
function G1(e) { const l = log10(e); return e <= 0.5974 ? 39.8 * l - 11.12 : e <= 0.8545 ? 98.409 * l + 2.0 : e <= 1.17 ? -5.076 + Math.sqrt(Math.max(0, 2.484 - 506.25 * l * l)) : e <= 1.674 ? -98.409 * l + 2.0 : -39.8 * l - 11.12; }
function G2(d) { const l = log10(d); return d <= 0.3237 ? 77.852 * l + 15.328 : d <= 0.5689 ? 65.188 * l + 9.125 : d <= 1.7579 ? -114.052 * l * l : d <= 3.0889 ? -65.188 * l + 9.125 : -77.852 * l + 15.328; }

/**
 * Element source spectra on GRID: {h: Float64Array (mean-square ratio for D_h), l: (for D_l), M, Mc}
 * Observer level: p^2/p0^2 = (D_h*h[f] + D_l*l[f]) / re^2.
 */
export function elementSpectrum(e, air, { tripped = false, tip = false, lbl = true } = {}) {
  const U = e.W, M = U / air.c, c = e.chord, L = e.dr, nu = air.nu;
  const Rc = Math.max(U * c / nu, 1e3);
  // BPM alpha* is the geometric angle of attack to the chord line (as in OpenFAST/NAFNoise), not the
  // zero-lift angle: for cambered sections the latter overstates alpha* by 2-6 deg and falsely trips separation.
  const a = Math.min(25, Math.abs(e.alpha * DEG));
  const { dp, dsp, dss } = boundaryLayer(Rc, a, tripped);
  const Dp = dp * c, Dsp = dsp * c, Dss = dss * c;
  const St1 = 0.02 * M ** -0.6;
  const St2 = a < 1.33 ? St1 : a <= 12.5 ? St1 * 10 ** (0.0054 * (a - 1.33) ** 2) : 4.72 * St1;
  const St1b = (St1 + St2) / 2;
  const LR = log10(Rc);
  const K1 = Rc < 2.47e5 ? -4.31 * LR + 156.3 : Rc <= 8e5 ? -9.0 * LR + 181.6 : 128.5;
  const Rdp = U * Dsp / nu;
  const dK1 = Rdp <= 5000 ? a * (1.43 * log10(Rdp) - 5.29) : 0;
  const gam = 27.094 * M + 3.31, gam0 = 23.43 * M + 4.651, bet = 72.65 * M + 10.74, bet0 = -34.19 * M - 13.82;
  const K2 = a < gam0 - gam ? K1 - 1000 : a <= gam0 + gam ? K1 + Math.sqrt(Math.max(0, bet * bet - (bet / gam) ** 2 * (a - gam0) ** 2)) + bet0 : K1 - 12;
  // Smooth (+-1.5 deg) hand-over to the separated-flow model instead of BPM's hard switch, so small
  // geometry or operating-point changes cannot cause step jumps in the prediction.
  const aSw = Math.min(gam0, 12.5), wSep = Math.max(0, Math.min(1, (a - aSw + 1.5) / 3));
  const stalled = wSep >= 1;
  const M5L = M ** 5 * L;
  const h = new Float64Array(GRID.length), l = new Float64Array(GRID.length);
  // LBL-VS constants
  const Stp1 = Rc <= 1.3e5 ? 0.18 : Rc <= 4e5 ? 0.001756 * Rc ** 0.3931 : 0.28;
  const StpPeak = Stp1 * 10 ** (-0.04 * a);
  const Rc0 = a <= 3 ? 10 ** (0.215 * a + 4.978) : 10 ** (0.120 * a + 5.263);
  const lblBase = 10 * log10(Dp * M5L) + G2(Rc / Rc0) + 171.04 - 3.03 * a;
  // Tip vortex (rounded tip): spanwise extent and peak-velocity Mach.
  const lTip = 0.008 * a * c, Mmax = M * (1 + 0.036 * a), Umax = Mmax * air.c;
  for (let i = 0; i < GRID.length; i++) {
    const f = GRID[i];
    const Sts = f * Dss / U, Stp = f * Dsp / U;
    let eh = 0, el = 0;
    if (wSep > 0) el += wSep * 10 ** ((10 * log10(Dss * M5L) + A(Sts / St2, 3 * Rc) + K2) / 10);
    if (wSep < 1) {
      const wa = 1 - wSep;
      eh += wa * 10 ** ((10 * log10(Dsp * M5L) + A(Stp / St1, Rc) + K1 - 3 + dK1) / 10);
      eh += wa * 10 ** ((10 * log10(Dss * M5L) + A(Sts / St1b, Rc) + K1 - 3) / 10);
      eh += wa * 10 ** ((10 * log10(Dss * M5L) + B(Sts / St2, Rc) + K2) / 10);
    }
    if (lbl && !tripped) eh += 10 ** ((lblBase + G1((f * Dp / U) / StpPeak)) / 10);
    if (tip && lTip > 0) {
      const St = f * lTip / Umax;
      eh += 10 ** ((10 * log10(M * M * Mmax ** 3 * lTip * lTip) - 30.5 * (log10(St) + 0.3) ** 2 + 126) / 10);
    }
    h[i] = eh; l[i] = el;
  }
  return { h, l, M, Mc: 0.8 * M, Rc, aoa: a, stalled };
}

// BPM directivities (high- and low-frequency).
export function directivity(theta, phi, M, Mc) {
  const ct = Math.cos(theta), sp2 = Math.sin(phi) ** 2;
  const Dh = 2 * Math.sin(theta / 2) ** 2 * sp2 / ((1 + M * ct) * (1 + (M - Mc) * ct) ** 2);
  const Dl = Math.sin(theta) ** 2 * sp2 / (1 + M * ct) ** 4;
  return { Dh, Dl };
}

// Interpolated source spectrum value at arbitrary frequency.
export function sample(arr, f) {
  const x = gridIndex(f);
  if (x <= 0) return arr[0] * (f / 10) ** 2; // fall off below grid
  if (x >= arr.length - 1) return arr[arr.length - 1];
  const i = Math.floor(x), t = x - i;
  return arr[i] * (1 - t) + arr[i + 1] * t;
}
