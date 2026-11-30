// Room-level prediction: 4 rotors x image sources x (tonal F1A + broadband BPM)
// + air absorption + statistical late reverberant tail, then sound-level-meter metrics.
import { rotorHarmonics, f1aElements, armFor } from './tonal.mjs';
import { elementSpectrum, directivity, sample } from './bpm.mjs';
import { absorptionDbPerM, weightGain, BANDS, bandIndex } from './atmosphere.mjs';
import { absorption, faces, roomPaths } from '../room.mjs';
const P0 = 20e-6, TAU = 2 * Math.PI;
export const ARM = 0.450 / (2 * Math.SQRT2); // F450 diagonal 450 mm -> 159 mm per axis
export const ROTORS = [[1, -1, 0], [-1, 1, 0], [-1, -1, 1], [1, 1, 1]]; // [x, z, mirrored]: diagonal pairs share handedness

// Brushless outrunner (2212-class, 12N14P) electromagnetic noise: tones at multiples of the electrical
// frequency (pole pairs x shaft rate). Share of sound power per shaft order, from typical motor spectra
// (fundamental, 2x electrical, torque ripple at 6x electrical, cogging at LCM(slots, poles)).
export function motorOrders(pairs = 7, slots = 12) {
  const poles = 2 * pairs, lcm = (a, b) => { let x = a, y = b; while (y) [x, y] = [y, x % y]; return a * b / x; };
  return [[pairs, .10], [2 * pairs, .20], [4 * pairs, .10], [6 * pairs, .32], [lcm(slots, poles), .18], [12 * pairs, .10]];
}
// Per-rotor blade load factors: deterministic, mean 1, spread `imb` (fraction).
export function bladeFactors(blades, imb, seed) {
  if (!(imb > 0) || blades < 2) return null;
  let s = (seed * 2654435761) >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 - .5; };
  const f = Array.from({ length: blades }, () => 1 + imb * 2 * rnd());
  const m = f.reduce((a, b) => a + b, 0) / blades;
  return f.map(v => v / m);
}

// Airframe heading (yaw, rad, CCW seen from above = Three.js rotation.y) rotates the X layout.
export function rotorHubs(env, quad) {
  if (!quad) return [{ hub: [env.sx, env.sy, env.sz], mirror: false }];
  const c = Math.cos(env.yaw || 0), s = Math.sin(env.yaw || 0);
  return ROTORS.map(([x, z, m]) => ({ hub: [env.sx + (x * c + z * s) * ARM, env.sy, env.sz + (-x * s + z * c) * ARM], mirror: !!m }));
}

// ---------- Outdoor ground ----------
// Effective flow resistivity (Pa s/m^2): grass ~200k, compacted soil ~2M, asphalt/concrete ~20M (Embleton).
export const GROUNDS = { grass: 2e5, soil: 2e6, hard: 2e7 };
// Plane-wave reflection coefficient of a locally reacting ground (Miki 1990 impedance, e^{+jwt}).
export function groundReflection(f, cosTheta, sigma) {
  const x = Math.pow(Math.max(f, 1) / sigma, -0.632);
  const zr = 1 + 0.0699 * x, zi = -0.107 * x;            // normalised impedance Z = zr + j zi
  const ar = zr * cosTheta, ai = zi * cosTheta;           // Z cos(theta)
  const nr = ar - 1, dr = ar + 1, den = dr * dr + ai * ai;  // (Zc - 1)/(Zc + 1)
  return [(nr * dr + ai * ai) / den, (ai * dr - nr * ai) / den];
}
function outdoorPaths(env, hub) {
  if (!(env.my > 0)) throw Error('마이크 높이는 0보다 커야 합니다.');
  if (!(hub[1] > 0)) throw Error('기체가 지면 위에 있어야 합니다.');
  const direct = [env.mx - hub[0], env.my - hub[1], env.mz - hub[2]];
  const ground = [env.mx - hub[0], -env.my - hub[1], env.mz - hub[2]];
  if (env.noGround) return [{ delta: direct, n: 0, hits: [0, 0, 0, 0, 0, 0] }]; // free field (design studies)
  return [{ delta: direct, n: 0, hits: [0, 0, 0, 0, 0, 0] },
          { delta: ground, n: 1, hits: [0, 0, 0, 0, 0, 0], ground: true, cos: (hub[1] + env.my) / Math.hypot(...ground) }];
}

