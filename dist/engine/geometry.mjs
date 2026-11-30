// Blade cross-sections cut from a rotor mesh by coaxial cylinders.
// Frame: rotor axis +Y (thrust side), rotor plane XZ, metres, hub at origin.
// Rotation: direction=+1 is CCW seen from +Y, which makes azimuth atan2(z,x) DECREASE.
const TAU = 2 * Math.PI;

export function stationRadii(R, count, rootFraction = 0.16) {
  // Cosine clustering toward the tip, where loading and noise concentrate.
  const root = R * rootFraction, tip = R * 0.995, edges = [];
  for (let i = 0; i <= count; i++) edges.push(root + (tip - root) * Math.sin(Math.PI / 2 * i / count));
  return edges.slice(0, -1).map((a, i) => ({ r: (a + edges[i + 1]) / 2, dr: edges[i + 1] - a }));
}

// Returns raw contours per station: [{r, dr, loops:[{s:[], y:[], segs:[[a,b],..], theta0}]}]
export function sliceMesh(triangles, R, count = 28) {
  const stations = stationRadii(R, count);
  const radii = stations.map(s => s.r);
  const cuts = stations.map(() => ({ pts: [], keys: new Map(), segs: [] }));
  const q = 1e-7;
  const keyOf = (p) => Math.round(p[0] / q) + ',' + Math.round(p[1] / q) + ',' + Math.round(p[2] / q);
  const add = (cut, p) => {
    const k = keyOf(p);
    let i = cut.keys.get(k);
    if (i === undefined) { i = cut.pts.length; cut.pts.push(p); cut.keys.set(k, i); }
    return i;
  };
  const P = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], rs = [0, 0, 0];
  for (let t = 0; t < triangles.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      P[k][0] = triangles[t + 3 * k]; P[k][1] = triangles[t + 3 * k + 1]; P[k][2] = triangles[t + 3 * k + 2];
      rs[k] = Math.hypot(P[k][0], P[k][2]);
    }
    const lo = Math.min(rs[0], rs[1], rs[2]), hi = Math.max(rs[0], rs[1], rs[2]);
    if (hi < radii[0] || lo > radii[radii.length - 1]) continue;
    for (let j = 0; j < radii.length; j++) {
      const rc = radii[j];
      if (rc < lo || rc >= hi) continue;
      // Orient segment consistently from the triangle winding: entry (outside->inside) then exit.
      let entry = null, exit = null;
      for (let k = 0; k < 3; k++) {
        const h = (k + 1) % 3, ink = rs[k] < rc, inh = rs[h] < rc;
        if (ink === inh) continue;
        const f = (rc - rs[k]) / (rs[h] - rs[k]);
        const p = [P[k][0] + f * (P[h][0] - P[k][0]), P[k][1] + f * (P[h][1] - P[k][1]), P[k][2] + f * (P[h][2] - P[k][2])];
        if (ink) exit = p; else entry = p;
      }
      if (!entry || !exit) continue;
      const cut = cuts[j];
      const a = add(cut, entry), b = add(cut, exit);
      if (a !== b) cut.segs.push([a, b]);
    }
  }
  return stations.map((st, j) => {
    const { pts, segs } = cuts[j];
    // Union-find components.
    const parent = pts.map((_, i) => i);
    const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (const [a, b] of segs) { const x = find(a), y = find(b); if (x !== y) parent[x] = y; }
    const groups = new Map();
    for (const seg of segs) {
      const g = find(seg[0]);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(seg);
    }
    const loops = [];
    for (const list of groups.values()) {
      const ids = [...new Set(list.flat())];
      const theta0 = Math.atan2(pts[ids[0]][2], pts[ids[0]][0]);
      const s = new Map(), y = new Map();
      for (const i of ids) {
        const p = pts[i];
        let d = Math.atan2(p[2], p[0]) - theta0;
        d -= TAU * Math.round(d / TAU);
        s.set(i, st.r * d); y.set(i, p[1]);
      }
      loops.push({ ids, s, y, segs: list, theta0 });
    }
    return { r: st.r, dr: st.dr, loops };
  });
}

