// Quiet-propeller design optimisation.
// Objective: A-weighted level at listener positions around the hovering F450 (free field, all four
// rotors, frame-arm interaction, motor noise) + a power penalty, subject to practical constraints
// (motor speed limit, tip Mach, stall, printable chord, blade overlap, power budget).
// Search: diagonal evolution strategy (CMA-ES-like) per blade count.
import { solveRotor } from './bem.mjs';
import { predictScene } from './scene.mjs';
import { PARAM_SPACE, paramSections, chordAt } from './paramprop.mjs';

const G = 9.80665;
export const LISTENERS = [ // relative to the airframe centre (m): in-plane, 45° below, below
  [0, 0, -2], [0, -1.414, -1.414], [0, -2, 0.001]
];

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const toParams = (x, B) => { const p = { B }; PARAM_SPACE.forEach(([k, lo, hi], i) => { p[k] = lo + (hi - lo) * Math.min(1, Math.max(0, x[i])); }); return p; };
export const toUnit = p => PARAM_SPACE.map(([k, lo, hi]) => (p[k] - lo) / (hi - lo));

// Hover RPM by Newton steps on T ~ rpm^2 (fast; a handful of BEM solves).
export function quickHover(stations, T, air, opts) {
  let rpm = 5000, sol = solveRotor(stations, rpm, air, opts);
  for (let i = 0; i < 8; i++) {
    if (!(sol.thrust > 1e-4)) return null;
    const next = rpm * Math.sqrt(T / sol.thrust);
    if (!(next > 200 && next < 40000)) return null;
    rpm = next; sol = solveRotor(stations, rpm, air, opts);
    if (Math.abs(sol.thrust / T - 1) < 1e-3) break;
  }
  return Math.abs(sol.thrust / T - 1) < 0.01 ? sol : null;
}

// Noise and performance of a hovering design. stations: paramSections() or mesh-derived.
export function evaluate(stations, geo, ctx, fast = true) {
  const { air, mass, height = 3, opts = {} } = ctx;
  const T = mass * G / 4, R = geo.R;
  const sol = quickHover(stations, T, air, { R, tip: geo.tip || 'free' });
  if (!sol) return { ok: false, reason: '호버 추력 부족' };
  const centre = { sx: 20, sy: height, sz: 20 };
  const env0 = { width: 40, length: 40, height: 30, ...centre, outdoor: true, noGround: true };
  const run = { quad: true, frame: true, imbalance: 0, motor: opts.motor ?? { pairs: 7, LwA: 55 }, tripped: true, noPower: true,
    N: fast ? 128 : 512, naz: fast ? 6 : 12, armWidth: opts.armWidth ?? 0.022, armDrop: opts.armDrop ?? 0.035 };
  const levels = LISTENERS.map(([dx, dy, dz]) => predictScene(sol, { R, direction: geo.direction ?? 1, tip: geo.tip || 'free' },
    { ...env0, mx: centre.sx + dx, my: centre.sy + dy, mz: centre.sz + dz }, air, run).metrics);
  const LA = 10 * Math.log10(levels.reduce((s, m) => s + 10 ** (m.LA / 10), 0) / levels.length);
  return { ok: true, LA, levels: levels.map(m => m.LA), tonalA: levels[2].tonalA, broadbandA: levels[2].broadbandA,
    rpm: sol.rpm, power: 4 * sol.power, FM: sol.FM, stall: sol.stallFraction, tipMach: sol.tipMach };
}

// Cost with constraint penalties (all soft, scaled in dB-equivalents).
function cost(p, ctx) {
  const pen = [];
  const R = p.D / 2000;
  if (p.B * Math.max(p.cMax, p.cRoot) > 2.3) pen.push(['블레이드 겹침', 30 * (p.B * Math.max(p.cMax, p.cRoot) - 2.3)]);
  const tipChordMm = chordAt(p, 0.95) * 1000;
  if (tipChordMm < ctx.minChordMm) pen.push(['끝 시위 출력 한계', 3 * (ctx.minChordMm - tipChordMm)]);
  const e = evaluate(paramSections(p), { R, direction: 1, tip: 'free' }, ctx, true);
  if (!e.ok) return { J: 200, e, pen: [[e.reason, 200]] };
  if (e.rpm > ctx.rpmLimit) pen.push(['모터 최대 RPM 초과', 60 * (e.rpm / ctx.rpmLimit - 1) + 5]);
  if (e.tipMach > 0.5) pen.push(['끝 마하 0.5 초과', 100 * (e.tipMach - 0.5)]);
  if (e.stall > ctx.maxStall) pen.push(['실속', 60 * (e.stall - ctx.maxStall)]);
  if (ctx.powerRef && e.power > ctx.powerRef * ctx.maxPowerRatio) pen.push(['동력 예산 초과', 40 * (e.power / (ctx.powerRef * ctx.maxPowerRatio) - 1) + 2]);
  const powerTerm = ctx.powerRef ? ctx.powerWeight * 10 * Math.log10(e.power / ctx.powerRef) : 0;
  const J = e.LA + powerTerm + pen.reduce((s, [, v]) => s + v, 0);
  return { J, e, pen };
}

