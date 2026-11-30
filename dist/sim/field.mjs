import { installedMass } from '../trial.mjs';

export function candidateMass(base, referenceGrams, grams, weighed, reference) {
  for (const n of [referenceGrams, grams, weighed]) {
    if (n !== null && !(Number.isFinite(n) && n > 0)) throw Error('질량은 양수로 입력하세요.');
  }
  const mass = installedMass(base, referenceGrams, grams, weighed) ?? (reference ? base : null);
  if (!(mass > 0)) throw Error('완성 기체 질량 또는 기준품·후보품 네 장 질량을 입력하세요.');
  return mass;
}

export function micOffsets(env, enabled) {
  const offsets = enabled ? [0, -.1, .1] : [0];
  if (offsets.some(dx => env.mx + dx <= 0 || env.mx + dx >= env.width))
    throw Error('좌우 10 cm 측정점이 공간 안에 있도록 마이크 위치를 조정하세요.');
  return offsets;
}

export function positionLeaders(rows) {
  if (!rows.length) return [];
  return rows[0].levels.map((_, i) => {
    const min = Math.min(...rows.map(row => row.levels[i]));
    return rows.filter(row => Math.abs(row.levels[i] - min) < .05).map(row => row.name).join(' / ');
  });
}
