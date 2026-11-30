// Dedicated worker for propeller optimisation so the main simulation stays responsive.
import { air as makeAir } from './atmosphere.mjs';
import { optimize, evaluate } from './optimize.mjs';

self.onmessage = ({ data }) => {
  try {
    if (data.type !== 'run') return;
    const a = data.atmosphere, air = makeAir(a.temperature, a.pressure, a.humidity);
    const ctx = { ...data.ctx, air };
    let baseline = null;
    if (data.baseline) {
      baseline = evaluate(data.baseline.stations, data.baseline.geo, ctx, false);
      if (baseline.ok) ctx.powerRef = baseline.power;
      self.postMessage({ type: 'baseline', baseline });
    }
    const out = optimize(ctx, p => self.postMessage({ type: 'progress', ...p }));
    self.postMessage({ type: 'done', ...out, baseline });
  } catch (e) { self.postMessage({ type: 'error', message: e.message }); }
};
