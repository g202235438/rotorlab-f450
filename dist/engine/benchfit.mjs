// Thrust-stand data: CSV parsing, lift/drag scale fit for the BEM model, motor+ESC efficiency.
import { solveRotor } from './bem.mjs';
const G = 9.80665;

export const THRUST_UNITS = { N: 1, gf: G / 1000, kgf: G, lbf: 4.448222, ozf: 0.2780139 };
export const TORQUE_UNITS = { 'N·m': 1, 'N·mm': 1e-3, 'kgf·cm': 0.0980665, 'ozf·in': 0.00706155, 'lbf·in': 0.112985 };
function thrustUnitOf(h) {
  if (/kgf|\(kg\)|\bkg\b/i.test(h)) return 'kgf';
  if (/lbf|\blb\b/i.test(h)) return 'lbf';
  if (/ozf|\boz\b/i.test(h)) return 'ozf';
  if (/gf|\(g\)|\bg\b|그램/i.test(h)) return 'gf';
  return 'N';
}
function torqueUnitOf(h) {
  if (/kgf.?cm/i.test(h)) return 'kgf·cm';
  if (/oz.?in/i.test(h)) return 'ozf·in';
  if (/lb.?in/i.test(h)) return 'lbf·in';
  if (/n.?mm/i.test(h)) return 'N·mm';
  return 'N·m';
}

/**
 * Parse thrust-stand CSV/TSV. Header names are matched (RCbenchmark/Tyto-style exports work);
 * headerless rows are read as: RPM, thrust, torque, voltage, current.
 */
export function parseBench(text, { thrustUnit = 'auto', torqueUnit = 'auto' } = {}) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (!lines.length) throw Error('시험대 데이터가 비어 있습니다.');
  const delim = lines[0].includes('\t') ? '\t' : (lines[0].split(';').length > lines[0].split(',').length ? ';' : ',');
  const split = l => l.split(delim).map(s => s.trim().replace(/^"|"$/g, ''));
  const first = split(lines[0]);
  const hasHeader = first.some(c => /[a-z가-힣]/i.test(c) && !Number.isFinite(Number(c)));
  const cols = { rpm: 0, thrust: 1, torque: 2, voltage: 3, current: 4, power: -1 };
  const units = { thrust: thrustUnit === 'auto' ? 'N' : thrustUnit, torque: torqueUnit === 'auto' ? 'N·m' : torqueUnit };
  const found = {};
  if (hasHeader) {
    for (const k of Object.keys(cols)) cols[k] = -1;
    first.forEach((h, i) => {
      if (/thrust|추력/i.test(h)) { if (cols.thrust < 0) { cols.thrust = i; found.thrust = h; } }
      else if (/torque|토크/i.test(h)) { if (cols.torque < 0) { cols.torque = i; found.torque = h; } }
      else if (/rpm|speed|회전/i.test(h)) { if (cols.rpm < 0 || /optical|광학/i.test(h)) { cols.rpm = i; found.rpm = h; } }
      else if (/volt|전압/i.test(h)) { if (cols.voltage < 0) { cols.voltage = i; found.voltage = h; } }
      else if (/current|amp|전류/i.test(h)) { if (cols.current < 0) { cols.current = i; found.current = h; } }
      else if (/electrical power|전기.*전력|^power/i.test(h)) { if (cols.power < 0) { cols.power = i; found.power = h; } }
    });
    if (cols.rpm < 0 || cols.thrust < 0) throw Error('RPM과 추력(thrust) 열을 찾지 못했습니다. 열 이름을 확인하거나 머리글 없이 RPM, 추력, 토크, 전압, 전류 순서로 넣으세요.');
    if (thrustUnit === 'auto') units.thrust = thrustUnitOf(found.thrust);
    if (torqueUnit === 'auto' && found.torque) units.torque = torqueUnitOf(found.torque);
  }
  const rows = [];
  for (const l of lines.slice(hasHeader ? 1 : 0)) {
    const c = split(l), num = i => i >= 0 && c[i] !== undefined && c[i] !== '' ? Number(c[i]) : NaN;
    const rpm = Math.abs(num(cols.rpm)), thrust = Math.abs(num(cols.thrust)) * THRUST_UNITS[units.thrust];
    if (!(rpm > 300) || !(thrust > 0)) continue;
    const torque = Math.abs(num(cols.torque)) * TORQUE_UNITS[units.torque];
    const v = num(cols.voltage), a = Math.abs(num(cols.current)), pw = Math.abs(num(cols.power));
    const elec = pw > 0 ? pw : Math.abs(v * a) > 0 ? Math.abs(v * a) : NaN;
    rows.push({ rpm, thrust, torque: torque > 0 ? torque : NaN, elec, voltage: Math.abs(v) });
  }
  if (rows.length < 3) throw Error('유효한 측정점이 3개 미만입니다(RPM > 300, 추력 > 0).');
  // Bin time-series logs into RPM steps.
  rows.sort((a, b) => a.rpm - b.rpm);
  const width = Math.max(40, rows.at(-1).rpm * 0.02), bins = new Map();
  for (const r of rows) { const k = Math.round(r.rpm / width); if (!bins.has(k)) bins.set(k, []); bins.get(k).push(r); }
  const mean = (arr, k) => { const v = arr.map(r => r[k]).filter(Number.isFinite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN; };
  let points = [...bins.values()].map(b => ({ rpm: mean(b, 'rpm'), thrust: mean(b, 'thrust'), torque: mean(b, 'torque'), elec: mean(b, 'elec'), voltage: mean(b, 'voltage'), n: b.length }));
  if (rows.length > 60) points = points.filter(p => p.n >= 2);
  if (points.length < 3) throw Error('RPM 단계가 3개 미만입니다. 여러 회전수에서 측정하세요.');
  return { points, rows: rows.length, units, found, hasHeader };
}

