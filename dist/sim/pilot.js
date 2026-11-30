// Manual piloting: WASD = forward/back/left/right, Arrow Up/Down = climb/descend, Arrow Left/Right = yaw.
// Loiter-style assist: releasing the sticks brakes to a hover. Physics is a point-mass airframe whose
// horizontal acceleration comes from tilt (g * tan(tilt)) and whose collective thrust holds the climb rate.
import { GEAR, ROTORS } from './world.js';
import { gravity as G } from './drive.mjs';
const ARM = 0.450 / (2 * Math.SQRT2);
const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export function createPilot(api) {
  const p = {
    on: false, armed: false, pos: [0, GEAR, 0], vel: [0, 0, 0], yaw: 0, yawRate: 0, tiltF: 0, tiltR: 0,
    thrust: 0, rpm: 0, motorRpm: [0, 0, 0, 0], keys: new Set(), stillT: 0, landedT: 0, liveT: 0, livePose: null, settledPose: null
  };
  const down = k => p.keys.has(k) ? 1 : 0;
  const typing = e => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox';
  addEventListener('keydown', e => {
    if (!p.on || typing(e) || !KEYS.has(e.code)) return;
    e.preventDefault(); p.keys.add(e.code); api.keys(p.keys);
  });
  addEventListener('keyup', e => { if (!KEYS.has(e.code)) return; p.keys.delete(e.code); if (p.on) api.keys(p.keys); });
  addEventListener('blur', () => { p.keys.clear(); api.keys(p.keys); });

  function enable(start) {
    Object.assign(p, { on: true, pos: [...start.pos], vel: [0, 0, 0], yaw: start.yaw || 0, yawRate: 0, tiltF: 0, tiltR: 0, armed: start.pos[1] > GEAR + 0.01, stillT: 0, landedT: 0, liveT: 0, livePose: null, thrust: 0, rpm: 0 });
    p.settledPose = { x: p.pos[0], y: p.pos[1], z: p.pos[2], yaw: p.yaw };
    p.keys.clear();
    document.activeElement?.blur?.();
  }
  function disable() { p.on = false; p.keys.clear(); api.keys(p.keys); }

  function step(dt) {
    if (!p.on) return;
    const S = api.S, e = S.env, out = !!e.outdoor, R = api.radius();
    const tiltMax = out ? 0.35 : 0.22, vmax = out ? 8 : 2.2, climbMax = out ? 2.5 : 0.9, yawMax = 1.6;
    const f = down('KeyW') - down('KeyS'), r = down('KeyD') - down('KeyA'), u = down('ArrowUp') - down('ArrowDown'), yi = down('ArrowLeft') - down('ArrowRight');
    if (!p.armed && u > 0) { p.armed = true; p.landedT = 0; }
    const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const fwd = [-sy, 0, -cy], right = [cy, 0, -sy];
    const onGround = p.pos[1] <= GEAR + 0.003;
    const airborne = p.armed && (!onGround || u > 0);
    const vF = p.vel[0] * fwd[0] + p.vel[2] * fwd[2], vR = p.vel[0] * right[0] + p.vel[2] * right[2];
    const clampT = v => Math.max(-tiltMax, Math.min(tiltMax, v));
    const tF = !airborne ? 0 : f ? f * tiltMax : clampT(-0.3 * vF), tR = !airborne ? 0 : r ? r * tiltMax : clampT(-0.3 * vR);
    const lag = Math.min(1, dt / 0.18);
    p.tiltF += (tF - p.tiltF) * lag; p.tiltR += (tR - p.tiltR) * lag;
    const tilt = Math.hypot(p.tiltF, p.tiltR);
    const azGoal = Math.max(-6, Math.min(4, 3 * (u * climbMax - p.vel[1])));
    let required = p.armed ? Math.max(0, S.mass * (G + azGoal) / Math.cos(tilt)) : 0;
    if (p.armed && onGround && u <= 0) {
      p.landedT += dt;
      required = Math.min(required, S.mass * G * .3);
      if (p.landedT > 1.2) { p.armed = false; required = 0; }
    } else p.landedT = 0;
    const drive = api.drivePoint(required / 4);
    p.thrust = drive.thrust * 4;
    p.rpm = drive.rpm;
    // X mixer: attitude/yaw demands become per-motor speed differences (what makes manoeuvres audible).
    const rollErr = tR - p.tiltR, pitchErr = tF - p.tiltF, yawErr = yi * yawMax - p.yawRate, dir = api.direction?.() ?? 1;
    p.motorRpm = ROTORS.map(([x, z, mir]) => {
      const spin = (mir ? -1 : 1) * dir;
      const d = -x * rollErr * 0.9 + z * pitchErr * 0.9 - spin * (yawErr * 0.06 + p.yawRate * 0.015);
      return p.rpm * (1 + Math.max(-0.2, Math.min(0.2, d)));
    });
    const vertical = p.thrust / S.mass * Math.cos(tilt);
    p.vel[1] += (vertical - G) * dt;
    const k = G * Math.tan(tiltMax) / vmax;
    const move = !onGround || vertical > G;
    const aF = move ? vertical * Math.tan(p.tiltF) : 0;
    const aR = move ? vertical * Math.tan(p.tiltR) : 0;
    p.vel[0] += (aF * fwd[0] + aR * right[0] - k * p.vel[0]) * dt;
    p.vel[2] += (aF * fwd[2] + aR * right[2] - k * p.vel[2]) * dt;
    p.yawRate += (yi * yawMax - p.yawRate) * Math.min(1, dt / 0.15);
    p.yaw += p.yawRate * dt;
    for (let i = 0; i < 3; i++) p.pos[i] += p.vel[i] * dt;
    // Bounds (walls / flight area), ceiling or altitude limit, ground.
    const reach = ARM * Math.SQRT2 + R + 0.05; // rotor hubs reach 225 mm from centre at 45° heading
    const box = [[reach, e.width - reach], [GEAR, out ? e.height - 0.15 : e.height - 0.15], [reach, e.length - reach]];
    for (let i = 0; i < 3; i++) {
      if (p.pos[i] < box[i][0]) { p.pos[i] = box[i][0]; if (p.vel[i] < 0) p.vel[i] = 0; }
      if (p.pos[i] > box[i][1]) { p.pos[i] = box[i][1]; if (p.vel[i] > 0) p.vel[i] = 0; }
    }
    // Microphone stand: keep the rotors clear of the capsule and pole.
    const dx = p.pos[0] - e.mx, dz = p.pos[2] - e.mz, dh = Math.hypot(dx, dz), clear = 0.45;
    if (dh < clear && p.pos[1] < e.my + 0.35) {
      const nx = dh > 1e-6 ? dx / dh : 1, nz = dh > 1e-6 ? dz / dh : 0;
      p.pos[0] = e.mx + nx * clear; p.pos[2] = e.mz + nz * clear;
      const vin = p.vel[0] * nx + p.vel[2] * nz; if (vin < 0) { p.vel[0] -= vin * nx; p.vel[2] -= vin * nz; }
    }
    const landed = p.pos[1] <= GEAR + 0.003;
    if (landed) { p.vel[0] *= Math.exp(-dt * 10); p.vel[2] *= Math.exp(-dt * 10); }
    // Settle detection -> precise recompute at the new pose.
    const speed = Math.hypot(...p.vel), idle = !f && !r && !u && !yi;
    p.stillT = idle && speed < 0.06 && Math.abs(p.yawRate) < 0.02 ? p.stillT + dt : 0;
    const sp = p.settledPose, moved = !sp || Math.hypot(p.pos[0] - sp.x, p.pos[1] - sp.y, p.pos[2] - sp.z) > 0.05 || Math.abs(p.yaw - sp.yaw) > 0.035;
    if (p.stillT > 0.9 && moved && p.armed && !landed) { p.settledPose = { x: p.pos[0], y: p.pos[1], z: p.pos[2], yaw: p.yaw }; api.settle(p.settledPose); }
    // Throttled fast re-prediction while moving.
    p.liveT += dt;
    const lp = p.livePose, changed = !lp || Math.hypot(p.pos[0] - lp.x, p.pos[1] - lp.y, p.pos[2] - lp.z) > 0.03 || Math.abs(p.yaw - lp.yaw) > 0.03;
    if (p.armed && !landed && changed && p.liveT > 0.3 && api.live({ x: p.pos[0], y: p.pos[1], z: p.pos[2], yaw: p.yaw })) { p.liveT = 0; p.livePose = { x: p.pos[0], y: p.pos[1], z: p.pos[2], yaw: p.yaw }; }
  }

  return {
    state: p, enable, disable, step,
    get on() { return p.on; },
    get sounding() { return p.on && p.armed && p.rpm > 0; },
    attitude() { return { pitch: -p.tiltF, roll: -p.tiltR, yaw: p.yaw }; },
    radialSpeedTo(mic) { const d = [mic[0] - p.pos[0], mic[1] - p.pos[1], mic[2] - p.pos[2]], n = Math.hypot(...d) || 1; return (p.vel[0] * d[0] + p.vel[1] * d[1] + p.vel[2] * d[2]) / n; }
  };
}
