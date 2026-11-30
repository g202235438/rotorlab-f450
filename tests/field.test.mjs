import test from 'node:test';
import assert from 'node:assert/strict';
import {candidateMass, micOffsets, positionLeaders} from '../dist/sim/field.mjs';

test('hover uses installed weight or a four-prop mass difference in kg', () => {
  assert.equal(candidateMass(1.4,40,60,null,false),1.42);
  assert.equal(candidateMass(1.4,null,null,1.41,false),1.41);
  assert.equal(candidateMass(1.4,null,null,null,true),1.4);
  assert.throws(()=>candidateMass(1.4,40,null,null,false));
});
test('observer comparison keeps points indoors and ranks them independently', () => {
  assert.deepEqual(micOffsets({width:6,mx:3},true),[0,-.1,.1]);
  assert.throws(()=>micOffsets({width:6,mx:.05},true));
  assert.deepEqual(positionLeaders([{name:'A',levels:[50,51,50]}, {name:'B',levels:[52,49,50.02]}]),['A','B','A / B']);
});
