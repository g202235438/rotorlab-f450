// Runs the quiet-propeller optimiser against the F450_01 open 2-blade baseline and writes the
// winning designs as STL + a spec sheet into designs/. Usage: node tools/find-quiet-prop.mjs [generations]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { prepareModel, modelDimensions } from '../dist/model.js';
import { triangleSoup } from '../dist/engine/mesh.mjs';
import { sliceMesh, sections, tipStyle } from '../dist/engine/geometry.mjs';
import { nativeDirection } from '../dist/engine/bem.mjs';
import { air as makeAir } from '../dist/engine/atmosphere.mjs';
import { evaluate, optimize } from '../dist/engine/optimize.mjs';
import { paramMesh, stlFromTriangles, chordAt, betaAt } from '../dist/engine/paramprop.mjs';

const air = makeAir(20, 101325, 50), R = 0.127, generations = Number(process.argv[2] || 15);
const buf = await readFile('hover/F450_01_Open_2Blade_CCW.stl');
const src = new THREE.Group().add(new THREE.Mesh(new STLLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))));
const sl = sliceMesh(triangleSoup(prepareModel(src, modelDimensions(src).axis, 254).object), R, 28);
const dir = nativeDirection(d => sections(sl, d), air, R), st = sections(sl, dir);
const ctx = { air, mass: 1.4, rpmLimit: 920 * 3 * 3.7 * 0.82, minChordMm: 8, maxStall: 0.08, maxPowerRatio: 1.3, powerWeight: 1,
  Dmin: 180, Dmax: 254, blades: [2, 3, 4, 5], generations, seed: 20261127, opts: { motor: { pairs: 7, LwA: 55 } } };
const base = evaluate(st, { R, direction: dir, tip: tipStyle(st) }, ctx, false);
ctx.powerRef = base.power;
const t0 = Date.now();
const { results } = optimize(ctx, ({ B, gen }) => { if (gen === generations) console.log(`${B}엽 완료 (${((Date.now() - t0) / 1000).toFixed(0)} s)`); });
await mkdir('designs', { recursive: true });
const lines = ['# 저소음 프로펠러 최적 설계 결과', '',
  `조건: F450 총 1.4 kg 호버, 2212 920KV · 3S (최대 ${Math.round(ctx.rpmLimit)} RPM), 지름 ${ctx.Dmin}–${ctx.Dmax} mm, 최소 끝 시위 ${ctx.minChordMm} mm, 허용 실속 ${ctx.maxStall * 100}%, 동력 한도 현재 대비 ${ctx.maxPowerRatio * 100}%`,
  '평가: 호버 중인 F450 주변 2 m 세 지점(옆 · 45° 아래 · 바로 아래) 평균 dB(A), 자유 공간, 4로터 · 프레임 암 간섭 · 모터 전자기음 포함', '',
  '| 순위 | 날개 | 지름 mm | 피치 mm (P/D) | 호버 RPM | 동력(4개) W | 평균 dB(A) | 옆/45°/아래 | 기준 대비 | 파일 |', '|---|---|---|---|---|---|---|---|---|---|',
  `| 기준 | 2 (F450_01 오픈) | 254 | — | ${Math.round(base.rpm)} | ${base.power.toFixed(1)} | ${base.LA.toFixed(1)} | ${base.levels.map(v => v.toFixed(1)).join(' / ')} | — | hover/F450_01_Open_2Blade_CCW.stl |`];
let rank = 0;
for (const r of results) {
  const e = r.precise, p = r.params; if (!e?.ok) continue; rank++;
  const file = `designs/quiet_${rank}_${p.B}blade_D${Math.round(p.D)}_CCW.stl`;
  await writeFile(file, new Uint8Array(stlFromTriangles(paramMesh(p), `RotorLab quiet ${p.B}-blade D${Math.round(p.D)}`)));
  lines.push(`| ${rank} | ${p.B} | ${p.D.toFixed(0)} | ${(p.PD * p.D).toFixed(0)} (${p.PD.toFixed(2)}) | ${Math.round(e.rpm)} | ${e.power.toFixed(1)} | ${e.LA.toFixed(1)} | ${e.levels.map(v => v.toFixed(1)).join(' / ')} | ${(e.LA - base.LA).toFixed(1)} dB | ${file} |`);
}
const best = results.find(r => r.precise?.ok), p = best.params;
lines.push('', `## 1위 상세 (${p.B}엽)`, '', '| r/R | 반경 mm | 시위 mm | 피치각 ° |', '|---|---|---|---|');
for (const x of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 0.95])
  lines.push(`| ${x.toFixed(2)} | ${(x * p.D / 2).toFixed(1)} | ${(chordAt(p, x) * 1000).toFixed(1)} | ${(betaAt(p, x) * 180 / Math.PI).toFixed(1)} |`);
lines.push('', `단면: NACA 4자리형, 최대 캠버 ${(p.camber * 100).toFixed(1)}% (40% 위치), 두께 ${(p.tc * 100).toFixed(1)}%. 끝 비틀림 보정 ${p.washout.toFixed(1)}°.`,
  `호버 효율 FM ${best.precise.FM.toFixed(2)}, 끝 마하 ${best.precise.tipMach.toFixed(3)}, 실속 ${(best.precise.stall * 100).toFixed(0)}%.`, '',
  '## 출력과 시험', '- STL은 반시계(CCW) 회전용입니다. 시계(CW) 프로펠러 2개는 슬라이서에서 좌우 대칭(미러)으로 출력하세요.',
  '- 허브는 속이 찬 원통입니다. 모터 축 지름에 맞게 구멍을 뚫고, 출력 후 반드시 균형(밸런싱)을 맞추세요.',
  '- 모델 예측입니다. 추력 시험대(분석 → 실측 보정 ①)와 호버 녹음(②)으로 확인한 뒤 보정하세요.');
await writeFile('designs/README.md', lines.join('\n') + '\n');
console.log(lines.slice(5, 6 + rank + 1).join('\n'));
