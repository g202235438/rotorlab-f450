import test from 'node:test';
import assert from 'node:assert/strict';
import { conventionalGeometry, toroidalGeometry, prepareModel } from '../dist/model.js';
import { triangleSoup } from '../dist/engine/mesh.mjs';
import { sliceMesh, sections, tipStyle, stationRadii } from '../dist/engine/geometry.mjs';
import { solveRotor, hoverRpm, nativeDirection } from '../dist/engine/bem.mjs';
import { air as makeAir, absorptionDbPerM, weightGain } from '../dist/engine/atmosphere.mjs';
import { rotorHarmonics } from '../dist/engine/tonal.mjs';
import { predictScene } from '../dist/engine/scene.mjs';
import { synthesize } from '../dist/engine/synth.mjs';
import { bessel, summarizeSurface, predict } from '../dist/acoustics.mjs';
import { faces } from '../dist/room.mjs';

const air = makeAir(20, 101325, 50);
const dB = (a, b) => 20 * Math.log10(a / b);
const R = 0.127;
const demo = (g) => triangleSoup(prepareModel(g, 'Y', 254).object);
const room = { width: 6, length: 5, height: 3, sx: 3, sy: 1.5, sz: 2.5, mx: 3, my: 1.5, mz: 1.5, order: 2, left: 'plaster', right: 'plaster', floor: 'wood', ceiling: 'plaster', front: 'plaster', back: 'plaster' };

test('stations tile the span with positive widths', () => {
  const st = stationRadii(R, 28);
  assert.ok(st.every(s => s.dr > 0));
  assert.ok(Math.abs(st.reduce((a, s) => a + s.dr, 0) - (0.995 - 0.16) * R) < 1e-9);
});

test('F1A rotating point forces reproduce Gutin far field, including upstream cancellation', () => {
  const B = 2, Re = 0.1, T = 3, Q = 0.05, om = 6000 / 60 * 2 * Math.PI, c = air.c, r = 60;
  const els = [0, Math.PI].map(th => ({ r: Re, theta: th, y: 0, dT: T / B, dD: Q / (B * Re), area: 0, dr: 0 }));
  for (const deg of [60, 90, 120]) {
    const th = deg * Math.PI / 180, h = rotorHarmonics(els, { omega: om, direction: 1, hub: [0, 0, 0] }, [r * Math.sin(th), r * Math.cos(th), 0], air, 512, 8);
    for (const m of [1, 2, 3]) {
      const k = m * B, mine = Math.SQRT2 * Math.hypot(h.re[k], h.im[k]);
      const gutin = k * om / (2 * Math.SQRT2 * Math.PI * c * r) * Math.abs(-T * Math.cos(th) + Q * c / (om * Re * Re)) * Math.abs(bessel(k, k * om * Re * Math.sin(th) / c));
      assert.ok(Math.abs(dB(mine, gutin)) < 0.1, `${deg}° m${m}: ${dB(mine, gutin).toFixed(3)} dB`);
    }
  }
});

test('compact F1A thickness agrees with the surface-integral method within 0.5 dB', () => {
  const tri = demo(conventionalGeometry()), om = 6000 / 60 * 2 * Math.PI;
  const els = sections(sliceMesh(tri, R, 40), 1).flatMap(s => s.elements.map(e => ({ ...e, dT: 0, dD: 0 })));
  const cells = summarizeSurface(tri, R, 2), D = 20;
  const env = { width: 100, height: 100, length: 100, sx: 50, sy: 50, sz: 50, mx: 50 + D, my: 50, mz: 50, order: 0, rpm: 6000, temperature: 20, pressure: 101325, direction: 1, ...Object.fromEntries(faces.map(([k]) => [k, 'concrete'])) };
  const ref = predict(cells, { diameter: 254, blades: 2 }, env);
  const h = rotorHarmonics(els, { omega: om, direction: 1, hub: [0, 0, 0] }, [D, 0, 0], makeAir(20, 101325, 0), 512, 8);
  [2, 4].forEach((k, i) => assert.ok(Math.abs(dB(Math.SQRT2 * Math.hypot(h.re[k], h.im[k]), ref[i].rms)) < 0.5));
});

