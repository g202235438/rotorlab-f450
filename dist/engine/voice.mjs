// Drone voice: sample-accurate synthesis of a quadcopter's pressure signal at the microphone.
// Shared by the offline sound-level-meter signal (worker) and real-time playback (AudioWorklet).
//
// Per rotor:   tonal harmonic series (coherent F1A prediction incl. room) + motor EM tones,
//              broadband noise with blade-passage amplitude modulation.
// Realism:     flight-controller attitude corrections mixed into the 4 motors (X mixer: roll/pitch
//              pairs move opposite, yaw moves CW vs CCW pairs), throttle wander, ESC speed jitter,
//              inflow-turbulence loading modulation, ESC-to-ESC speed spread, motor spool dynamics.
// Amplitude laws: rotor tones ~ rpm^3, broadband ~ rpm^2.5 (BPM U^5 energy), motor tones ~ rpm^2.
const TAU = 2 * Math.PI;

export const FEEL = { warble: 1.0, yaw: 0.35, throttle: 0.4, jitter: 0.08, turbulence: 4, spread: 0.4 }; // percent

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

// Build the per-rotor coefficient tables from a scene prediction.
export function voiceData(scene, seed = 3) {
  const rand = rng(seed), nR = scene.perRotor.length, K = scene.tones.length;
  const rotors = scene.perRotor.map((r, i) => {
    const cr = new Float32Array(K + 1), ci = new Float32Array(K + 1), mr = new Float32Array(K + 1), mi = new Float32Array(K + 1);
    for (let k = 1; k <= K; k++) {
      const t = scene.tones[k - 1], re = r.re[k] || 0, im = r.im[k] || 0, coh = 2 * Math.hypot(re, im);
      const amp = Math.sqrt(coh * coh + 2 * (t.tail ** 2) / nR), ph = Math.atan2(im, re);
      cr[k] = amp * Math.cos(ph); ci[k] = amp * Math.sin(ph);
      const motorMs = (r.motor?.[k] || 0) + (t.motorTail || 0) ** 2 / nR;
      if (motorMs > 0) { const a = Math.sqrt(2 * motorMs), p = TAU * rand(); mr[k] = a * Math.cos(p); mi[k] = a * Math.sin(p); }
    }
    let peak = 0; for (let k = 1; k <= K; k++) peak = Math.max(peak, Math.hypot(cr[k], ci[k]), Math.hypot(mr[k], mi[k]));
    let kmax = 0; for (let k = 1; k <= K; k++) if (Math.hypot(cr[k], ci[k]) > peak * 3e-5 || Math.hypot(mr[k], mi[k]) > peak * 3e-5) kmax = k;
    const hub = r.hub || [0, 0, 0], spin = (r.mirror ? -1 : 1) * (scene.direction || 1);
    return { cr, ci, mr, mi, kmax, env: Float32Array.from(scene.modulation?.[i] || [1]), spin, mirror: !!r.mirror, hub };
  });
  // Mixer signs from the X layout (relative to the airframe centre).
  const cx = rotors.reduce((s, r) => s + r.hub[0], 0) / nR, cz = rotors.reduce((s, r) => s + r.hub[2], 0) / nR;
  for (const r of rotors) { r.sx = Math.sign(r.hub[0] - cx) || 0; r.sz = Math.sign(r.hub[2] - cz) || 0; }
  return { f0: scene.f0, K, rotors, directShare: scene.directShare || 0 };
}

export class Voice {
  /**
   * data: voiceData(); noise: {z, a?, c?} shaped broadband buffers (Pa, all rotors, reference RPM);
   * background: {z, a?, c?} or null; weights: {a, c} per-harmonic gains or null (real-time: z only).
   */
  constructor(data, { fs = 48000, seed = 7, feel = {}, noise, background = null, weights = null } = {}) {
    this.d = data; this.fs = fs; this.noise = noise; this.bg = background; this.w = weights;
    const f = { ...FEEL, ...feel }; this.feel = f;
    this.rand = rng(seed);
    const nR = data.rotors.length;
    this.ref = data.f0 * 60;
    this.rpm = new Float64Array(nR).fill(this.ref);      // current (spooling) rpm per motor
    this.theta = Float64Array.from({ length: nR }, () => TAU * this.rand());
    this.read = Float64Array.from({ length: nR }, (_, i) => (noise?.z?.length || 1) * (i + this.rand()) / Math.max(1, nR));
    this.bgRead = 0;
    this.spread = Float64Array.from({ length: nR }, () => (this.rand() - .5) * 2 * f.spread / 100);
    // Ornstein-Uhlenbeck processes [tau s, sigma]: exact discretisation keeps the stated stationary std.
    this.proc = { roll: [0.08, f.warble], pitch: [0.08, f.warble], yaw: [0.3, f.yaw], thr: [0.5, f.throttle] };
    this.state = { roll: 0, pitch: 0, yaw: 0, thr: 0 };
    this.fast = new Float64Array(nR); this.turb = new Float64Array(nR);
    this.block = 16;
  }
  gauss() { const r = this.rand; return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(TAU * r()); }
  ou(x, tau, sigma, dt) { const e = Math.exp(-dt / tau); return x * e + sigma * Math.sqrt(1 - e * e) * this.gauss(); }