export const START = { D: 254, PD: 0.45, washout: -2, cRoot: 0.16, cMax: 0.19, cTip: 0.07, camber: 0.03, tc: 0.10 };

/**
 * ctx: { air, mass, rpmLimit, minChordMm, maxStall, powerRef, maxPowerRatio, powerWeight, Dmin, Dmax,
 *        blades:[2,3,4,5], generations, opts, seed }
 * onProgress({ B, gen, generations, best, evals }) after each generation.
 */
export function optimize(ctx, onProgress = () => { }) {
  const rand = rng(ctx.seed || 12345), gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  const space = PARAM_SPACE.map(([k, lo, hi]) => k === 'D' ? [k, ctx.Dmin, ctx.Dmax] : [k, lo, hi]);
  const unit = p => space.map(([k, lo, hi]) => (p[k] - lo) / (hi - lo));
  const params = (x, B) => { const p = { B }; space.forEach(([k, lo, hi], i) => { p[k] = lo + (hi - lo) * Math.min(1, Math.max(0, x[i])); }); return p; };
  const d = space.length, lambda = 10, mu = 5;
  const w = Array.from({ length: mu }, (_, i) => Math.log(mu + 0.5) - Math.log(i + 1)), ws = w.reduce((a, b) => a + b, 0);
  const results = [];
  let evals = 0;
  for (const B of ctx.blades) {
    const start = { ...START, D: Math.min(ctx.Dmax, Math.max(ctx.Dmin, START.D)), cMax: Math.min(START.cMax, 2.2 / B), cRoot: Math.min(START.cRoot, 2.2 / B), PD: B > 2 ? 0.40 : 0.45 };
    let m = unit(start).map(v => Math.min(1, Math.max(0, v))), sigma = 0.22, s = new Array(d).fill(1);
    let best = { J: Infinity }, bestX = m.slice();
    const history = [];
    for (let gen = 0; gen < ctx.generations; gen++) {
      const pop = [];
      for (let i = 0; i < lambda; i++) {
        const x = i === 0 && gen === 0 ? m.slice() : m.map((v, j) => Math.min(1, Math.max(0, v + sigma * s[j] * gauss())));
        const c = cost(params(x, B), ctx); evals++;
        pop.push({ x, ...c });
      }
      pop.sort((a, b) => a.J - b.J);
      const improved = pop[0].J < best.J - 1e-3;
      if (pop[0].J < best.J) { best = pop[0]; bestX = pop[0].x.slice(); }
      const old = m.slice();
      m = m.map((_, j) => pop.slice(0, mu).reduce((acc, q, i) => acc + w[i] * q.x[j], 0) / ws);
      s = s.map((v, j) => {
        const varj = pop.slice(0, mu).reduce((acc, q, i) => acc + w[i] * (q.x[j] - old[j]) ** 2, 0) / ws / (sigma * sigma);
        return Math.min(3, Math.max(0.15, Math.sqrt(0.75 * v * v + 0.25 * varj)));
      });
      sigma = Math.max(0.015, Math.min(0.4, sigma * (improved ? 1.08 : 0.82)));
      history.push(best.J);
      onProgress({ B, gen: gen + 1, generations: ctx.generations, best: summarise(params(bestX, B), best), evals });
    }
    results.push({ B, params: params(bestX, B), J: best.J, e: best.e, pen: best.pen, history });
  }
  // Re-check the winners with full precision.
  for (const r of results) {
    if (!r.e?.ok) continue;
    r.precise = evaluate(paramSections(r.params), { R: r.params.D / 2000, direction: 1, tip: 'free' }, ctx, false);
  }
  results.sort((a, b) => a.J - b.J);
  return { results, evals };
}
function summarise(p, c) { return { params: p, J: c.J, LA: c.e?.LA, rpm: c.e?.rpm, power: c.e?.power, stall: c.e?.stall, penalties: c.pen }; }