const golden = (f, a, b, it = 30) => {
  const r = (Math.sqrt(5) - 1) / 2;
  let c = b - r * (b - a), d = a + r * (b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < it; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - r * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = a + r * (b - a); fd = f(d); }
  }
  return (a + b) / 2;
};
const rmsLog = pairs => pairs.length ? Math.sqrt(pairs.reduce((s, [m, p]) => s + Math.log(p / m) ** 2, 0) / pairs.length) : null;

// Fit lift (thrust) and drag (torque) multipliers of the aerofoil polar to stand data.
export function fitBench(stations, air, R, tip, points, { fitDrag = true } = {}) {
  const solve = (ls, ds) => points.map(p => solveRotor(stations, p.rpm, air, { R, tip, liftScale: ls, dragScale: ds }));
  const errT = sols => rmsLog(points.map((p, i) => [p.thrust, Math.max(1e-9, sols[i].thrust)]));
  const withQ = points.map((p, i) => [p, i]).filter(([p]) => p.torque > 0);
  const errQ = sols => rmsLog(withQ.map(([p, i]) => [p.torque, Math.max(1e-12, sols[i].torque)]));
  const before = solve(1, 1);
  const useDrag = fitDrag && withQ.length >= 3;
  let ls = 1, ds = 1;
  for (let pass = 0; pass < (useDrag ? 3 : 1); pass++) {
    ls = Math.exp(golden(x => errT(solve(Math.exp(x), ds)), Math.log(0.3), Math.log(3)));
    if (useDrag) ds = Math.exp(golden(x => errQ(solve(ls, Math.exp(x))), Math.log(0.2), Math.log(6)));
  }
  const after = solve(ls, ds);
  // Motor + ESC efficiency: shaft power / electrical power (measured torque if present, else fitted model).
  const eta = points.map((p, i) => {
    const omega = p.rpm * Math.PI / 30, shaft = (p.torque > 0 ? p.torque : after[i].torque) * omega;
    return p.elec > 0 ? { rpm: p.rpm, shaft, elec: p.elec, eta: shaft / p.elec, measuredTorque: p.torque > 0 } : null;
  }).filter(Boolean);
  const pct = e => e == null ? null : (Math.exp(e) - 1) * 100;
  const warnings = [];
  if (ls <= 0.31 || ls >= 2.9) warnings.push('양력 배율이 탐색 한계에 닿았습니다. 추력 단위(N/g/kgf)나 직경·회전축 설정을 확인하세요.');
  if (useDrag && (ds <= 0.21 || ds >= 5.8)) warnings.push('항력 배율이 탐색 한계에 닿았습니다. 토크 단위를 확인하세요.');
  if (eta.some(e => e.eta > 1)) warnings.push('효율이 100%를 넘는 점이 있습니다. 토크·전류 단위나 센서 영점을 확인하세요.');
  if (!useDrag && fitDrag) warnings.push('토크 데이터가 없어 항력은 보정하지 않았습니다. 동력·효율은 모델 토크 기준입니다.');
  return {
    liftScale: ls, dragScale: ds, fitDrag: useDrag,
    error: { thrustBefore: pct(errT(before)), thrustAfter: pct(errT(after)), torqueBefore: pct(errQ(before)), torqueAfter: pct(errQ(after)) },
    model: points.map((p, i) => ({ rpm: p.rpm, before: { thrust: before[i].thrust, torque: before[i].torque }, after: { thrust: after[i].thrust, torque: after[i].torque } })),
    eta, warnings
  };
}

// Measured efficiency interpolated at a shaft power (W per motor).
export function etaAt(etaPoints, shaft) {
  const pts = (etaPoints || []).filter(e => e.eta > 0 && e.eta <= 1).sort((a, b) => a.shaft - b.shaft);
  if (!pts.length) return null;
  if (shaft <= pts[0].shaft) return pts[0].eta;
  if (shaft >= pts.at(-1).shaft) return pts.at(-1).eta;
  const i = pts.findIndex(p => p.shaft >= shaft), a = pts[i - 1], b = pts[i];
  return a.eta + (b.eta - a.eta) * (shaft - a.shaft) / (b.shaft - a.shaft);
}
