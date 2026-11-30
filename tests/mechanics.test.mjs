import test from 'node:test';
import assert from 'node:assert/strict';
import {metrics,nextAngle,csvCell} from '../dist/mechanics.mjs';
test('known rotor: 6000 RPM, 254 mm diameter, two blades',()=>{const m=metrics(6000,254,2);assert.equal(m.hz,100);assert.equal(m.bpf,200);assert.ok(Math.abs(m.tipSpeed-79.7964534)<1e-6);assert.ok(Math.abs(m.density-1.2041)<.001);});
test('playback changes visual angle without changing physical values',()=>{assert.ok(Math.abs(nextAngle(0,3000,.25,.02)-Math.PI/2)<1e-10);assert.ok(Math.abs(nextAngle(0,3000,.25,.02,-1)-3*Math.PI/2)<1e-10);assert.equal(metrics(3000,254,2).bpf,100);});
test('zero RPM produces zero rotation and tip speed',()=>{const m=metrics(0,254,2);assert.equal(m.tipSpeed,0);assert.equal(m.bpf,0);assert.ok(Math.abs(nextAngle(.7,0,1)-.7)<1e-12);});
test('CSV strings preserve names without broken quoting',()=>{assert.equal(csvCell('prop,"A"'), '"prop,""A"""');});
