// Propeller file decoding + the IndexedDB store shared with the detailed lab page.
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { unzipSync, strFromU8 } from 'three/addons/libs/fflate.module.js';
import { prepareModel, modelDimensions } from '../model.js';

export function decodeFile(buffer, format) {
  if (format === 'stl') {
    const geometry = new STLLoader().parse(buffer);
    if (!geometry.getAttribute('position')?.count) throw Error('STL 메시가 비어 있습니다.');
    return new THREE.Group().add(new THREE.Mesh(geometry));
  }
  const zip = unzipSync(new Uint8Array(buffer)), names = Object.keys(zip);
  const name = names.find(n => /^3d\/3dmodel\.model$/i.test(n)) ?? names.find(n => /\.model$/i.test(n));
  const xml = name ? new DOMParser().parseFromString(strFromU8(zip[name]), 'application/xml') : null;
  const unit = xml?.documentElement?.getAttribute('unit') || 'millimeter';
  const scale = { micron: .001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }[unit];
  if (!scale) throw Error('지원하지 않는 3MF 길이 단위입니다.');
  const source = new ThreeMFLoader().parse(buffer);
  source.scale.multiplyScalar(scale); source.updateMatrixWorld(true);
  return source;
}

export async function modelFromBuffer(buffer, name, format, extra = {}) {
  const source = decodeFile(buffer, format);
  let vertices = 0;
  source.traverse(o => { if (o.isMesh) vertices += o.geometry.getAttribute('position')?.count || 0; });
  if (!vertices) throw Error('표시할 메시가 없습니다.');
  if (vertices > 2500000) throw Error('메시가 너무 큽니다. 250만 정점 이하로 내보내 주세요.');
  const axis = extra.axis || modelDimensions(source).axis;
  const prepared = prepareModel(source, axis, 254);
  prepared.object.traverse(o => { if (o.isMesh) o.material.dispose(); });
  const raw = prepared.sourceDiameter, diameter = extra.diameter || (raw >= 20 && raw <= 2000 ? Math.round(raw * 10) / 10 : 254);
  return { name, format, source, axis, diameter, buffer, ...extra, axis, diameter };
}

let db;
function open() {
  if (db !== undefined) return Promise.resolve(db);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open('rotor-lab-files', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('models', { keyPath: 'id' });
      req.onsuccess = () => { db = req.result; resolve(db); };
      req.onerror = () => { db = null; resolve(null); };
    } catch { db = null; resolve(null); }
  });
}
export async function storedModels() {
  const d = await open(); if (!d) return [];
  const records = await new Promise(resolve => { try { const r = d.transaction('models').objectStore('models').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => resolve([]); } catch { resolve([]); } });
  const out = [];
  for (const m of records) { try { out.push({ ...m, source: decodeFile(m.buffer, m.format), type: 'upload' }); } catch { /* skip unreadable */ } }
  return out;
}
export async function storeModel(m) {
  const d = await open(); if (!d) return;
  const { source, ...record } = m;
  await new Promise(resolve => { try { const tx = d.transaction('models', 'readwrite'); tx.objectStore('models').put({ blades: 2, selected: false, color: '#9fbce1', unit: '', ...record, type: 'upload' }); tx.oncomplete = tx.onerror = () => resolve(); } catch { resolve(); } });
}
export async function deleteModel(id) {
  const d = await open(); if (!d) return;
  try { d.transaction('models', 'readwrite').objectStore('models').delete(id); } catch { }
}
