import {mkdir,copyFile,readFile} from 'node:fs/promises';
import path from 'node:path';
const base='node_modules/three';
const files=['build/three.module.js','build/three.core.js','examples/jsm/controls/OrbitControls.js','examples/jsm/loaders/STLLoader.js','examples/jsm/loaders/3MFLoader.js','examples/jsm/libs/fflate.module.js','examples/jsm/utils/BufferGeometryUtils.js','examples/jsm/environments/RoomEnvironment.js','examples/jsm/geometries/RoundedBoxGeometry.js'];
for(const f of files){const dest=path.join('dist/vendor/three',f);await mkdir(path.dirname(dest),{recursive:true});await copyFile(path.join(base,f),dest);}
await copyFile(path.join(base,'LICENSE'),'dist/vendor/three/LICENSE');
for(const f of ['index.html','lab.html','sim/sim.js','sim/world.js','sim/sim.css','engine/worker.mjs','app.js','model.js','mechanics.mjs','style.css']) await readFile(path.join('dist',f));
console.log('Static build ready: dist/ (Three.js bundled locally)');

