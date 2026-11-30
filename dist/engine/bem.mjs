// Hover blade-element momentum theory over mesh-derived sections.
const TAU = 2 * Math.PI, DEG = Math.PI / 180;
const clamp01 = x => Math.max(0, Math.min(1, x));

// Semi-empirical low-Reynolds aerofoil polar (thin-aerofoil lift, Re-dependent slope,
// stall level and profile drag, Prandtl-Glauert, smooth blend to flat-plate post-stall).
export function polar(alpha, Re, M, camber, thickness) {
  const g = clamp01((Math.log10(Math.max(Re, 1e3)) - 4.5) / 1.5);
  const pg = 1 / Math.sqrt(Math.max(0.3, 1 - Math.min(M, 0.8) ** 2));
  const a = TAU * (0.80 + 0.12 * g) * pg;
  const alpha0 = -2 * camber;                       // thin-aerofoil zero-lift angle (rad)
  const clMax = 0.85 + 0.40 * g + 2.0 * Math.max(0, camber), clMin = -0.55 - 0.25 * g;
  const cdMin = (0.011 + 3.0 / Math.sqrt(Math.max(Re, 1e3))) * (1 + 1.8 * Math.max(0, thickness - 0.09));
  const sPos = alpha0 + clMax / a, sNeg = alpha0 + clMin / a, blend = 7 * DEG;
  const flatCl = 2 * Math.sin(alpha) * Math.cos(alpha), flatCd = 1.28 * Math.sin(alpha) ** 2 + cdMin;
  let cl, t = 0;
  if (alpha > sPos) { t = clamp01((alpha - sPos) / blend); cl = (1 - t) * clMax * (1 - 0.15 * t) + t * flatCl; }
  else if (alpha < sNeg) { t = clamp01((sNeg - alpha) / blend); cl = (1 - t) * clMin + t * flatCl; }
  else cl = a * (alpha - alpha0);
  const cdAttached = cdMin + 0.022 * (cl - 0.3 - camber * 4) ** 2;
  const cd = (1 - t) * cdAttached + t * Math.max(cdAttached, flatCd);
  return { cl, cd, stalled: t > 0, alpha0 };
}

// Solve one rotor at a given RPM. stations: output of geometry.sections().
export function solveRotor(stations, rpm, air, opts = {}) {
  const { R, height = Infinity, tip = 'free', liftScale = 1, dragScale = 1 } = opts;
  const omega = rpm * TAU / 60;
  const out = { rpm, omega, thrust: 0, torque: 0, power: 0, stations: [] };
  if (omega <= 0) return finish(out, R, air);
  for (const st of stations) {
    const { r, dr, elements } = st;
    const u = omega * r, B = elements.length;
    const loads = (v) => {
      const phi = Math.atan2(v, u), W2 = u * u + v * v, W = Math.sqrt(W2), q = 0.5 * air.rho * W2;
      let N = 0, Tq = 0;
      const each = elements.map(e => {
        const alpha = e.beta - phi, Re = air.rho * W * e.chord / air.mu, M = W / air.c;
        const p = polar(alpha, Re, M, e.camber, e.thickness);
        p.cl *= liftScale; p.cd *= dragScale; // measured calibration (thrust stand / hover recording)
        const n = q * e.chord * (p.cl * Math.cos(phi) - p.cd * Math.sin(phi));
        const tq = q * e.chord * (p.cl * Math.sin(phi) + p.cd * Math.cos(phi));
        N += n; Tq += tq;
        return { e, alpha, alpha0: p.alpha0, Re, M, W, cl: p.cl, cd: p.cd, stalled: p.stalled, n, tq };
      });
      return { N, Tq, phi, each };
    };
    const tipLoss = (phi) => {
      if (tip !== 'free') return 1;
      const sphi = Math.max(Math.abs(Math.sin(phi)), 1e-4);
      const f = B * (R - r) / (2 * r * sphi);
      return Math.max(0.02, (2 / Math.PI) * Math.acos(Math.min(1, Math.exp(-f))));
    };
    // Bisection on the induced axial velocity (positive = downwash through the disc).
    let lo = -0.3 * u, hi = u, v = 0;
    for (let it = 0; it < 60; it++) {
      v = (lo + hi) / 2;
      const L = loads(v), F = tipLoss(L.phi);
      const g = L.N - 4 * Math.PI * air.rho * r * F * v * Math.abs(v);
      if (g > 0) lo = v; else hi = v;
    }
    const L = loads(v);
    out.thrust += L.N * dr;
    out.torque += L.Tq * r * dr;
    out.stations.push({ r, dr, v, phi: L.phi, F: tipLoss(L.phi), elements: L.each.map(x => ({
      ...x.e, alpha: x.alpha, alpha0: x.alpha0, v, phi: L.phi, Re: x.Re, M: x.M, W: x.W, cl: x.cl, cd: x.cd, stalled: x.stalled,
      dT: x.n * dr, dD: x.tq * dr // per-element thrust (N) and in-plane drag force (N)
    })) });
  }
  // Cheeseman-Bennett ground effect at constant power (thrust multiplier).
  const z = Math.max(height, R * 0.6);
  out.groundFactor = Number.isFinite(height) ? Math.min(1.25, 1 / (1 - (R / (4 * z)) ** 2)) : 1;
  out.thrust *= out.groundFactor;
  for (const st of out.stations) for (const e of st.elements) e.dT *= out.groundFactor;
  return finish(out, R, air);
}
function finish(out, R, air) {
  const A = Math.PI * R * R, n = out.rpm / 60, D = 2 * R;
  out.power = out.torque * out.omega;
  out.CT = n > 0 ? out.thrust / (air.rho * n * n * D ** 4) : 0;
  out.CP = n > 0 ? out.power / (air.rho * n ** 3 * D ** 5) : 0;
  out.FM = out.power > 0 && out.thrust > 0 ? out.thrust ** 1.5 / Math.sqrt(2 * air.rho * A) / out.power : 0;
  out.tipMach = out.omega * R / air.c;
  out.stallFraction = 0;
  let total = 0, stalled = 0;
  for (const st of out.stations) for (const e of st.elements) { total += Math.abs(e.dT); if (e.stalled) stalled += Math.abs(e.dT); }
  out.stallFraction = total ? stalled / total : 0;
  return out;
}

// Pick the rotation sense in which the mesh produces upward thrust.
export function nativeDirection(slicer, air, R) {
  const rpm = 5000;
  const cw = solveRotor(slicer(-1), rpm, air, { R }).thrust;
  const ccw = solveRotor(slicer(1), rpm, air, { R }).thrust;
  return ccw >= cw ? 1 : -1;
}

// Hover RPM for a required per-rotor thrust (bisection; thrust is monotone in RPM).
export function hoverRpm(stations, thrustN, air, opts) {
  let lo = 300, hi = 30000;
  if (solveRotor(stations, hi, air, opts).thrust < thrustN) return null;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (solveRotor(stations, mid, air, opts).thrust < thrustN) lo = mid; else hi = mid;
  }
  return solveRotor(stations, (lo + hi) / 2, air, opts);
}
