// Fit a calibration profile from a measured hover recording.
import { solveRotor, hoverRpm } from './bem.mjs';
import { predictScene } from './scene.mjs';
import { analyzeRecording, detectRotation, welch, fitProfile, applyProfile, calibratorOffset, passesOf } from './measure.mjs';
const HARMONICS = 12;

export function rotorFor(g, mode, air, bemOpts) {
  if (mode.kind === 'hover') {
    const sol = hoverRpm(g.stations, mode.mass * 9.80665 / mode.rotors, air, bemOpts);
    if (!sol) throw Error('30,000 RPM에서도 필요한 추력을 낼 수 없습니다. 질량·직경·도안을 확인하세요.');
    return sol;
  }
  return solveRotor(g.stations, mode.rpm, air, bemOpts);
}

export function runCalibration({ g, air, key, mode, env, opts, rec, bg, cal, rpmOverride, onProgress, aero = null }) {
  const passes = passesOf(g);
  let offsetDb = 0;
  if (cal.method === 'calibrator') offsetDb = calibratorOffset(cal.x, cal.fs, cal.ref);
  else if (cal.method === 'offset') offsetDb = cal.dB;
  else if (cal.method === 'meter') offsetDb = cal.LAeq - analyzeRecording({ x: rec.x, fs: rec.fs, start: rec.start, duration: rec.duration }).LAeq;
  if (!Number.isFinite(offsetDb)) throw Error('음압 보정값을 확인하세요.');
  // With a thrust-stand (aero) calibration the aerodynamics are trusted; otherwise lift is fitted to the hover RPM.
  const base = { R: g.R, tip: g.tip, height: env.sy, liftScale: aero?.liftScale ?? 1, dragScale: aero?.dragScale ?? 1 };
  const before = rotorFor(g, mode, air, base);
  // 1) actual shaft rate from the BPF harmonic comb
  const w = welch(rec.x, rec.fs, rec.start, rec.duration);
  const detection = detectRotation(w.psd, w.df, before.rpm / 60, passes);
  const rpmMeasured = rpmOverride > 0 ? rpmOverride : detection.confidence >= 3 ? detection.rpm : null;
  // 2) lift scale so that the hover RPM matches the recording
  let liftScale = 1, sol = before;
  if (rpmMeasured && mode.kind === 'hover' && !aero) {
    const T = mode.mass * 9.80665 / mode.rotors;
    let lo = 0.3, hi = 3;
    for (let i = 0; i < 30; i++) { const mid = Math.sqrt(lo * hi), s = hoverRpm(g.stations, T, air, { ...base, liftScale: mid }); if (!s || s.rpm > rpmMeasured) lo = mid; else hi = mid; }
    liftScale = Math.sqrt(lo * hi);
    sol = hoverRpm(g.stations, T, air, { ...base, liftScale });
  } else if (rpmMeasured) sol = solveRotor(g.stations, rpmMeasured, air, base);
  // 3) acoustics at the matched operating point, then per-harmonic / per-band offsets
  const scene = predictScene(sol, { R: g.R, direction: g.direction, tip: g.tip }, env, air, { ...opts, onProgress });
  const pairs = opts?.motor?.pairs || 7;
  const meas = analyzeRecording({ x: rec.x, fs: rec.fs, start: rec.start, duration: rec.duration, offsetDb, passes, shaftHz: sol.rpm / 60, background: bg || null, motorOrders: [pairs, 3 * pairs, 5 * pairs] });
  const profile = fitProfile(meas, scene, passes, {
    key, liftScale: aero ? null : liftScale, aeroId: aero?.id ?? null, rpmMeasured, rpmModel: before.rpm, rpmConfidence: detection.confidence, offsetDb, method: cal.method,
    measuredLA: meas.LAeq, predictedLA: scene.metrics.LA, conditions: { mode, env, opts }
  });
  const after = applyProfile(scene, profile, passes);
  const ms = dB => 10 ** (dB / 10) * 4e-10;
  return {
    passes, profile, detection, rpmModel: before.rpm, rpmUsed: sol.rpm,
    measured: { ...meas, bands: Array.from(meas.bands), broadband: Array.from(meas.broadband) },
    predicted: { bands: scene.metrics.spectrum.map(s => ms(s.Z)), broadband: scene.broadband, tones: scene.tones.slice(0, HARMONICS * passes).map(t => ({ k: t.k, hz: t.hz, rms: t.rms })), LA: scene.metrics.LA, tonalA: scene.metrics.tonalA, broadbandA: scene.metrics.broadbandA },
    after: { LA: after.metrics.LA, bands: after.metrics.spectrum.map(s => ms(s.Z)) }
  };
}