// Broadband element spectra for a BEM solution (cached on the solution object).
export function broadbandSources(sol, air, { tripped = true, tip = 'free' } = {}) {
  if (sol._bb && sol._bbKey === String(tripped)) return sol._bb;
  const last = sol.stations.length - 1, list = [];
  sol.stations.forEach((st, j) => {
    for (const e of st.elements) {
      if (!(e.W > 0)) continue;
      list.push({ e, spec: elementSpectrum(e, air, { tripped, tip: tip === 'free' && j === last }) });
    }
  });
  sol._bb = list; sol._bbKey = String(tripped);
  return list;
}

// Broadband 1/3-octave mean square (Pa^2) at an observer, azimuth-averaged with Doppler.
export function broadbandAt(sources, rotor, obs, air, naz = 16) {
  const out = new Float64Array(BANDS.length), env = new Float64Array(naz);
  const { omega, hub } = rotor, dir = rotor.mirror ? -rotor.direction : rotor.direction, s = -dir;
  for (let j = 0; j < naz; j++) {
    const psi = TAU * j / naz;
    for (const { e, spec } of sources) {
      const th = (rotor.mirror ? -e.theta : e.theta) + s * psi, ct = Math.cos(th), st = Math.sin(th);
      const px = hub[0] + e.r * ct, py = hub[1] + e.y, pz = hub[2] + e.r * st;
      const ox = obs[0] - px, oy = obs[1] - py, oz = obs[2] - pz, re = Math.hypot(ox, oy, oz);
      // Local frame: x downstream of TE (= -motion), y up (suction side), z radial.
      const ux = -s * st, uz = s * ct; // motion unit
      const xe = -(ox * ux + oz * uz), ye = oy, ze = ox * ct + oz * st;
      const theta = Math.acos(Math.max(-1, Math.min(1, xe / re))), phi = Math.atan2(Math.abs(ye), Math.abs(ze));
      const { Dh, Dl } = directivity(theta, phi, spec.M, spec.Mc);
      const Mr = (omega * e.r / air.c) * (ox * ux + oz * uz) / re, w = (1 - Mr) / naz;
      let tot = 0;
      for (let b = 0; b < BANDS.length; b++) {
        const fs = BANDS[b].fc * (1 - Mr);
        const v = (Dh * sample(spec.h, fs) + (Dl ? Dl * sample(spec.l, fs) : 0)) / (re * re) * P0 * P0 * w;
        out[b] += v; tot += v * weightGain(BANDS[b].fc, 'A') ** 2;
      }
      env[j] += tot;
    }
  }
  return { ms: out, envelope: env };
}

function faceAreas(env) {
  const { width: W, length: L, height: H } = env;
  return { left: H * L, right: H * L, floor: W * L, ceiling: W * L, front: W * H, back: W * H };
}
export function roomAbsorption(env, air, f) {
  const areas = faceAreas(env);
  let S = 0, A = 0;
  for (const [key] of faces) { S += areas[key]; A += areas[key] * absorption(env[key], f); }
  const V = env.width * env.length * env.height, m = absorptionDbPerM(f, air) / 4.343;
  return { S, V, alpha: Math.min(0.99, A / S + 4 * m * V / S) };
}

// Free-field sound power of one rotor (tonal per shaft harmonic, broadband per band).
const fib = n => Array.from({ length: n }, (_, i) => { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5)); return [r * Math.cos(a), y, r * Math.sin(a)]; });
export function soundPower(sol, elements, sources, rotor, air, K, N = 256) {
  const key = (rotor.arm ? 'arm' : 'free') + K;
  if (sol._power && sol._powerKey === key) return sol._power;
  const dirs = fib(26), R0 = 4, tonal = new Float64Array(K + 1), bb = new Float64Array(BANDS.length);
  for (const d of dirs) {
    const obs = d.map((v, i) => rotor.hub[i] + v * R0);
    const h = rotorHarmonics(elements, rotor, obs, air, N, K);
    for (let k = 1; k <= Math.min(K, h.re.length - 1); k++) tonal[k] += 2 * (h.re[k] ** 2 + h.im[k] ** 2) / dirs.length;
    const b = broadbandAt(sources, rotor, obs, air, 8).ms;
    for (let i = 0; i < bb.length; i++) bb[i] += b[i] / dirs.length;
  }
  const scale = 4 * Math.PI * R0 * R0 / (air.rho * air.c);
  sol._power = { tonal: tonal.map(v => v * scale), broadband: bb.map(v => v * scale) }; sol._powerKey = key;
  return sol._power;
}

