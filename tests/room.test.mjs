import assert from 'node:assert/strict';
import test from 'node:test';
import {absorption,faces,roomPaths,pathGain} from '../dist/room.mjs';
import {predict} from '../dist/acoustics.mjs';
const env={width:6,height:3,length:5,sx:2,sy:1,sz:2,mx:3,my:1,mz:2,order:3,rpm:3000,temperature:20,pressure:101325,direction:1,...Object.fromEntries(faces.map(([k])=>[k,'wood']))};
test('image shells and asymmetric receiver reflections',()=>{
 const rays=roomPaths(env);
 assert.deepEqual([0,1,2,3].map(i=>rays.filter(r=>r.n===i).length),[1,6,18,38]);
 assert.deepEqual(rays[0].delta,[1,0,0]);
 assert.deepEqual(rays.find(r=>r.n===1&&r.hits[0]).delta,[-5,0,0]);
 assert.deepEqual(rays.find(r=>r.n===1&&r.hits[1]).delta,[7,0,0]);
 assert.equal(roomPaths({...env,order:4}).length,129);
 assert.throws(()=>roomPaths({...env,mx:6}));assert.throws(()=>roomPaths({...env,sx:.1},.12));
});
test('octave interpolation and repeated face loss',()=>{
 assert.equal(absorption('carpet',100),.07);
 assert.ok(Math.abs(absorption('carpet',125*Math.sqrt(2))-.19)<1e-10);
 assert.ok(Math.abs(pathGain([2,1],[.5,.2])-.05)<1e-10);
});
test('direct reference invariant to room and follows spherical spreading',()=>{
 const cell=[{r:.09,y:0,real:[.001,.002,.003],imag:[0,0,0]}],model={diameter:254,blades:2};
 const direct=predict(cell,model,{...env,order:0})[0];
 const reflected=predict(cell,model,env)[0];
 const farther=predict(cell,model,{...env,order:0,mx:4})[0];
 assert.equal(direct.rms,direct.direct);
 assert.equal(direct.rms,reflected.direct);
 assert.notEqual(direct.rms,reflected.rms);
 assert.ok(Math.abs(direct.rms/farther.rms-2)<1e-10);
 assert.ok(predict(cell,model,{...env,rpm:0}).every(t=>t.rms===0));
});


test('last reflection shell leaves the previous-order pressure available',()=>{
 const cell=[{r:.09,y:0,real:[.001,.002,.003],imag:[0,0,0]}],model={diameter:254,blades:2};
 const upper=predict(cell,model,env);
 const lower=predict(cell,model,{...env,order:2});
 for(let i=0;i<upper.length;i++)assert.ok(Math.abs(upper[i].previous-lower[i].rms)<1e-12);
});
