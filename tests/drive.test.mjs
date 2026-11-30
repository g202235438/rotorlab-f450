import test from 'node:test';
import assert from 'node:assert/strict';
import { createPilot } from '../dist/sim/pilot.js';
import { GEAR } from '../dist/sim/world.js';
import { checkRotorSpacing, drivePoint, gravity } from '../dist/sim/drive.mjs';
import { verticalStep } from '../dist/quad.mjs';

const curve = [{rpm:1000,thrust:.2},{rpm:4000,thrust:3.2},{rpm:8000,thrust:12.8}];

test('thrust curve interpolation obeys measured RPM cap and never commands negative RPM', () => {
  assert.deepEqual(drivePoint(curve, 0), {rpm:0,thrust:0});
  assert.deepEqual(drivePoint(curve, 1.7), {rpm:2500,thrust:1.7});
  assert.deepEqual(drivePoint(curve, 10, 4000), {rpm:4000,thrust:3.2});
  assert.deepEqual(drivePoint(curve, Infinity, 5000), {rpm:5000,thrust:5.6000000000000005});
  assert.ok(drivePoint(curve,.01).rpm > 0);
  assert.doesNotThrow(() => checkRotorSpacing(.254));
  assert.throws(() => checkRotorSpacing(.320), /겹칩니다/);
});

test('manual and automatic flight stay grounded when available thrust is below weight', () => {
  globalThis.addEventListener = () => {};
  globalThis.document = {};
  const S = {mass:1.4,env:{width:6,length:5,height:3,mx:1,my:1.5,mz:1}};
  for (const limit of [0, 4000, 8000]) {
    const pilot = createPilot({S,radius:()=>.127,drivePoint:request=>drivePoint(curve,request,limit),keys(){},settle(){},live(){return false;}});
    pilot.enable({pos:[3,GEAR,2.5],yaw:0});
    pilot.state.keys.add('ArrowUp');
    let automatic = {height:0,speed:0};
    for (let i=0;i<100;i++) {
      pilot.step(.02);
      automatic = verticalStep(automatic,1.5,S.mass,.02,request=>4*drivePoint(curve,request/4,limit).thrust);
    }
    if (limit<=4000) {
      assert.ok(pilot.state.thrust < S.mass*gravity);
      assert.equal(pilot.state.pos[1],GEAR);
      assert.equal(automatic.height,0);
    } else {
      assert.ok(pilot.state.pos[1]>GEAR+.5);
      assert.ok(automatic.height>.5);
    }
  }
});