  /**
   * Render n samples, adding into out.z (and out.a / out.c when weights are given).
   * ctrl (optional): rpm[] absolute targets, gain (scalar or []), dop (scalar or []), bg (background gain).
   */
  render(n, out, ctrl = null, offset = 0) {
    const d = this.d, fs = this.fs, nR = d.rotors.length, f = this.feel, B = this.block, dtB = B / fs;
    const nz = this.noise?.z, na = this.noise?.a, nc = this.noise?.c, L = nz?.length || 0;
    const bz = this.bg?.z, ba = this.bg?.a, bc = this.bg?.c, BL = bz?.length || 0;
    const wA = this.w?.a, wC = this.w?.c, oa = out.a, oc = out.c, oz = out.z;
    const upA = 1 - Math.exp(-1 / (0.06 * fs)), downA = 1 - Math.exp(-1 / (0.18 * fs));
    const share = Math.sqrt(1 / nR), ds = d.directShare;
    const gainOf = r => ctrl?.gain == null ? 1 : Array.isArray(ctrl.gain) ? ctrl.gain[r] : ctrl.gain;
    const dopOf = r => ctrl?.dop == null ? 1 : Array.isArray(ctrl.dop) ? ctrl.dop[r] : ctrl.dop;
    const bgGain = ctrl?.bg ?? 1;
    const m = new Float64Array(nR), q = new Float64Array(nR);
    for (let i0 = 0; i0 < n; i0 += B) {
      // Slow processes, once per block.
      const s = this.state;
      for (const key in this.proc) { const [tau, sig] = this.proc[key]; s[key] = this.ou(s[key], tau, sig / 100, dtB); }
      for (let r = 0; r < nR; r++) {
        this.fast[r] = this.ou(this.fast[r], 0.01, f.jitter / 100, dtB);
        this.turb[r] = this.ou(this.turb[r], 0.006, f.turbulence / 100, dtB);
        const R = d.rotors[r];
        m[r] = s.thr - R.sx * s.roll + R.sz * s.pitch - R.spin * s.yaw + this.fast[r];
      }
      const end = Math.min(n, i0 + B);
      for (let r = 0; r < nR; r++) {
        const R = d.rotors[r], target = ctrl?.rpm ? Math.max(0, ctrl.rpm[r]) : this.ref, g = gainOf(r), dop = dopOf(r);
        const env = R.env, naz = env.length, cr = R.cr, ci = R.ci, mr = R.mr, mi = R.mi, kmax = R.kmax;
        let rpm = this.rpm[r], th = this.theta[r], rd = this.read[r];
        for (let i = i0; i < end; i++) {
          rpm += (target - rpm) * (target > rpm ? upA : downA);
          const ratio = rpm / this.ref * (1 + this.spread[r] + m[r]);
          if (ratio < 0.02) { continue; }
          const fr = this.ref / 60 * ratio * dop;
          th += TAU * fr / fs; if (th > 1e4) th -= TAU * Math.floor(th / TAU);
          const at = ratio * ratio * ratio * (1 + this.turb[r]) * g, am = ratio * ratio * g, ab = Math.pow(ratio, 2.5) * g;
          // Harmonic series via complex recursion of e^{i theta}.
          const zr = Math.cos(th), zi = Math.sin(th);
          let pr = 1, pi = 0, sT = 0, sM = 0, sTa = 0, sMa = 0, sTc = 0, sMc = 0;
          for (let k = 1; k <= kmax; k++) {
            const nr = pr * zr - pi * zi; pi = pr * zi + pi * zr; pr = nr;
            const vt = cr[k] * pr - ci[k] * pi, vm = mr[k] * pr - mi[k] * pi;
            sT += vt; sM += vm;
            if (wA) { sTa += vt * wA[k]; sMa += vm * wA[k]; sTc += vt * wC[k]; sMc += vm * wC[k]; }
          }
          // Broadband: own decorrelated read head, pitch follows rpm, blade-passage AM.
          let bz_ = 0, ba_ = 0, bc_ = 0;
          if (L) {
            rd += ratio * dop; if (rd >= L) rd -= L * Math.floor(rd / L);
            const j = rd | 0, t = rd - j, j2 = j + 1 < L ? j + 1 : 0;
            const x = (th / TAU) * naz, e0 = Math.floor(x), et = x - e0, ev = env[((e0 % naz) + naz) % naz] * (1 - et) + env[(e0 + 1) % naz] * et;
            const gb = ab * share * Math.sqrt(Math.max(0, 1 - ds + ds * ev));
            bz_ = (nz[j] * (1 - t) + nz[j2] * t) * gb;
            if (na) { ba_ = (na[j] * (1 - t) + na[j2] * t) * gb; bc_ = (nc[j] * (1 - t) + nc[j2] * t) * gb; }
          }
          const o = i + offset;
          oz[o] += at * sT + am * sM + bz_;
          if (wA) { oa[o] += at * sTa + am * sMa + ba_; oc[o] += at * sTc + am * sMc + bc_; }
        }
        this.rpm[r] = rpm; this.theta[r] = th; this.read[r] = rd;
      }
      if (BL && bgGain > 0) for (let i = i0; i < end; i++) {
        const j = this.bgRead++ % BL, o = i + offset;
        oz[o] += bz[j] * bgGain; if (wA) { oa[o] += ba[j] * bgGain; oc[o] += bc[j] * bgGain; }
      }
    }
  }
}
