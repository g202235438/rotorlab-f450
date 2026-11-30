import { sliceMesh, sections, tipStyle } from './geometry.mjs';
import { solveRotor, hoverRpm, nativeDirection } from './bem.mjs';
import { air as makeAir } from './atmosphere.mjs';
import { predictScene, rotorHubs } from './scene.mjs';
import { synthesize } from './synth.mjs';
import { applyProfile, passesOf } from './measure.mjs';
import { runCalibration, rotorFor } from './calibrate.mjs';
import { fitBench } from './benchfit.mjs';
import { modifyStations } from './modify.mjs';
import { checkRotorSpacing } from '../sim/drive.mjs';

const models = new Map(); // key -> {slices, R, direction, stations, tip}
const results = new Map();
const post = (msg, transfer) => self.postMessage(msg, transfer || []);

function geometry(key) {
  const g = models.get(key);
  if (!g) throw Error('도안 형상이 준비되지 않았습니다.');
  return g;
}

function summary(sol) {
  return sol.stations.map(st => {
    const e = st.elements[0];
    return { r: st.r, chord: e.chord, beta: e.beta, alpha: e.alpha - e.alpha0, Re: e.Re, M: e.M, cl: e.cl, cd: e.cd, stalled: st.elements.some(x => x.stalled), dT: st.elements.reduce((s, x) => s + x.dT, 0) / st.dr, v: st.v, n: st.elements.length };
  });
}

