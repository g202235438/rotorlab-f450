// Parametric propeller: a small set of design numbers -> BEM sections (for fast optimisation)
// and a watertight mesh / binary STL (for display, re-analysis and 3D printing).
// Frame: rotor axis +Y, millimetres for the mesh, metres for sections. Native rotation CCW from +Y.
const TAU = 2 * Math.PI;

export const PARAM_SPACE = [
  // key, min, max, label
  ['D', 180, 300, '지름 mm'],
  ['PD', 0.30, 0.95, '피치/지름 (0.75R)'],
  ['washout', -8, 4, '끝 비틀림 보정 °'],
  ['cRoot', 0.10, 0.32, '뿌리 시위/R'],
  ['cMax', 0.10, 0.36, '최대 시위/R'],
  ['cTip', 0.03, 0.22, '끝 시위/R'],
  ['camber', 0.00, 0.06, '캠버'],
  ['tc', 0.08, 0.14, '두께비 t/c']
];

const smooth = (a, b, t) => a + (b - a) * (3 * t * t - 2 * t * t * t);
// Chord distribution over x = r/R: root (0.18) -> max (0.45) -> tip (0.98), smooth blends.
export function chordAt(p, x) {
  const R = p.D / 2000, root = p.cRoot * R, max = Math.max(p.cMax, p.cRoot, p.cTip) * R, tip = p.cTip * R;
  if (x <= 0.45) return smooth(root, max, Math.max(0, Math.min(1, (x - 0.18) / 0.27)));
  return smooth(max, tip, Math.max(0, Math.min(1, (x - 0.45) / 0.53)));
}
// Geometric pitch angle (rad) at r: constant-pitch helix plus linear washout about 0.75R.
export function betaAt(p, x) {
  const P = p.PD * p.D / 1000, r = x * p.D / 2000;
  return Math.atan(P / (TAU * r)) + (p.washout * Math.PI / 180) * (x - 0.75) / 0.25;
}

// BEM-ready sections, identical in form to geometry.sections() output (CCW native).
export function paramSections(p, count = 22) {
  const R = p.D / 2000, root = 0.18, tip = 0.99, st = [];
  const edges = Array.from({ length: count + 1 }, (_, i) => root + (tip - root) * Math.sin(Math.PI / 2 * i / count));
  for (let i = 0; i < count; i++) {
    const x = (edges[i] + edges[i + 1]) / 2, r = x * R, dr = (edges[i + 1] - edges[i]) * R, c = chordAt(p, x);
    const elements = [];
    for (let b = 0; b < p.B; b++) elements.push({ r, dr, chord: c, beta: betaAt(p, x), camber: p.camber, thickness: p.tc, area: 0.685 * p.tc * c * c, theta: b * TAU / p.B, y: 0, blade: b });
    st.push({ r, dr, elements });
  }
  st.blades = p.B;
  return st;
}

// NACA 4-digit style section (camber at 40 % chord), points around the contour from TE over the
// upper surface to LE and back along the lower surface. u = chordwise 0 (LE) .. 1 (TE).
function section(camber, tc, n = 28) {
  const pts = [];
  const yt = u => 5 * tc * (0.2969 * Math.sqrt(u) - 0.1260 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1036 * u ** 4);
  const yc = u => camber === 0 ? 0 : u < 0.4 ? camber / 0.16 * (0.8 * u - u * u) : camber / 0.36 * (0.2 + 0.8 * u - u * u);
  for (let i = 0; i < n; i++) {
    const k = i / n, upper = k < 0.5, s = upper ? 1 - 2 * k : 2 * k - 1, u = (1 - Math.cos(Math.PI * s)) / 2;
    pts.push([u, yc(u) + (upper ? 1 : -1) * Math.max(yt(u), 0.0015)]);
  }
  return pts;
}

