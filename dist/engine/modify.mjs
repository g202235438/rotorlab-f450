// "What-if" geometry edits applied to mesh-derived blade sections, without touching the CAD file.
// pitch: degrees added to every section's pitch angle (leading edge up = more thrust).
// chord: scale factor on chord length; cross-section area scales with chord^2 (same t/c and camber).
// rootFraction (optional): only sections beyond this r/R are edited.
export function modifyStations(stations, { pitch = 0, chord = 1, from = 0 } = {}, R = null) {
  if (!pitch && chord === 1) return stations;
  const dB = pitch * Math.PI / 180, rMax = R || Math.max(...stations.map(s => s.r + s.dr / 2));
  const out = stations.map(st => {
    if (st.r / rMax < from) return st;
    return { ...st, elements: st.elements.map(e => ({ ...e, beta: e.beta + dB, chord: e.chord * chord, area: e.area * chord * chord })) };
  });
  out.blades = stations.blades;
  return out;
}