// Reduce each contour to an aerofoil section for a given rotation direction.
export function sections(slices, direction) {
  const m = -direction; // motion sign along +azimuth
  const result = slices.map(({ r, dr, loops }) => {
    const out = [];
    for (const L of loops) {
      // Signed area + centroid (shoelace over oriented segments) in (s', y) with s' = m*s.
      let A = 0, cs = 0, cy = 0;
      for (const [a, b] of L.segs) {
        const s1 = m * L.s.get(a), y1 = L.y.get(a), s2 = m * L.s.get(b), y2 = L.y.get(b);
        const cr = s1 * y2 - s2 * y1;
        A += cr; cs += (s1 + s2) * cr; cy += (y1 + y2) * cr;
      }
      if (Math.abs(A) < 1e-12) continue;
      cs /= 3 * A; cy /= 3 * A; A = Math.abs(A) / 2;
      // Principal axis of the contour points.
      let n = 0, ms = 0, my = 0;
      for (const i of L.ids) { ms += m * L.s.get(i); my += L.y.get(i); n++; }
      ms /= n; my /= n;
      let sxx = 0, sxy = 0, syy = 0;
      for (const i of L.ids) { const ds = m * L.s.get(i) - ms, dy = L.y.get(i) - my; sxx += ds * ds; sxy += ds * dy; syy += dy * dy; }
      const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      let ux = Math.cos(ang), uy = Math.sin(ang);
      if (ux < 0) { ux = -ux; uy = -uy; }
      // LE = most advanced point along +s' (direction of motion), TE = most trailing.
      let pmin = Infinity, pmax = -Infinity, le = null, te = null, tmin = Infinity, tmax = -Infinity;
      for (const i of L.ids) {
        const ds = m * L.s.get(i) - ms, dy = L.y.get(i) - my, p = ds * ux + dy * uy, t = -ds * uy + dy * ux;
        if (p > pmax) { pmax = p; le = i; }
        if (p < pmin) { pmin = p; te = i; }
        tmin = Math.min(tmin, t); tmax = Math.max(tmax, t);
      }
      const leS = m * L.s.get(le), leY = L.y.get(le), teS = m * L.s.get(te), teY = L.y.get(te);
      const chord = Math.hypot(leS - teS, leY - teY);
      if (chord < 0.002 || chord > 0.9 * r * Math.PI) continue;
      const cx = (leS - teS) / chord, cyy = (leY - teY) / chord;
      const beta = Math.atan2(cyy, cx); // positive: leading edge up => upward thrust
      const nx = -cyy, ny = cx;         // upward chord normal
      const camberOffset = (cs - teS) * nx + (cy - teY) * ny;
      // Area centroid of a thin parabolic-camber section sits ~0.97 f above the chord line.
      const camber = Math.max(-0.08, Math.min(0.1, camberOffset / chord / 0.97));
      const thickness = Math.max(0.01, Math.min(0.4, A / (0.685 * chord * chord))); // NACA-like area ratio
      // Quarter-chord point, back to azimuth.
      const qS = leS - 0.25 * chord * cx, qY = leY - 0.25 * chord * cyy;
      const theta = L.theta0 + (m * qS) / r;
      out.push({ r, dr, chord, beta, camber, thickness, area: A, theta, y: qY });
    }
    return { r, dr, elements: out };
  }).filter(st => st.elements.length);
  return assignBlades(result);
}

// Label every element with the physical blade (or loop leg) it belongs to, by azimuthal
// continuity with the mid-span sections. Needed to model blade-to-blade manufacturing scatter.
export function assignBlades(stations) {
  if (!stations.length) return stations;
  const ref = stations[Math.floor(stations.length * 0.55)].elements.map(e => e.theta);
  const dist = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (const st of stations) for (const e of st.elements) {
    let best = 0;
    ref.forEach((t, i) => { if (dist(e.theta, t) < dist(e.theta, ref[best])) best = i; });
    e.blade = best;
  }
  stations.blades = ref.length;
  return stations;
}

// Whether the outermost lifting stations have free tips (conventional) or a closed loop (toroidal).
export function tipStyle(stations) {
  if (stations.length < 4) return 'free';
  // Closed loops merge their two legs near the tip (element count roughly halves); free blades keep their
  // count until the very tip, where thin tips may drop out of the last cut, so look at ~0.93 R instead.
  const mid = stations[Math.floor(stations.length * 0.5)].elements.length;
  const rMax = stations[stations.length - 1].r;
  const near = stations.reduce((q, s) => Math.abs(s.r - 0.93 * rMax) < Math.abs(q.r - 0.93 * rMax) ? s : q);
  const tail = stations.filter(s => s.r >= near.r).map(s => s.elements.length);
  return Math.min(...tail) <= mid * 0.6 ? 'closed' : 'free';
}
