import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { prepareModel, modelDimensions } from '../dist/model.js';
import { triangleSoup } from '../dist/engine/mesh.mjs';
import { sliceMesh, sections, tipStyle } from '../dist/engine/geometry.mjs';
import { nativeDirection } from '../dist/engine/bem.mjs';
import { air as makeAir } from '../dist/engine/atmosphere.mjs';
import { evaluate } from '../dist/engine/optimize.mjs';

const air = makeAir(20, 101325, 50);
const R = 0.127;
const ctx = { air, mass: 1.4, rpmLimit: 920 * 3 * 3.7 * 0.82, opts: { motor: { pairs: 7, LwA: 55 } } };
for (const name of ['F450_01_Open_2Blade_CCW', 'F450_02_Toroidal_2Loop_CCW', 'F450_05_Toroidal_WiderGap_CCW']) {
  const buf = await readFile(new URL(`../hover/${name}.stl`, import.meta.url));
  const geom = new STLLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const src = new THREE.Group().add(new THREE.Mesh(geom));
  const sliced = sliceMesh(triangleSoup(prepareModel(src, modelDimensions(src).axis, 254).object), R, 28);
  const direction = nativeDirection(d => sections(sliced, d), air, R);
  const stations = sections(sliced, direction);
  const result = evaluate(stations, { R, direction, tip: tipStyle(stations) }, ctx, false);
  console.log(JSON.stringify({ name, ...result }));
}