/**
 * Full prediction at the microphone.
 * sol: BEM solution (stations with loads), geo: {R, direction, tip}, env: room/mic/airframe.
 */
export function predictScene(sol, geo, env, air, opt = {}) {
  const { N = 512, naz = 16, tripped = true, quad = true, order = env.order ?? 2, onProgress, frame = true, armWidth = 0.022, armDrop = 0.035 } = opt;
  const centre = [env.sx, env.sy, env.sz], useArm = quad && frame, outdoor = !!env.outdoor, sigma = GROUNDS[env.ground] || GROUNDS.grass;
  const f0 = sol.rpm / 60, omega = sol.omega;
  if (!(omega > 0)) return silent();
  const K = Math.max(4, Math.min(120, Math.floor(10000 / f0)));
  const { imbalance = 0.02, motor = { pairs: 7, LwA: 55 } } = opt;
  const elements = f1aElements(sol);
  const sources = broadbandSources(sol, air, { tripped, tip: geo.tip });
  const hubs = rotorHubs(env, quad);
  const sinc2 = k => { const x = Math.PI * k / N; return (Math.sin(x) / x) ** 2; };
  const freqAbs = []; // per harmonic: per-face amplitude reflection, air dB/m
  for (let k = 0; k <= K; k++) {
    const f = Math.max(1, k * f0);
    freqAbs.push({ refl: outdoor ? faces.map(() => 1) : faces.map(([key]) => Math.sqrt(Math.max(0, 1 - absorption(env[key], f)))), air: absorptionDbPerM(f, air) });
  }
  const bandAbs = BANDS.map(b => ({ refl: outdoor ? faces.map(() => 1) : faces.map(([key]) => 1 - absorption(env[key], b.fc)), air: absorptionDbPerM(b.fc, air) }));
  const perRotor = [], bbTotal = new Float64Array(BANDS.length), bbDirect = new Float64Array(BANDS.length);
  const blades = Math.max(1, ...sol.stations.flatMap(st => st.elements.map(e => (e.blade ?? 0) + 1)));
  // Motor sound power per shaft order, scaled so the A-weighted total equals LwA per motor.
  const motorW = new Float64Array(K + 1);
  if (motor && motor.LwA > 0) {
    const orders = motorOrders(motor.pairs || 7, motor.slots || 12).filter(([k]) => k <= K);
    const aSum = orders.reduce((s, [k, w]) => s + w * weightGain(k * f0, 'A') ** 2, 0);
    if (aSum > 0) for (const [k, w] of orders) motorW[k] += w * 1e-12 * 10 ** (motor.LwA / 10) / aSum;
  }
  const motorAbs = []; // per harmonic: energy reflection per face
  for (let k = 0; k <= K; k++) motorAbs.push(outdoor ? null : faces.map(([key]) => 1 - absorption(env[key], Math.max(1, k * f0))));
  const envelopes = [];
  let pathCount = 0, step = 0;
  const totalSteps = hubs.length;
  for (const { hub, mirror } of hubs) {
    const rotor = { omega, direction: geo.direction, hub, mirror, arm: useArm ? armFor(hub, centre, geo.R, { width: armWidth, drop: armDrop }) : null, blade: bladeFactors(blades, imbalance, step + 1) };
    const motorMs = new Float64Array(K + 1);
    const paths = outdoor ? outdoorPaths(env, hub) : roomPaths({ ...env, order, sx: hub[0], sy: hub[1], sz: hub[2] }, geo.R);
    pathCount = paths.length;
    const re = new Float64Array(K + 1), im = new Float64Array(K + 1), dre = new Float64Array(K + 1), dim = new Float64Array(K + 1);
    for (const path of paths) {
      const obs = [hub[0] + path.delta[0], hub[1] + path.delta[1], hub[2] + path.delta[2]];
      const d = Math.hypot(...path.delta);
      const h = rotorHarmonics(elements, rotor, obs, air, N, K);
      for (let k = 1; k <= K && k < h.re.length; k++) {
        const fa = freqAbs[k];
        let g = 10 ** (-fa.air * d / 20) / sinc2(k), gi = 0;
        for (let i = 0; i < 6; i++) if (path.hits[i]) g *= fa.refl[i] ** path.hits[i];
        if (path.ground) { const [rr, ri] = groundReflection(k * f0, path.cos, sigma); gi = g * ri; g *= rr; }
        re[k] += g * h.re[k] - gi * h.im[k]; im[k] += g * h.im[k] + gi * h.re[k];
        if (path.n === 0) { dre[k] = g * h.re[k]; dim[k] = g * h.im[k]; }
        if (motorW[k] > 0) { // motor: compact monopole just below the rotor, incoherent over paths
          let e = 10 ** (-freqAbs[k].air * d / 10);
          if (path.ground) { const [rr, ri] = groundReflection(k * f0, path.cos, sigma); e *= rr * rr + ri * ri; }
          else if (motorAbs[k]) for (let i = 0; i < 6; i++) if (path.hits[i]) e *= motorAbs[k][i] ** path.hits[i];
          motorMs[k] += air.rho * air.c * motorW[k] / (4 * Math.PI * d * d) * e;
        }
      }
      const bb = broadbandAt(sources, rotor, obs, air, path.n === 0 ? naz : Math.max(6, naz >> 1));
      for (let b = 0; b < BANDS.length; b++) {
        let g = 10 ** (-bandAbs[b].air * d / 10);
        for (let i = 0; i < 6; i++) if (path.hits[i]) g *= bandAbs[b].refl[i] ** path.hits[i];
        if (path.ground) { const [rr, ri] = groundReflection(BANDS[b].fc, path.cos, sigma); g *= rr * rr + ri * ri; }
        bbTotal[b] += g * bb.ms[b];
        if (path.n === 0) bbDirect[b] += g * bb.ms[b];
      }
      if (path.n === 0) envelopes.push(Array.from(bb.envelope));
    }
    perRotor.push({ re, im, dre, dim, hub, mirror, motor: motorMs });
    onProgress?.(++step / (totalSteps + 1));
  }
  // Late reverberant tail beyond the image-source order (diffuse, incoherent).
  // Sound power is only needed for the room tail and LWA; outdoor design sweeps can skip it.
  const power = outdoor && opt.noPower ? { tonal: new Float64Array(K + 1), broadband: new Float64Array(BANDS.length) }
    : soundPower(sol, elements, sources, { omega, direction: geo.direction, hub: [0, 0, 0], mirror: false, arm: useArm ? armFor([0, 0, 0], [-1, 0, 0], geo.R, { width: armWidth, drop: armDrop }) : null }, air, K);
  const nR = hubs.length, tailTonal = new Float64Array(K + 1), tailBB = new Float64Array(BANDS.length);
  // Outdoors there is no enclosure, hence no reverberant tail.
  const tail = (W, f) => { if (outdoor) return 0; const { S, alpha } = roomAbsorption(env, air, f); return 4 * air.rho * air.c * W / S * (1 - alpha) ** (order + 1) / alpha; };
  const tailMotor = new Float64Array(K + 1);
  for (let k = 1; k <= K; k++) { tailTonal[k] = tail(nR * power.tonal[k], k * f0); tailMotor[k] = motorW[k] > 0 ? tail(nR * motorW[k], k * f0) : 0; }
  for (let b = 0; b < BANDS.length; b++) { tailBB[b] = tail(nR * power.broadband[b], BANDS[b].fc); bbTotal[b] += tailBB[b]; }
  const tones = [];
  for (let k = 1; k <= K; k++) {
    let ms = tailTonal[k], direct = 0, mot = tailMotor[k];
    for (const r of perRotor) { ms += 2 * (r.re[k] ** 2 + r.im[k] ** 2); direct += 2 * (r.dre[k] ** 2 + r.dim[k] ** 2); mot += r.motor[k]; }
    tones.push({ k, hz: k * f0, rms: Math.sqrt(ms + mot), direct: Math.sqrt(direct), tail: Math.sqrt(tailTonal[k]), motor: Math.sqrt(mot), motorTail: Math.sqrt(tailMotor[k]) });
  }
  // Rotor envelopes -> normalised A-weighted broadband modulation over one revolution.
  const modulation = envelopes.map(e => { const m = e.reduce((a, b) => a + b, 0) / e.length; return e.map(v => m > 0 ? v / m : 1); });
  const directShare = bbDirect.reduce((a, b) => a + b, 0) / Math.max(1e-30, bbTotal.reduce((a, b) => a + b, 0));
  const room = outdoor ? null : roomAbsorption(env, air, 1000);
  const rt60 = outdoor ? null : 0.161 * room.V / (-room.S * Math.log(1 - room.alpha));
  onProgress?.(1);
  return {
    f0, K, tones, broadband: Array.from(bbTotal), broadbandDirect: Array.from(bbDirect), tailBB: Array.from(tailBB),
    perRotor: perRotor.map(r => ({ re: Array.from(r.re), im: Array.from(r.im), motor: Array.from(r.motor), hub: r.hub, mirror: r.mirror })), direction: geo.direction,
    modulation, directShare, paths: pathCount, rt60,
    power: { tonal: Array.from(power.tonal, (v, k) => v + (motorW[k] || 0)), broadband: Array.from(power.broadband), rotors: nR },
    metrics: levels(tones, bbTotal, { tonal: Array.from(power.tonal, (v, k) => v + (motorW[k] || 0)), broadband: power.broadband }, nR)
  };
}
function silent() { return { f0: 0, K: 0, tones: [], broadband: BANDS.map(() => 0), broadbandDirect: BANDS.map(() => 0), tailBB: BANDS.map(() => 0), perRotor: [], modulation: [], directShare: 0, paths: 0, rt60: 0, power: null, metrics: levels([], BANDS.map(() => 0), null, 0) }; }