test('BEM on the 1045 example gives realistic static coefficients and hover RPM', () => {
  const sl = sliceMesh(demo(conventionalGeometry()), R, 28);
  const dir = nativeDirection(d => sections(sl, d), air, R);
  assert.equal(dir, -1, 'example geometry is a CW (pusher-handed) prop');
  const st = sections(sl, dir), s = solveRotor(st, 5000, air, { R });
  assert.ok(s.CT > 0.07 && s.CT < 0.13, 'CT ' + s.CT);
  assert.ok(s.CP > 0.025 && s.CP < 0.055, 'CP ' + s.CP);
  assert.ok(s.FM > 0.45 && s.FM < 0.8, 'FM ' + s.FM);
  const h = hoverRpm(st, 1.4 * 9.80665 / 4, air, { R });
  assert.ok(h.rpm > 4500 && h.rpm < 6000, 'hover ' + h.rpm);
  assert.ok(Math.abs(h.thrust - 1.4 * 9.80665 / 4) < 1e-3);
});

test('closed-loop tips are detected on the toroidal example', () => {
  const st = sections(sliceMesh(demo(toroidalGeometry()), R, 28), -1);
  assert.equal(tipStyle(st), 'closed');
});

test('ISO 9613-1 absorption and IEC 61672 weightings', () => {
  assert.ok(Math.abs(absorptionDbPerM(1000, air) * 1000 - 4.66) < 0.05);
  assert.ok(Math.abs(absorptionDbPerM(4000, air) * 1000 - 29.7) < 0.5);
  assert.ok(Math.abs(dB(weightGain(1000, 'A'), 1)) < 0.01);
  assert.ok(Math.abs(dB(weightGain(100, 'A'), 1) + 19.1) < 0.05);
  assert.ok(Math.abs(dB(weightGain(10000, 'A'), 1) + 2.5) < 0.05);
  assert.ok(Math.abs(dB(weightGain(1000, 'C'), 1)) < 0.01);
});

test('scene prediction is physical and the synthesized meter signal is calibrated', () => {
  const st = sections(sliceMesh(demo(conventionalGeometry()), R, 28), -1);
  const sol = hoverRpm(st, 1.4 * 9.80665 / 4, air, { R, height: 1.5 });
  const res = predictScene(sol, { R, direction: -1, tip: 'free' }, room, air, {});
  const M = res.metrics;
  assert.ok(M.LA > 60 && M.LA < 85, 'LA ' + M.LA);
  assert.ok(res.tones[1].rms > res.tones[0].rms * 10, 'two-blade rotor radiates mainly at BPF (shaft-rate tone only from blade scatter)');
  const free = predictScene(sol, { R, direction: -1, tip: 'free' }, room, air, { frame: false });
  assert.ok(M.tonalA > free.metrics.tonalA + 3, 'arm interaction raises BPF harmonics');
  const s = synthesize(res, { background: 0 });
  assert.ok(Math.abs(s.stats.LAeq - M.LA) < 0.5, `synth ${s.stats.LAeq} vs ${M.LA}`);
  assert.ok(s.stats.LAFmax >= s.stats.LAeq && s.stats.LAFmin <= s.stats.LAeq);
});

