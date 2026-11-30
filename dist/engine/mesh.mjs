// Flatten a prepared (Y-axis, mm-scaled) Three.js object into a metre triangle soup.
import { Vector3 } from 'three';
export function triangleSoup(object) {
  object.updateMatrixWorld(true);
  let count = 0;
  object.traverse(o => { if (o.isMesh) { const p = o.geometry.attributes.position; count += o.geometry.index ? o.geometry.index.count : p.count; } });
  const data = new Float32Array(count * 3), v = new Vector3();
  let at = 0;
  object.traverse(o => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position, index = o.geometry.index, n = index ? index.count : p.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(p, index ? index.getX(i) : i).applyMatrix4(o.matrixWorld);
      data[at++] = v.x * 0.001; data[at++] = v.y * 0.001; data[at++] = v.z * 0.001;
    }
  });
  return data;
}