const dB = ms => ms > 0 ? 10 * Math.log10(ms / (P0 * P0)) : -Infinity;
// Sound-level-meter style metrics from tone list + broadband 1/3-octave mean squares.
export function levels(tones, bb, power, nR) {
  const sum = (type) => {
    let t = 0, b = 0;
    for (const x of tones) t += (x.rms * weightGain(x.hz, type)) ** 2;
    bb.forEach((v, i) => { b += v * weightGain(BANDS[i].fc, type) ** 2; });
    return { total: dB(t + b), tonal: dB(t), broadband: dB(b) };
  };
  const A = sum('A'), C = sum('C'), Z = sum('Z');
  // 1/3-octave band spectrum including tones.
  const bands = BANDS.map((band, i) => ({ fc: band.label, ms: bb[i], tonal: 0 }));
  for (const t of tones) { const i = bandIndex(t.hz); if (i >= 0) { bands[i].ms += t.rms ** 2; bands[i].tonal += t.rms ** 2; } }
  const spectrum = bands.map((b, i) => ({ fc: b.fc, Z: dB(b.ms), A: dB(b.ms * weightGain(BANDS[i].fc, 'A') ** 2), tonalShare: b.ms ? b.tonal / b.ms : 0 }));
  // ECMA-74 tone-to-noise ratio for the strongest tones.
  const prominent = tones.filter(t => t.hz >= 20 && t.hz <= 16000).map(t => {
    const cb = 25 + 75 * (1 + 1.4 * (t.hz / 1000) ** 2) ** 0.69;
    const i = bandIndex(t.hz);
    const density = i >= 0 ? bb[i] / (BANDS[i].hi - BANDS[i].lo) : 0;
    let noise = density * cb;
    for (const u of tones) if (u !== t && Math.abs(u.hz - t.hz) < cb / 2) noise += u.rms ** 2;
    const tnr = dB(t.rms ** 2) - dB(noise);
    const criterion = t.hz >= 1000 ? 8 : 8 + 8.33 * Math.log10(1000 / t.hz);
    return { hz: t.hz, k: t.k, level: dB(t.rms ** 2), levelA: dB((t.rms * weightGain(t.hz, 'A')) ** 2), tnr, prominent: tnr >= criterion, criterion };
  }).sort((a, b) => b.levelA - a.levelA).slice(0, 8);
  let LWA = null;
  if (power) {
    let w = 0;
    power.tonal.forEach((v, k) => { if (k && tones[k - 1]) w += v * weightGain(tones[k - 1].hz, 'A') ** 2; });
    power.broadband.forEach((v, i) => { w += v * weightGain(BANDS[i].fc, 'A') ** 2; });
    LWA = w > 0 ? 10 * Math.log10(w * nR / 1e-12) : null;
  }
  return { LA: A.total, LC: C.total, LZ: Z.total, tonalA: A.tonal, broadbandA: A.broadband, spectrum, prominent, LWA };
}