test('calibration recovers known lift, tone and broadband errors from a recording', async () => {
  const { encodeWav, parseWav, applyProfile } = await import('../dist/engine/measure.mjs');
  const { runCalibration } = await import('../dist/engine/calibrate.mjs');
  const st = sections(sliceMesh(demo(conventionalGeometry()), R, 28), -1);
  const g = { stations: st, R, direction: -1, tip: 'free' }, mode = { kind: 'hover', mass: 1.4, rotors: 4 }, opts = { quad: true, order: 2 };
  // "Reality": 15% less lift, tones +3 dB, broadband +4 dB.
  const trueSol = hoverRpm(st, 1.4 * 9.80665 / 4, air, { R, height: 1.5, liftScale: 0.85 });
  const truth = applyProfile(predictScene(trueSol, { R, direction: -1, tip: 'free' }, room, air, opts), { tonal: Array(12).fill(3), broadband: Array(30).fill(4) }, 2);
  const s = synthesize(truth, { background: 20, n: 1 << 19 }); // ~11 s recording, like a real hover take
  const wav = parseWav(encodeWav(s.z, s.fs));
  const r = runCalibration({ g, air, key: 'k', mode, env: room, opts, rec: { x: wav.x, fs: wav.fs, start: 0.5, duration: 10 }, cal: { method: 'offset', dB: 20 * Math.log10(1 / 20e-6) } });
  assert.ok(Math.abs(r.profile.rpmMeasured / trueSol.rpm - 1) < 0.01, 'rpm ' + r.profile.rpmMeasured);
  assert.ok(Math.abs(r.profile.liftScale - 0.85) < 0.02, 'lift ' + r.profile.liftScale);
  for (const v of r.profile.tonal.slice(0, 4)) assert.ok(Math.abs(v - 3) < 1, 'tone ' + v);
  const bb = r.profile.broadband.filter(v => v != null);
  assert.ok(bb.length >= 8 && bb.every(v => Math.abs(v - 4) < 1), 'broadband ' + bb.map(v => v.toFixed(1)));
  assert.ok(Math.abs(r.after.LA - truth.metrics.LA) < 0.3, `after ${r.after.LA} vs ${truth.metrics.LA}`);
});

test('WAV parser reads 16-bit PCM and calibrator offset', async () => {
  const { parseWav, calibratorOffset } = await import('../dist/engine/measure.mjs');
  const fs = 48000, n = fs * 2, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), tag = (i, s) => [...s].forEach((c, j) => v.setUint8(i + j, c.charCodeAt(0)));
  tag(0, 'RIFF'); v.setUint32(4, b.byteLength - 8, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, fs, true); v.setUint32(28, fs * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + 2 * i, Math.round(16384 * Math.sin(2 * Math.PI * 1000 * i / fs)), true);
  const w = parseWav(b);
  assert.equal(w.fs, fs); assert.equal(w.x.length, n);
  // 0.5 FS sine = -9.03 dBFS rms; a 94 dB calibrator => offset 103.03 dB
  assert.ok(Math.abs(calibratorOffset(w.x, fs, 94) - 103.03) < 0.1);
});

test('thrust-stand log parsing (units, binning) and lift/drag/efficiency fit', async () => {
  const { parseBench, fitBench, etaAt } = await import('../dist/engine/benchfit.mjs');
  const st = sections(sliceMesh(demo(conventionalGeometry()), R, 28), -1);
  let seed = 3; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - .5; };
  const rows = ['Time (s),Motor Electrical Speed (RPM),Motor Optical Speed (RPM),Thrust (gf),Torque (N·m),Voltage (V),Current (A)'];
  for (let rpm = 2000; rpm <= 8000; rpm += 500) for (let k = 0; k < 4; k++) {
    const r = rpm * (1 + rnd() * .004), s = solveRotor(st, r, air, { R, liftScale: 0.85, dragScale: 1.4 });
    rows.push([k, r * 7, r, (s.thrust / 9.80665 * 1000 * (1 + rnd() * .04)).toFixed(2), (s.torque * (1 + rnd() * .04)).toFixed(5), 11.1, (s.power / 0.7 / 11.1).toFixed(4)].join(','));
  }
  const p = parseBench(rows.join('\n'));
  assert.equal(p.units.thrust, 'gf');
  assert.ok(p.points.length >= 12 && p.points.every(x => x.rpm < 9000), 'optical RPM column preferred and binned');
  const f = fitBench(st, air, R, 'free', p.points);
  assert.ok(Math.abs(f.liftScale - 0.85) < 0.02, 'lift ' + f.liftScale);
  assert.ok(Math.abs(f.dragScale - 1.4) < 0.08, 'drag ' + f.dragScale);
  assert.ok(f.error.thrustAfter < 2 && f.error.thrustBefore > 8);
  assert.ok(Math.abs(etaAt(f.eta, 20) - 0.7) < 0.03);
  // headerless N units
  const q = parseBench('3000, 1.2, 0.01\n4000, 2.1, 0.018\n5000, 3.3, 0.028');
  assert.equal(q.points.length, 3); assert.ok(Math.abs(q.points[1].thrust - 2.1) < 1e-9);
});

