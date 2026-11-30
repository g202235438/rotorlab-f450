// Farassat Formulation 1A, compact blade elements, source-time-dominant evaluation.
// Loading: rotating point forces (near- and far-field terms).
// Thickness: compact displaced volume, p_T = rho0/(4 pi) d2/dt2 [V / (r |1-Mr|)]_ret.
import { fft } from './fft.mjs';
const TAU = 2 * Math.PI;
const tables = new Map();
function table(N) {
  if (!tables.has(N)) tables.set(N, { c: Float64Array.from({ length: N }, (_, i) => Math.cos(TAU * i / N)), s: Float64Array.from({ length: N }, (_, i) => Math.sin(TAU * i / N)) });
  return tables.get(N);
}

/**
 * Periodic acoustic pressure at an observer from one rotor, as shaft harmonics.
 * elements: [{r, theta, y, dT, dD, area, dr}] (dT on blade +Y, dD in-plane drag on blade, N)
 * rotor: {omega, direction (+1 CCW from +Y), hub:[x,y,z], mirror:boolean}
 * Returns {re, im} Float64Array(K+1), p(t) = sum_k 2 Re(P_k e^{i k omega t}).
 */
export function rotorHarmonics(elements, rotor, obs, air, N = 512, K = 64, parts = null) {
  const { omega, hub } = rotor;
  const dir = rotor.mirror ? -rotor.direction : rotor.direction, s = -dir; // azimuth rate sign
  const c = air.c, rho = air.rho, T = TAU / omega, dtau = T / N;
  const { c: cT, s: sT } = table(N);
  const grid = new Float64Array(N);
  const pL = new Float64Array(N), g = new Float64Array(N), w = new Float64Array(N), t = new Float64Array(N), h = new Float64Array(N);
  const loadOn = !parts || parts.loading !== false, thickOn = !parts || parts.thickness !== false;
  const arm = rotor.arm, du = new Float64Array(N), duDot = new Float64Array(N);
  for (const e of elements) {
    const th0 = rotor.mirror ? -e.theta : e.theta, c0 = Math.cos(th0), s0 = Math.sin(th0);
    const r = e.r, V = e.area * e.dr;
    const M2 = (omega * r / c) ** 2;
    // Unsteady loading from the airframe arm below the disc (upstream potential field).
    let unsteady = false;
    if (arm && loadOn && !e.stalled && e.v > 0) {
      const u = omega * r, lift = e.alpha - e.alpha0, U = e.v * arm.gain;
      if (lift > 0.01) {
        unsteady = true;
        for (let i = 0; i < N; i++) {
          const ci = c0 * cT[i] - s * s0 * sT[i], si = s0 * cT[i] + s * c0 * sT[i];
          const ca = ci * arm.c + si * arm.s, sp = r * (si * arm.c - ci * arm.s); // along-arm, lateral offset
          const along = r * ca, ramp = along <= 0 ? 0 : Math.min(1, along / (2 * arm.h));
          const h2 = arm.h * arm.h, dv = -U * arm.a * arm.a * (h2 - sp * sp) / (sp * sp + h2) ** 2 * ramp;
          const dAlpha = -dv * u / (u * u + e.v * e.v);
          du[i] = Math.max(-0.6, Math.min(0.6, dAlpha / lift));
        }
        for (let i = 0; i < N; i++) duDot[i] = d4(du, i, N, dtau);
      }
    }
    const tanPhi = Math.tan(e.phi || 0);
    for (let i = 0; i < N; i++) {
      const k = unsteady ? du[i] : 0, kd = unsteady ? duDot[i] : 0;
      const bf = rotor.blade ? (rotor.blade[e.blade] ?? 1) : 1; // blade-to-blade scatter -> shaft-order tones
      const T_ = bf * e.dT * (1 + k), D = bf * (e.dD + e.dT * k * tanPhi), Tdot = bf * e.dT * kd, Ddot = bf * e.dT * kd * tanPhi;
      const ci = c0 * cT[i] - s * s0 * sT[i], si = s0 * cT[i] + s * c0 * sT[i]; // cos/sin(th0 + s*2pi*i/N)
      const px = hub[0] + r * ci, py = hub[1] + e.y, pz = hub[2] + r * si;
      const rx = obs[0] - px, ry = obs[1] - py, rz = obs[2] - pz, rr = Math.hypot(rx, ry, rz);
      const hx = rx / rr, hy = ry / rr, hz = rz / rr;
      const vs = s * omega * r / c;                       // Mach vector = vs * (-sin, 0, cos)
      const Mx = -vs * si, Mz = vs * ci, Mr = Mx * hx + Mz * hz;
      const Mdr = -(omega * omega * r / c) * (ci * hx + si * hz);
      const inv = 1 / (1 - Mr);
      // Force on fluid: l = -(T yhat) + D u, u = s(-sin,0,cos); ldot = -Tdot yhat + Ddot u + D*omega*(-cos,0,-sin).
      const lx = -D * s * si, ly = -T_, lz = D * s * ci;
      const ldr = D * omega * (-ci * hx - si * hz) - Tdot * hy + Ddot * s * (-si * hx + ci * hz);
      const lr = lx * hx + ly * hy + lz * hz, lM = lx * Mx + lz * Mz;
      pL[i] = loadOn ? (ldr / (c * rr) * inv * inv + (lr - lM) / (rr * rr) * inv * inv
        + lr * (rr * Mdr + c * (Mr - M2)) / (c * rr * rr) * inv * inv * inv) / (4 * Math.PI) : 0;
      g[i] = V / (rr * (1 - Mr));
      w[i] = 1 - Mr;
      t[i] = i * dtau + rr / c;
    }
    if (thickOn) {
      // Two observer-time derivatives via 4th-order periodic central differences in tau.
      for (let i = 0; i < N; i++) h[i] = d4(g, i, N, dtau) / w[i];
      for (let i = 0; i < N; i++) pL[i] += rho / (4 * Math.PI) * d4(h, i, N, dtau) / w[i];
    }
    // Resample onto the uniform observer-time grid (one period), linear in t.
    const dt = T / N;
    for (let i = 0; i < N; i++) {
      const ta = t[i], tb = i + 1 < N ? t[i + 1] : t[0] + T, pa = pL[i], pb = i + 1 < N ? pL[i + 1] : pL[0];
      const j0 = Math.ceil(ta / dt - 1e-12), j1 = Math.ceil(tb / dt - 1e-12);
      for (let j = j0; j < j1; j++) {
        const f = (j * dt - ta) / (tb - ta);
        grid[((j % N) + N) % N] += pa + f * (pb - pa);
      }
    }
  }
  const im = new Float64Array(N);
  fft(grid, im, -1);
  const Kmax = Math.min(K, N / 2 - 1), outRe = new Float64Array(Kmax + 1), outIm = new Float64Array(Kmax + 1);
  for (let k = 1; k <= Kmax; k++) { outRe[k] = grid[k] / N; outIm[k] = im[k] / N; }
  return { re: outRe, im: outIm, f0: omega / TAU };
}
function d4(a, i, N, d) {
  const m2 = a[(i - 2 + N) % N], m1 = a[(i - 1 + N) % N], p1 = a[(i + 1) % N], p2 = a[(i + 2) % N];
  return (m2 - 8 * m1 + 8 * p1 - p2) / (12 * d);
}

// Collapse BEM stations into F1A elements.
export function f1aElements(solution) {
  const list = [];
  for (const st of solution.stations) for (const e of st.elements) list.push({ blade: e.blade ?? 0, r: e.r, theta: e.theta, y: e.y, dT: e.dT, dD: e.dD, area: e.area, dr: e.dr, v: st.v, phi: st.phi, alpha: e.alpha, alpha0: e.alpha0, stalled: e.stalled });
  return list;
}

// Arm under a rotor, pointing from the hub to the airframe centre (world azimuth).
export function armFor(hub, centre, R, { width = 0.022, drop = 0.035 } = {}) {
  const th = Math.atan2(centre[2] - hub[2], centre[0] - hub[0]);
  return { c: Math.cos(th), s: Math.sin(th), a: width / 2, h: drop, gain: 1 + drop / Math.hypot(drop, R) };
}