function handle(data) {
  const { type, id } = data;
  if (type === 'model') {
    const { key, triangles, R } = data;
    if (!models.has(key)) {
      const slices = sliceMesh(triangles, R, 28);
      const a = makeAir(20, 101325, 50);
      const direction = data.direction || nativeDirection(d => sections(slices, d), a, R);
      const stations = sections(slices, direction);
      if (models.size > 10) models.delete(models.keys().next().value);
      models.set(key, { slices, R, direction, stations, tip: tipStyle(stations) });
    }
    const g = models.get(key);
    post({ id, type, key, direction: g.direction, tip: g.tip, stations: g.stations.length, elements: g.stations.reduce((s, x) => s + x.elements.length, 0) });
    return;
  }
  if (type === 'solve') {
    const { key, atmosphere, mode, env, opts } = data;
    const g = geometry(key), air = makeAir(atmosphere.temperature, atmosphere.pressure, atmosphere.humidity);
    if (opts.quad) checkRotorSpacing(g.R * 2);
    const cal = data.calibration || null;
    const aero = data.aero || null;
    const bemOpts = { R: g.R, tip: g.tip, height: env.sy, liftScale: aero?.liftScale ?? cal?.liftScale ?? 1, dragScale: aero?.dragScale ?? 1 };
    // What-if geometry (pitch / chord edits) for this solve only; the CAD-derived sections stay intact.
    const gm = data.geomMod, gs = gm && (gm.pitch || gm.chord !== 1) ? { ...g, stations: modifyStations(g.stations, gm, g.R) } : g;
    const sol = rotorFor(gs, mode, air, bemOpts);
    if (sol.tipMach > 0.6) throw Error(`날개 끝 마하 ${sol.tipMach.toFixed(2)} — 아음속 소형 프로펠러 모델 범위를 넘습니다.`);
    const curve = [];
    for (let rpm = 1000; rpm <= 12000; rpm += 500) { const s = solveRotor(gs.stations, rpm, air, bemOpts); curve.push({ rpm, thrust: s.thrust, power: s.power }); }
    const testedRpm = Math.max(0, ...(aero?.points ?? []).filter(p => Number.isFinite(p.rpm) && p.rpm > 0 && Number.isFinite(p.thrust) && p.thrust > 0).map(p => p.rpm));
    // Loaded speed limit of a brushless motor ~ KV x pack voltage x 0.82 (3.7 V/cell nominal).
    const kvRpm = opts.motorKV > 0 && opts.cells > 0 ? opts.motorKV * opts.cells * 3.7 * 0.82 : Infinity;
    const driveRpmLimit = Math.min(12000, 0.6 * air.c / g.R * 60 / (2 * Math.PI), kvRpm, testedRpm || Infinity);
    const raw = sol.rpm > 0 ? predictScene(sol, { R: g.R, direction: g.direction, tip: g.tip }, env, air, { ...opts, onProgress: p => post({ id, type: 'progress', value: p }) }) : null;
    const scene = cal ? applyProfile(raw, cal, passesOf(g)) : raw;
    if (!data.comparison) results.set(id, { scene, sol, air, cal });
    if (results.size > 6) results.delete(results.keys().next().value);
    post({ id, type, key, direction: g.direction, tip: g.tip, passes: passesOf(g), calibrated: !!cal, aeroCalibrated: !!aero, air: { rho: air.rho, c: air.c },
      rotor: { rpm: sol.rpm, thrust: sol.thrust, torque: sol.torque, power: sol.power, CT: sol.CT, CP: sol.CP, FM: sol.FM, tipMach: sol.tipMach, stallFraction: sol.stallFraction, groundFactor: sol.groundFactor },
      stations: summary(sol), curve, driveRpmLimit, driveLimitMeasured: testedRpm > 0 && testedRpm === driveRpmLimit, scene: scene && { ...scene, perRotor: undefined } });
    return;
  }
  if (type === 'synth') {
    const r = results.get(data.ref);
    if (!r?.scene) throw Error('먼저 소음을 계산하세요.');
    const s = synthesize(r.scene, data.opts || {});
    const transfer = [s.z.buffer, s.live.noise.buffer];
    if (s.live.background) transfer.push(s.live.background.buffer);
    post({ id, type, fs: s.fs, z: s.z, stats: s.stats, live: s.live }, transfer);
    return;
  }
  if (type === 'calibrate') {
    const g = geometry(data.key), air = makeAir(data.atmosphere.temperature, data.atmosphere.pressure, data.atmosphere.humidity);
    post({ id, type, ...runCalibration({ ...data, g, air, onProgress: p => post({ id, type: 'progress', value: p }) }) });
    return;
  }
  if (type === 'stations') {
    const g = geometry(data.key);
    post({ id, type, stations: g.stations.map(s => ({ r: s.r, dr: s.dr, elements: s.elements })), geo: { R: g.R, direction: g.direction, tip: g.tip } });
    return;
  }
  if (type === 'live') {
    // Fast re-prediction at the current airframe pose (manual flight). Coarser sampling; same physics.
    const r = results.get(data.ref);
    if (!r?.sol || !(r.sol.rpm > 0)) throw Error('기준 계산이 없습니다.');
    const g = geometry(data.key);
    let s = predictScene(r.sol, { R: g.R, direction: g.direction, tip: g.tip }, data.env, r.air, { ...data.opts, N: 256, naz: 6 });
    if (r.cal) s = applyProfile(s, r.cal, passesOf(g));
    post({ id, type, LA: s.metrics.LA, LC: s.metrics.LC, LZ: s.metrics.LZ });
    return;
  }
  if (type === 'bench-fit') {
    const g = geometry(data.key), air = makeAir(data.atmosphere.temperature, data.atmosphere.pressure, data.atmosphere.humidity);
    const fit = fitBench(g.stations, air, g.R, g.tip, data.points, { fitDrag: data.fitDrag });
    const top = Math.max(...data.points.map(p => p.rpm)) * 1.1, curve = [];
    for (let rpm = 500; rpm <= top; rpm += top / 40) {
      const b = solveRotor(g.stations, rpm, air, { R: g.R, tip: g.tip }), a = solveRotor(g.stations, rpm, air, { R: g.R, tip: g.tip, liftScale: fit.liftScale, dragScale: fit.dragScale });
      curve.push({ rpm, before: { thrust: b.thrust, torque: b.torque }, after: { thrust: a.thrust, torque: a.torque } });
    }
    post({ id, type, ...fit, curve });
    return;
  }
  if (type === 'bench-demo') {
    // Synthetic stand log for trying the workflow: lift x0.88, drag x1.3, motor+ESC 72 %, 3 % noise.
    const g = geometry(data.key), air = makeAir(data.atmosphere.temperature, data.atmosphere.pressure, data.atmosphere.humidity);
    let s = 11; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - .5; };
    const rows = ['Time (s),Motor Optical Speed (RPM),Thrust (gf),Torque (N·m),Voltage (V),Current (A)'];
    let t = 0;
    for (let rpm = 2000; rpm <= 8000; rpm += 500) for (let k = 0; k < 4; k++) {
      const r = rpm * (1 + rnd() * .006), sol = solveRotor(g.stations, r, air, { R: g.R, tip: g.tip, liftScale: .88, dragScale: 1.3 }), v = 11.6 - sol.power / 60;
      rows.push([(t += .25).toFixed(2), r.toFixed(0), (sol.thrust / 9.80665 * 1000 * (1 + rnd() * .06)).toFixed(1), (sol.torque * (1 + rnd() * .06)).toFixed(5), v.toFixed(2), (sol.power / .72 / v).toFixed(3)].join(','));
    }
    post({ id, type, text: rows.join('\n') });
    return;
  }
  if (type === 'heatmap') {
    const r = results.get(data.ref);
    if (!r?.scene) throw Error('먼저 소음을 계산하세요.');
    const g = geometry(data.key), { env, nx, nz, quad } = data;
    const hubs = rotorHubs(env, quad).map(r => [r.hub[0], r.hub[2]]);
    for (let j = 0; j < nz; j++) {
      const row = [];
      for (let i = 0; i < nx; i++) {
        const mx = env.width * (i + 0.5) / nx, mz = env.length * (j + 0.5) / nz;
        const near = hubs.some(([x, z]) => Math.hypot(mx - x, mz - z, env.my - env.sy) < g.R + 0.12);
        if (near) { row.push(null); continue; }
        try {
          let s = predictScene(r.sol, { R: g.R, direction: g.direction, tip: g.tip }, { ...env, mx, mz, order: 0 }, r.air, { N: 256, naz: 6, quad, order: 0, frame: data.frame, tripped: data.tripped });
          if (r.cal) s = applyProfile(s, r.cal, passesOf(g));
          row.push(s.metrics.LA);
        } catch { row.push(null); }
      }
      post({ id, type: 'heatrow', j, row });
    }
    post({ id, type });
    return;
  }
}

self.onmessage = ({ data }) => {
  try { handle(data); }
  catch (e) { post({ id: data.id, type: 'error', message: e.message }); }
};