test('outdoor: ground reflection physics, no reverberant tail, heading rotates the rotor layout', async () => {
  const { groundReflection, GROUNDS, rotorHubs } = await import('../dist/engine/scene.mjs');
  const mag = (f, g) => Math.hypot(...groundReflection(f, 0.3, GROUNDS[g]));
  assert.ok(mag(4000, 'grass') < 0.5 && mag(100, 'grass') > 0.7, 'grass absorbs high frequencies');
  assert.ok(mag(1000, 'hard') > 0.93, 'asphalt is near-rigid');
  const st = sections(sliceMesh(demo(conventionalGeometry()), R, 28), -1);
  const sol = hoverRpm(st, 3.433, air, { R, height: 1.5 });
  const field = { width: 40, length: 40, height: 30, sx: 20, sy: 1.5, sz: 20, mx: 20, my: 1.5, mz: 18, outdoor: true, ground: 'grass' };
  const near = predictScene(sol, { R, direction: -1, tip: 'free' }, field, air, {});
  const far = predictScene(sol, { R, direction: -1, tip: 'free' }, { ...field, mz: 8 }, air, {});
  assert.equal(near.rt60, null); assert.ok(near.tailBB.every(v => v === 0));
  assert.ok(near.metrics.LA - far.metrics.LA > 12 && near.metrics.LA - far.metrics.LA < 20, 'about 1/r spreading from 2 m to 12 m');
  const hubs = rotorHubs({ sx: 0, sy: 1, sz: 0, yaw: Math.PI / 2 }, true);
  assert.ok(Math.abs(hubs[0].hub[0] - (-0.159)) < 1e-3 && Math.abs(hubs[0].hub[2] - (-0.159)) < 1e-3, 'yaw 90° rotates front-right rotor to front-left');
});

test('sound realism: motor EM tones, blade scatter tone, live voice spool-down', async () => {
  const { Voice, voiceData } = await import('../dist/engine/voice.mjs');
  const st = sections(sliceMesh(demo(conventionalGeometry()), R, 28), -1);
  const sol = hoverRpm(st, 3.433, air, { R, height: 1.5 });
  const geo = { R, direction: -1, tip: 'free' };
  const clean = predictScene(sol, geo, room, air, { imbalance: 0, motor: null });
  const real = predictScene(sol, geo, room, air, { imbalance: 0.04, motor: { pairs: 7, LwA: 55 } });
  assert.ok(clean.tones[0].rms < 1e-6 && real.tones[0].rms > 1e-4, 'blade scatter creates a shaft-rate tone');
  assert.ok(!(clean.tones[6].motor > 0) && real.tones[6].motor > 0 && real.tones[41].motor > real.tones[6].motor, 'motor tones at 7x and stronger torque-ripple tone at 42x');
  assert.ok(real.metrics.LA >= clean.metrics.LA);
  // Live voice: commanded 0 RPM -> motors spool down and the tonal output dies away.
  const v = new Voice(voiceData(real), { fs: 48000, seed: 1, noise: null });
  const a = new Float32Array(4800), b = new Float32Array(4800), rms = x => Math.sqrt(x.reduce((s, y) => s + y * y, 0) / x.length);
  v.render(4800, { z: a });
  for (let i = 0; i < 20; i++) v.render(4800, { z: new Float32Array(4800) }, { rpm: [0, 0, 0, 0] });
  v.render(4800, { z: b }, { rpm: [0, 0, 0, 0] });
  assert.ok(rms(b) < rms(a) * 0.01, `spool-down ${rms(b)} vs ${rms(a)}`);
});

