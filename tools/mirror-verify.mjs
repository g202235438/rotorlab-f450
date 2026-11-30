// Creates CW (mirrored) copies of designs/*_CCW.stl and verifies every STL through the same
// load path the simulator uses (auto axis, centring, slicing, rotation-direction detection, BEM hover).
import { readFile, writeFile, readdir } from 'node:fs/promises';
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { prepareModel, modelDimensions } from '../dist/model.js';
import { triangleSoup } from '../dist/engine/mesh.mjs';
import { sliceMesh, sections, tipStyle } from '../dist/engine/geometry.mjs';
import { hoverRpm, nativeDirection } from '../dist/engine/bem.mjs';
import { air as makeAir } from '../dist/engine/atmosphere.mjs';

const air = makeAir(20, 101325, 50);
function mirrorStl(buf) { // z -> -z, swap two vertices to keep outward normals
  const v = new DataView(buf.slice(0)), n = v.getUint32(80, true);
  for (let i = 0; i < n; i++) {
    const o = 84 + 50 * i;
    v.setFloat32(o + 8, -v.getFloat32(o + 8, true), true);
    for (let k = 0; k < 3; k++) v.setFloat32(o + 12 + 12 * k + 8, -v.getFloat32(o + 12 + 12 * k + 8, true), true); // vertex k, z
    for (let c = 0; c < 3; c++) { const a = o + 24 + 4 * c, b = o + 36 + 4 * c, t = v.getFloat32(a, true); v.setFloat32(a, v.getFloat32(b, true), true); v.setFloat32(b, t, true); }
  }
  return v.buffer;
}
for (const f of (await readdir('designs')).filter(f => f.endsWith('_CCW.stl'))) {
  const raw = await readFile('designs/' + f), ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  await writeFile('designs/' + f.replace('_CCW', '_CW'), new Uint8Array(mirrorStl(ab)));
}
for (const f of (await readdir('designs')).filter(f => f.endsWith('.stl')).sort()) {
  const raw = await readFile('designs/' + f), g = new STLLoader().parse(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  g.computeBoundingBox(); const bb = g.boundingBox, size = bb.getSize(new THREE.Vector3());
  const pos = g.attributes.position; let vol = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) { a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2); vol += a.dot(b.clone().cross(c)) / 6; }
  const src = new THREE.Group().add(new THREE.Mesh(g)), { axis } = modelDimensions(src), prep = prepareModel(src, axis, 254), R = prep.sourceDiameter / 2000;
  const sl = sliceMesh(triangleSoup(prepareModel(src, axis, prep.sourceDiameter).object), R, 28);
  const dir = nativeDirection(d => sections(sl, d), air, R), st = sections(sl, dir), mid = st[Math.floor(st.length * .55)].elements.length;
  const h = hoverRpm(st, 1.4 * 9.80665 / 4, air, { R, tip: tipStyle(st), height: 1.5 });
  console.log(`${f.padEnd(34)} ${dir > 0 ? 'CCW' : 'CW '}  축 ${axis}  지름 ${prep.sourceDiameter.toFixed(1)} mm  높이 ${size.y.toFixed(1)} mm  날개 ${mid}  끝 ${tipStyle(st)}  부피 ${(vol / 1000).toFixed(1)} cm³  삼각형 ${pos.count / 3}  호버 ${Math.round(h.rpm)} RPM`);
}
