export const gravity = 9.80665;
export const f450Spacing = 0.450 / Math.SQRT2;

export function checkRotorSpacing(diameterM) {
  if (diameterM >= f450Spacing) throw Error('F450 인접 로터 회전면이 겹칩니다. 직경은 318.2 mm 미만이어야 합니다.');
}

// Resolve the commanded thrust using the first rising part of the curve that
// reaches it. Above the available range, return the best achievable point.
export function drivePoint(curve, request, rpmLimit = Infinity) {
  const zero = { rpm: 0, thrust: 0 };
  if (!(request > 0) || !(rpmLimit > 0)) return zero;
  let previous = zero, best = zero;
  for (const point of curve ?? []) {
    const rpm = Math.min(point.rpm, rpmLimit);
    const thrust = Math.max(0, previous.thrust + (point.thrust - previous.thrust) *
      (rpm - previous.rpm) / (point.rpm - previous.rpm));
    if (thrust >= request) {
      const fraction = (request - previous.thrust) / (thrust - previous.thrust);
      return { rpm: previous.rpm + fraction * (rpm - previous.rpm), thrust: request };
    }
    previous = { rpm, thrust };
    if (thrust > best.thrust) best = previous;
    if (rpm === rpmLimit) break;
  }
  return best;
}