test('what-if geometry: more pitch lowers hover RPM; BPM alpha* uses chord-line AoA (no false separation jumps)', async () => {
  const { modifyStations } = await import('../dist/engine/modify.mjs');
  const st = sections(sliceMesh(demo(conventionalGeometry()), R, 28), -1);
  const base = hoverRpm(st, 3.433, air, { R }), more = hoverRpm(modifyStations(st, { pitch: 3 }, R), 3.433, air, { R });
  const wide = hoverRpm(modifyStations(st, { chord: 1.3 }, R), 3.433, air, { R });
  assert.ok(more.rpm < base.rpm * 0.95 && wide.rpm < base.rpm * 0.95, `${base.rpm} -> pitch ${more.rpm}, chord ${wide.rpm}`);
  assert.equal(st[5].elements[0].beta, modifyStations(st, {}, R)[5].elements[0].beta, 'no-op edit leaves sections untouched');
  const geo = { R, direction: -1, tip: 'free' };
  const L = s => predictScene(s, geo, room, air, { order: 1, N: 256, naz: 8 }).metrics.LA;
  // Re-trimming to the same thrust must not swing the level by more than a few dB.
  assert.ok(Math.abs(L(more) - L(base)) < 4 && Math.abs(L(wide) - L(base)) < 4, `${L(base)} ${L(more)} ${L(wide)}`);
});

test('parametric propeller: mesh matches design sections; optimiser finds a quieter feasible design', async () => {
  const { paramSections, paramMesh, stlFromTriangles } = await import('../dist/engine/paramprop.mjs');
  const { optimize, evaluate, START } = await import('../dist/engine/optimize.mjs');
  const p = { D: 254, B: 3, PD: 0.45, washout: -2, cRoot: 0.16, cMax: 0.2, cTip: 0.08, camber: 0.03, tc: 0.1 };
  const mm = paramMesh(p), stl = stlFromTriangles(mm);
  assert.equal(stl.byteLength, 84 + 50 * mm.length / 9);
  const ms = sections(sliceMesh(mm.map(v => v / 1000), 0.127, 22), 1), ps = paramSections(p);
  assert.ok(ms.every(s => s.elements.length === 3), 'three blades recovered from the mesh');
  for (const i of [5, 12, 18]) {
    const a = ps[i].elements[0], b = ms.reduce((q, s) => Math.abs(s.r - a.r) < Math.abs(q.r - a.r) ? s : q).elements[0];
    assert.ok(Math.abs(a.chord - b.chord) / a.chord < 0.05 && Math.abs(a.beta - b.beta) < 0.02, `r=${a.r}`);
  }
  const ctx = { air, mass: 1.4, rpmLimit: 8400, minChordMm: 8, maxStall: 0.1, maxPowerRatio: 1.5, powerWeight: 1, Dmin: 200, Dmax: 254, blades: [3], generations: 3, seed: 3 };
  const start = evaluate(paramSections({ ...START, B: 3 }), { R: 0.127, direction: 1 }, ctx);
  ctx.powerRef = start.power;
  const { results } = optimize(ctx);
  assert.ok(results[0].precise.ok && results[0].J <= start.LA + 0.01, `${results[0].J} vs start ${start.LA}`);
  assert.ok(results[0].precise.rpm <= ctx.rpmLimit);
});