// Triangle soup (Float32Array, mm) of the full propeller: lofted blades + hub.
export function paramMesh(p, { stations = 36, perSection = 28, hubR = null, hubH = null } = {}) {
  const R = p.D / 2, tris = [];
  const hr = hubR ?? Math.max(9, 0.12 * R), hh = hubH ?? Math.max(7, 0.075 * R);
  const tri = (a, b, c) => tris.push(...a, ...b, ...c);
  // Blade rings from just inside the hub to a rounded tip.
  const xs = [];
  for (let i = 0; i <= stations; i++) xs.push((hr * 0.85) / R + (0.995 - (hr * 0.85) / R) * Math.sin(Math.PI / 2 * i / stations));
  const foil = section(p.camber, p.tc, perSection);
  for (let b = 0; b < p.B; b++) {
    const az0 = b * TAU / p.B, rings = [];
    for (const x of xs) {
      const r = x * R, tipRound = x > 0.97 ? Math.sqrt(Math.max(0.15, 1 - ((x - 0.97) / 0.03) ** 2)) : 1;
      const c = Math.max(1.2, chordAt(p, Math.max(x, 0.18)) * 1000 * tipRound), be = betaAt(p, Math.max(x, 0.18));
      const cb = Math.cos(be), sb = Math.sin(be);
      // Chord along -azimuth (CCW motion) with the leading edge raised by beta; quarter chord on the reference line.
      rings.push(foil.map(([u, t]) => {
        const s = (u - 0.25) * c, n = t * c;               // chordwise (LE negative), normal
        const tang = -(-s * cb - n * sb);                   // tangential offset (positive = +azimuth)
        const y = -s * sb + n * cb;                         // axial: LE (s<0) goes up for beta>0
        const th = az0 + tang / r;
        return [r * Math.cos(th), y, r * Math.sin(th)];
      }));
    }
    const m = perSection;
    for (let j = 0; j < rings.length - 1; j++) for (let k = 0; k < m; k++) {
      const a = rings[j][k], b2 = rings[j][(k + 1) % m], c2 = rings[j + 1][k], d = rings[j + 1][(k + 1) % m];
      tri(a, c2, b2); tri(b2, c2, d);
    }
    for (const [ring, flip] of [[rings[0], true], [rings[rings.length - 1], false]]) {
      const cen = ring.reduce((s, q) => s.map((v, i) => v + q[i] / m), [0, 0, 0]);
      for (let k = 0; k < m; k++) flip ? tri(cen, ring[(k + 1) % m], ring[k]) : tri(cen, ring[k], ring[(k + 1) % m]);
    }
  }
  // Hub: closed cylinder with a motor-shaft bore left solid (drill to fit).
  const seg = 40;
  for (let i = 0; i < seg; i++) {
    const a0 = i / seg * TAU, a1 = (i + 1) / seg * TAU;
    const p0 = [hr * Math.cos(a0), -hh / 2, hr * Math.sin(a0)], p1 = [hr * Math.cos(a1), -hh / 2, hr * Math.sin(a1)];
    const q0 = [p0[0], hh / 2, p0[2]], q1 = [p1[0], hh / 2, p1[2]];
    tri(p0, q0, p1); tri(p1, q0, q1);
    tri([0, hh / 2, 0], q1, q0); tri([0, -hh / 2, 0], p0, p1);
  }
  const out = Float32Array.from(tris);
  // Make every closed part outward-facing (positive signed volume) for slicers / printers.
  let vol = 0;
  for (let i = 0; i < out.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = out.subarray(i, i + 9);
    vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  if (vol < 0) for (let i = 0; i < out.length; i += 9) for (let k = 0; k < 3; k++) { const t = out[i + 3 + k]; out[i + 3 + k] = out[i + 6 + k]; out[i + 6 + k] = t; }
  return out;
}

// Binary STL from a triangle soup (mm).
export function stlFromTriangles(t, name = 'RotorLab optimised propeller') {
  const n = t.length / 9, buf = new ArrayBuffer(84 + 50 * n), v = new DataView(buf);
  for (let i = 0; i < Math.min(80, name.length); i++) v.setUint8(i, name.charCodeAt(i) & 0x7f);
  v.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    const o = 84 + 50 * i, a = t.subarray(9 * i, 9 * i + 9);
    const ux = a[3] - a[0], uy = a[4] - a[1], uz = a[5] - a[2], wx = a[6] - a[0], wy = a[7] - a[1], wz = a[8] - a[2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz) || 1;
    v.setFloat32(o, nx / l, true); v.setFloat32(o + 4, ny / l, true); v.setFloat32(o + 8, nz / l, true);
    for (let k = 0; k < 9; k++) v.setFloat32(o + 12 + 4 * k, a[k], true);
  }
  return buf;
}
