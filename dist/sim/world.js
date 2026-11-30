// Three.js world: cutaway room, F450 airframe, test stand, microphone, effects.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { prepareModel, addTestStand } from '../model.js';

const ARM = 0.450 / (2 * Math.SQRT2);
export const ROTORS = [[1, -1, 0], [-1, 1, 0], [-1, -1, 1], [1, 1, 1]]; // must match engine/scene.mjs
export const GEAR = 0.17; // rotor plane height when standing on the floor

function canvasTexture(draw, size = 256) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function noise(ctx, s, base, amp, n = 5000) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < n; i++) { const v = (Math.random() - .5) * amp; ctx.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`; ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2); }
}
const TEX = {};
function materialLook(key) {
  if (TEX[key]) return TEX[key];
  const make = {
    plaster: () => ({ map: canvasTexture((c, s) => noise(c, s, '#e7e3da', .05)), color: 0xffffff, roughness: .95, tile: 1.5 }),
    concrete: () => ({ map: canvasTexture((c, s) => { noise(c, s, '#a3a39c', .16, 9000); }), color: 0xffffff, roughness: .9, tile: 1.2 }),
    wood: () => ({ map: canvasTexture((c, s) => {
      for (let i = 0; i < 8; i++) { const h = 24 + Math.random() * 10, l = 38 + Math.random() * 10; c.fillStyle = `hsl(${h},45%,${l}%)`; c.fillRect(0, i * s / 8, s, s / 8); c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(0, i * s / 8, s, 1.5); c.fillRect(((i * 97) % 8) * s / 8, i * s / 8, 1.5, s / 8); }
      for (let i = 0; i < 1200; i++) { c.fillStyle = 'rgba(60,30,10,.08)'; c.fillRect(Math.random() * s, Math.random() * s, 18 + Math.random() * 30, 1); }
    }), color: 0xffffff, roughness: .55, tile: 1.6 }),
    carpet: () => ({ map: canvasTexture((c, s) => noise(c, s, '#4d5a6b', .22, 16000)), color: 0xffffff, roughness: 1, tile: .8 }),
    glass: () => ({ color: 0xb9dcea, roughness: .05, metalness: .1, transparent: true, opacity: .22, tile: 1 }),
    curtain: () => ({ map: canvasTexture((c, s) => { const g = c.createLinearGradient(0, 0, s, 0); for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, i % 2 ? '#6e2f33' : '#8d4549'); c.fillStyle = g; c.fillRect(0, 0, s, s); }), color: 0xffffff, roughness: .95, tile: 1 })
  }[key] || (() => ({ color: 0xdddddd, roughness: .9, tile: 1 }));
  return (TEX[key] = make());
}

// Free GPU resources of a subtree (geometry + materials; shared textures are left alone).
function disposeTree(root, keep = new Set()) {
  root.traverse(o => {
    if (o.geometry && !keep.has(o.geometry)) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) if (!keep.has(m)) m.dispose();
  });
}

export function createWorld(canvas, { onMicMove, onDroneMove } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a1016);
  if (/[?&]debug\b/.test(location.search)) window.__rotorlab = { renderer, scene, THREE };
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    const note = document.createElement('div');
    note.className = 'gl-lost'; note.textContent = '그래픽 장치가 초기화되었습니다. 화면을 다시 불러오는 중…';
    document.body.append(note);
    setTimeout(() => location.reload(), 1500);
  });
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(42, 1, 0.03, 150);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = .08; controls.maxPolarAngle = Math.PI * .495; controls.minDistance = .25; controls.maxDistance = 30;

  const hemi = new THREE.HemisphereLight(0xdfeeff, 0x2a2420, 0.9); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3e2, 2.2);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  // Ground plane outside the room for context.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x0d151c, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.03; ground.receiveShadow = true; scene.add(ground);
  const grid = new THREE.GridHelper(200, 200, 0x1b2a36, 0x131e27); grid.position.y = -0.02; scene.add(grid);

  // ---------- Outdoor field ----------
  const outdoor = new THREE.Group(); outdoor.visible = false; scene.add(outdoor);
  const grassTex = canvasTexture((c, s) => {
    c.fillStyle = '#4f7a35'; c.fillRect(0, 0, s, s);
    for (let i = 0; i < 9000; i++) {
      const h = 80 + Math.random() * 30, l = 22 + Math.random() * 20;
      c.strokeStyle = `hsla(${h},45%,${l}%,.55)`; c.lineWidth = 1;
      const x = Math.random() * s, y = Math.random() * s; c.beginPath(); c.moveTo(x, y); c.lineTo(x + (Math.random() - .5) * 3, y - 3 - Math.random() * 5); c.stroke();
    }
  }, 512);
  grassTex.repeat.set(400, 400);
  const field = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
  field.rotation.x = -Math.PI / 2; field.receiveShadow = true; outdoor.add(field);
  const stripeTex = canvasTexture((c, s) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.06)'; c.fillRect(i * s / 8, 0, s / 8, s); } }, 256);
  const stripes = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: stripeTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  stripes.rotation.x = -Math.PI / 2; stripes.position.y = 0.01; stripes.renderOrder = 1; outdoor.add(stripes);
  const boundary = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, z]) => new THREE.Vector3(x, 0.012, z))), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .55 }));
  outdoor.add(boundary);
  const skyGeo = new THREE.SphereGeometry(500, 32, 16), skyCol = [], cTop = new THREE.Color(0x3f7fd0), cHor = new THREE.Color(0xd6e8f5), cBot = new THREE.Color(0x9fb6a0);
  for (let i = 0; i < skyGeo.attributes.position.count; i++) { const y = skyGeo.attributes.position.getY(i) / 500, c = y > 0 ? cHor.clone().lerp(cTop, Math.pow(y, .55)) : cHor.clone().lerp(cBot, Math.min(1, -y * 4)); skyCol.push(c.r, c.g, c.b); }
  skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(skyCol, 3));
  const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })); sky.renderOrder = -1; sky.frustumCulled = false;
  outdoor.add(sky);
  const trees = new THREE.Group(); outdoor.add(trees);
  {
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const trunkM = new THREE.MeshStandardMaterial({ color: 0x5b4330, roughness: .9 }), leafA = new THREE.MeshStandardMaterial({ color: 0x2f5d2a, roughness: .9 }), leafB = new THREE.MeshStandardMaterial({ color: 0x3d6f2e, roughness: .9 });
    for (let i = 0; i < 46; i++) {
      const a = rnd() * Math.PI * 2, r = 42 + rnd() * 70, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 5 + rnd() * 7, t = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(.18, .28, h * .45, 8), trunkM); trunk.position.y = h * .22; t.add(trunk);
      if (rnd() < .5) { for (let k = 0; k < 3; k++) { const cone = new THREE.Mesh(new THREE.ConeGeometry(h * (.32 - k * .07), h * .42, 10), leafA); cone.position.y = h * (.45 + k * .18); t.add(cone); } }
      else { const ball = new THREE.Mesh(new THREE.SphereGeometry(h * .33, 12, 10), leafB); ball.position.y = h * .7; ball.scale.y = .85; t.add(ball); }
      t.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
      t.position.set(x, 0, z); trees.add(t);
    }
  }
  const fog = new THREE.Fog(0xd6e8f5, 70, 420);
  const bgIndoor = new THREE.Color(0x0a1016);

  // ---------- Room ----------
  const room = new THREE.Group(); scene.add(room);
  const walls = {};
  for (const key of ['left', 'right', 'floor', 'ceiling', 'front', 'back']) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ side: THREE.FrontSide }));
    m.receiveShadow = true; m.castShadow = key !== 'floor' && key !== 'ceiling' ? false : false;
    room.add(m); walls[key] = m;
  }
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0x3ee0c0, transparent: true, opacity: .35 }));
  room.add(outline);
  const decor = new THREE.Group(); room.add(decor);
  const lights = new THREE.Group(); room.add(lights);
  let dims = { width: 6, length: 5, height: 3 };

  let roomKey = '';
  function setRoom(env) {
    const key = JSON.stringify([env.width, env.length, env.height, !!env.outdoor, env.left, env.right, env.floor, env.ceiling, env.front, env.back]);
    if (key === roomKey) return;
    roomKey = key;
    dims = { width: env.width, length: env.length, height: env.height };
    const { width: W, length: L, height: H } = dims;
    const out = !!env.outdoor; st.outdoor = out;
    room.visible = !out; ground.visible = grid.visible = !out; outdoor.visible = out;
    scene.fog = out ? fog : null; scene.background = out ? null : bgIndoor;
    hemi.intensity = out ? 1.6 : 0.9; sun.intensity = out ? 3.2 : 2.2; scene.environmentIntensity = out ? 0.8 : 0.55;
    controls.maxDistance = out ? 160 : 30;
    camera.near = out ? 0.08 : 0.03; camera.far = out ? 1200 : 150; camera.updateProjectionMatrix();
    stripes.scale.set(W, L, 1); stripes.position.set(W / 2, 0.01, L / 2); stripeTex.repeat.set(W / 16, 1);
    boundary.scale.set(W, 1, L);
    trees.position.set(W / 2, 0, L / 2); sky.position.set(W / 2, 0, L / 2);
    heat.mesh.scale.set(W, L, 1); heat.mesh.position.set(W / 2, heat.mesh.position.y, L / 2);
    if (out) return;
    const place = (m, w, h, pos, rot) => { m.scale.set(w, h, 1); m.position.set(...pos); m.rotation.set(...rot); };
    place(walls.floor, W, L, [W / 2, 0, L / 2], [-Math.PI / 2, 0, 0]);
    place(walls.ceiling, W, L, [W / 2, H, L / 2], [Math.PI / 2, 0, 0]);
    place(walls.left, L, H, [0, H / 2, L / 2], [0, Math.PI / 2, 0]);
    place(walls.right, L, H, [W, H / 2, L / 2], [0, -Math.PI / 2, 0]);
    place(walls.front, W, H, [W / 2, H / 2, 0], [0, 0, 0]);
    place(walls.back, W, H, [W / 2, H / 2, L], [0, Math.PI, 0]);
    outline.scale.set(W, H, L); outline.position.set(W / 2, H / 2, L / 2);
    for (const [key, m] of Object.entries(walls)) {
      const look = materialLook(env[key] || 'plaster');
      const mat = m.material;
      mat.map?.dispose();
      mat.map = look.map ? look.map.clone() : null;
      if (mat.map) { mat.map.needsUpdate = true; mat.map.repeat.set(m.scale.x / look.tile, m.scale.y / look.tile); }
      mat.color.set(look.color); mat.roughness = look.roughness; mat.metalness = look.metalness || 0;
      mat.transparent = !!look.transparent; mat.opacity = look.opacity ?? 1; mat.depthWrite = !look.transparent;
      mat.needsUpdate = true;
    }
    // Decor: whiteboard on the front wall, door on the right wall, ceiling light panels.
    disposeTree(decor); disposeTree(lights); decor.clear(); lights.clear();
    if (W > 2.2 && H > 2.2) {
      const board = new THREE.Mesh(new RoundedBoxGeometry(Math.min(2.4, W * .45), .95, .02, 2, .006), new THREE.MeshStandardMaterial({ color: 0xf4f6f7, roughness: .25 }));
      board.position.set(W / 2, 1.45, 0.015); board.userData.face = 'front'; decor.add(board);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(Math.min(2.4, W * .45) + .04, .03, .05), new THREE.MeshStandardMaterial({ color: 0x8a949a, metalness: .6, roughness: .3 }));
      frame.position.set(W / 2, 0.96, 0.03); frame.userData.face = 'front'; decor.add(frame);
      const door = new THREE.Mesh(new THREE.BoxGeometry(.04, 2.05, .92), new THREE.MeshStandardMaterial({ color: 0x8b6a4a, roughness: .6 }));
      door.position.set(W - 0.02, 1.025, Math.min(L - .7, L * .82)); door.userData.face = 'right'; decor.add(door);
    }
    const nx = Math.max(1, Math.round(W / 2.2)), nz = Math.max(1, Math.round(L / 2.2));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(.6, .02, .6), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6e8, emissiveIntensity: 1.6 }));
      p.position.set(W * (i + .5) / nx, H - .011, L * (j + .5) / nz); lights.add(p);
    }
    sun.position.set(W * .3, H + 6, L * .2); sun.target.position.set(W / 2, 0, L / 2);
    const sc = sun.shadow.camera, ext = Math.max(W, L) * .8; sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = H + 20; sc.updateProjectionMatrix();
    heat.mesh.scale.set(W, L, 1); heat.mesh.position.set(W / 2, heat.mesh.position.y, L / 2);
  }

  // ---------- F450 airframe ----------
  const drone = new THREE.Group(); scene.add(drone);
  const mat = {
    plate: new THREE.MeshStandardMaterial({ color: 0x1d2b2c, roughness: .5, metalness: .2 }),
    plateTop: new THREE.MeshStandardMaterial({ color: 0xeaeef0, roughness: .45 }),
    red: new THREE.MeshStandardMaterial({ color: 0xc23a2e, roughness: .4 }),
    white: new THREE.MeshStandardMaterial({ color: 0xe8ecef, roughness: .4 }),
    motor: new THREE.MeshStandardMaterial({ color: 0x2a2f35, metalness: .85, roughness: .3 }),
    bell: new THREE.MeshStandardMaterial({ color: 0xb8c4cc, metalness: .95, roughness: .2 }),
    battery: new THREE.MeshStandardMaterial({ color: 0x2b3a47, roughness: .6 }),
    gear: new THREE.MeshStandardMaterial({ color: 0x15191c, roughness: .5 })
  };
  const cast = m => { m.castShadow = true; m.receiveShadow = true; return m; };
  const plateGeo = new RoundedBoxGeometry(.115, .0018, .115, 2, .01);
  const bottom = cast(new THREE.Mesh(plateGeo, mat.plate)); bottom.position.y = -0.048; bottom.rotation.y = Math.PI / 4; drone.add(bottom);
  const top = cast(new THREE.Mesh(plateGeo, mat.plateTop)); top.position.y = -0.022; top.rotation.y = Math.PI / 4; drone.add(top);
  const fc = cast(new THREE.Mesh(new RoundedBoxGeometry(.07, .02, .045, 2, .004), new THREE.MeshStandardMaterial({ color: 0x1f5fbf, roughness: .35 }))); fc.position.y = -0.01; drone.add(fc);
  const battery = cast(new THREE.Mesh(new RoundedBoxGeometry(.105, .028, .035, 2, .005), mat.battery)); battery.position.y = -0.068; drone.add(battery);
  const rotorGroups = [];
  for (const [x, z, mirrored] of ROTORS) {
    const arm = cast(new THREE.Mesh(new THREE.BoxGeometry(.024, .022, ARM * Math.SQRT2 - .02), z < 0 ? mat.red : mat.white));
    arm.position.set(x * ARM / 2, -0.035, z * ARM / 2); arm.rotation.y = Math.atan2(x, z); drone.add(arm);
    const base = cast(new THREE.Mesh(new THREE.CylinderGeometry(.0145, .0145, .016, 32), mat.motor)); base.position.set(x * ARM, -0.016, z * ARM); drone.add(base);
    const bell = cast(new THREE.Mesh(new THREE.CylinderGeometry(.014, .014, .012, 32), mat.bell)); bell.position.set(x * ARM, -0.002, z * ARM); drone.add(bell);
    const led = new THREE.Mesh(new THREE.SphereGeometry(.005, 12, 8), new THREE.MeshStandardMaterial({ color: 0, emissive: z < 0 ? 0x34ff8a : 0xff3b3b, emissiveIntensity: 3 }));
    led.position.set(x * ARM * .82, -0.05, z * ARM * .82); drone.add(led);
    const leg = cast(new THREE.Mesh(new THREE.CylinderGeometry(.004, .004, GEAR - .05, 8), mat.gear)); leg.position.set(x * .05, -(GEAR + .05) / 2, z * .05); drone.add(leg);
    const foot = cast(new THREE.Mesh(new THREE.SphereGeometry(.007, 10, 8), mat.gear)); foot.position.set(x * .05, -GEAR + .004, z * .05); drone.add(foot);
    const g = new THREE.Group(); g.position.set(x * ARM, 0.008, z * ARM); g.userData.mirror = !!mirrored; drone.add(g);
    rotorGroups.push(g);
  }
  // ---------- Bench stand ----------
  const bench = new THREE.Group(); scene.add(bench);
  const benchRotor = new THREE.Group(); bench.add(benchRotor);
  const standMm = new THREE.Group(); addTestStand(standMm); standMm.scale.setScalar(0.001); bench.add(standMm);
  const pole = cast(new THREE.Mesh(new THREE.CylinderGeometry(.03, .045, 1, 24), new THREE.MeshStandardMaterial({ color: 0x3a4a56, metalness: .7, roughness: .35 }))); bench.add(pole);

  // ---------- Prop blur discs ----------
  const blurTex = canvasTexture((c, s) => {
    const g = c.createRadialGradient(s / 2, s / 2, s * .06, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.2, 'rgba(210,230,240,.25)'); g.addColorStop(.85, 'rgba(210,230,240,.45)'); g.addColorStop(.97, 'rgba(255,255,255,.7)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, s, s);
  }, 256);
  const discs = [];
  function makeDisc(R) { const d = new THREE.Mesh(new THREE.CircleGeometry(R, 64), new THREE.MeshBasicMaterial({ map: blurTex, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide })); d.rotation.x = -Math.PI / 2; d.position.y = .004; d.renderOrder = 3; return d; }

  // ---------- Microphone ----------
  const mic = new THREE.Group(); scene.add(mic);
  const micMat = new THREE.MeshStandardMaterial({ color: 0x1a1f24, metalness: .6, roughness: .35 });
  const micHead = new THREE.Group(); mic.add(micHead);
  const body = cast(new THREE.Mesh(new THREE.CylinderGeometry(.0065, .0065, .16, 20), new THREE.MeshStandardMaterial({ color: 0xc5ced4, metalness: .9, roughness: .2 }))); body.rotation.x = Math.PI / 2; body.position.z = -.08; micHead.add(body);
  const foam = cast(new THREE.Mesh(new THREE.SphereGeometry(.035, 24, 18), new THREE.MeshStandardMaterial({ color: 0x23272b, roughness: 1 }))); micHead.add(foam);
  const micPole = cast(new THREE.Mesh(new THREE.CylinderGeometry(.008, .008, 1, 12), micMat)); mic.add(micPole);
  const legs = [0, 1, 2].map(i => { const l = cast(new THREE.Mesh(new THREE.CylinderGeometry(.006, .006, 1, 8), micMat)); l.userData.a = i * Math.PI * 2 / 3; mic.add(l); return l; });
  const micRing = new THREE.Mesh(new THREE.RingGeometry(.09, .105, 48), new THREE.MeshBasicMaterial({ color: 0xffb547, transparent: true, opacity: .8, depthWrite: false, side: THREE.DoubleSide })); micRing.rotation.x = -Math.PI / 2; micRing.position.y = .003; mic.add(micRing);

  // ---------- Effects: waves, paths, heatmap ----------
  const waves = []; const waveGroup = new THREE.Group(); scene.add(waveGroup);
  for (let i = 0; i < 10; i++) { const w = new THREE.Mesh(new THREE.TorusGeometry(1, .006, 6, 96), new THREE.MeshBasicMaterial({ color: 0x3ee0c0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })); w.rotation.x = Math.PI / 2; w.visible = false; w.renderOrder = 4; waveGroup.add(w); waves.push({ mesh: w, age: 99 }); }
  const paths = new THREE.Group(); scene.add(paths);
  const heat = { size: [1, 1] };
  heat.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, opacity: .62, depthWrite: false, side: THREE.DoubleSide }));
  heat.mesh.rotation.x = -Math.PI / 2; heat.mesh.visible = false; heat.mesh.renderOrder = 2; scene.add(heat.mesh);

  // ---------- State ----------
  const st = { mode: 'quad', hub: [3, 1.5, 2.5], height: 1.5, micPos: [3, 1.5, 1.5], rpm: 0, direction: 1, level: 60, wavesOn: true, pathsOn: false, playback: .025, R: .127, time: 0, spin: 0, camAnim: null, bob: 0 };

  function setProp(model, direction) {
    st.direction = direction; st.R = model.diameter / 2000;
    for (const g of [...rotorGroups, benchRotor]) { g.traverse(o => { if (o.isMesh) { o.material.dispose?.(); if (o.userData.own) o.geometry.dispose(); } }); g.clear(); }
    discs.length = 0;
    const make = (g, mirror) => {
      const { object } = prepareModel(model.source, model.axis, model.diameter, model.color || '#d8e2e6');
      object.traverse(o => { if (o.isMesh) { o.material.metalness = .15; o.material.roughness = .45; o.castShadow = true; } });
      const spin = new THREE.Group(); spin.add(object); spin.scale.setScalar(.001); if (mirror) spin.scale.z *= -1;
      spin.userData.mirror = mirror; g.add(spin);
      const d = makeDisc(st.R); d.userData.own = true; g.add(d); discs.push(d);
      return spin;
    };
    st.spinners = rotorGroups.map(g => make(g, g.userData.mirror));
    st.benchSpinner = make(benchRotor, false);
  }
  function layout() {
    const [x, , z] = st.hub;
    drone.visible = st.mode === 'quad'; bench.visible = st.mode === 'bench';
    drone.position.set(x, Math.max(GEAR, st.height), z);
    const hubY = st.hub[1];
    benchRotor.position.set(x, hubY + .004, z);
    standMm.position.set(x, hubY - .135, z);
    const poleH = Math.max(.05, hubY - .135);
    pole.scale.y = poleH; pole.position.set(x, poleH / 2, z);
    const [mx, my, mz] = st.micPos;
    mic.position.set(mx, 0, mz);
    micHead.position.set(0, my, 0);
    const target = new THREE.Vector3(x, st.mode === 'quad' ? drone.position.y : hubY, z);
    micHead.lookAt(target);
    micPole.scale.y = my - .03; micPole.position.y = (my - .03) / 2 + .0;
    const foot = Math.min(.35, my * .35);
    for (const l of legs) {
      const a = l.userData.a, s = new THREE.Vector3(Math.cos(a) * foot, 0, Math.sin(a) * foot), e = new THREE.Vector3(0, foot * 1.3, 0);
      const d = e.clone().sub(s); l.scale.y = d.length(); l.position.copy(s).add(e).multiplyScalar(.5);
      l.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    }
    heat.mesh.position.y = my;
    micProxy.scale.y = my + .1; micProxy.position.y = (my + .1) / 2;
    drawPaths();
  }
  let pathKey = '';
  const dotGeo = new THREE.SphereGeometry(.03, 10, 8), dotMat = new THREE.MeshBasicMaterial({ color: 0xffb547 });
  const lineMats = { direct: new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .9 }), refl: new THREE.LineBasicMaterial({ color: 0xffb547, transparent: true, opacity: .55 }) };
  const shared = new Set([dotGeo, dotMat, lineMats.direct, lineMats.refl]);
  function drawPaths() {
    const sy = st.mode === 'quad' ? drone.position.y : st.hub[1];
    const key = st.pathsOn ? [st.hub[0], sy, st.hub[2], ...st.micPos, dims.width, dims.length, dims.height, st.outdoor].map(v => typeof v === 'number' ? v.toFixed(3) : v).join() : 'off';
    if (key === pathKey) return;
    pathKey = key;
    disposeTree(paths, shared); paths.clear();
    if (!st.pathsOn) return;
    const S = new THREE.Vector3(st.hub[0], sy, st.hub[2]), M = new THREE.Vector3(...st.micPos);
    const { width: W, length: L, height: H } = dims;
    const add = (pts, kind) => paths.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMats[kind]));
    add([S, M], 'direct');
    const planes = st.outdoor ? [[1, 0]] : [[0, 0], [0, W], [1, 0], [1, H], [2, 0], [2, L]];
    for (const [axis, v] of planes) {
      const Mi = M.clone(); Mi.setComponent(axis, 2 * v - M.getComponent(axis));
      const t = (v - S.getComponent(axis)) / (Mi.getComponent(axis) - S.getComponent(axis));
      if (!(t > 0 && t < 1)) continue;
      const P = S.clone().lerp(Mi, t);
      add([S, P, M], 'refl');
      const dot = new THREE.Mesh(dotGeo, dotMat); dot.position.copy(P); paths.add(dot);
    }
  }

  // ---------- Picking / dragging ----------
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
  const droneProxy = new THREE.Mesh(new THREE.CylinderGeometry(.33, .33, .26, 16), proxyMat); droneProxy.position.y = -.06; drone.add(droneProxy);
  const benchProxy = new THREE.Mesh(new THREE.CylinderGeometry(.16, .16, .3, 16), proxyMat); benchProxy.position.y = -.1; benchRotor.add(benchProxy);
  const micProxy = new THREE.Mesh(new THREE.CylinderGeometry(.09, .09, 1, 12), proxyMat); mic.add(micProxy);
  const pickMic = () => ray.intersectObject(micProxy, false)[0];
  const pickDrone = () => ray.intersectObjects(st.mode === 'quad' ? [droneProxy] : [benchProxy], false)[0];
  let drag = null;
  const toNdc = e => { const r = canvas.getBoundingClientRect(); ptr.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(ptr, camera); };
  canvas.addEventListener('pointerdown', e => {
    toNdc(e);
    const micHit = pickMic(), droneHit = pickDrone();
    const pick = micHit && (!droneHit || micHit.distance < droneHit.distance) ? 'mic' : droneHit ? 'drone' : null;
    if (!pick) return;
    drag = pick; controls.enabled = false; canvas.setPointerCapture(e.pointerId);
    plane.constant = -(pick === 'mic' ? st.micPos[1] : st.hub[1]);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', e => {
    toNdc(e);
    if (!drag) { canvas.classList.toggle('grab', !!(pickMic() || pickDrone())); return; }
    if (!ray.ray.intersectPlane(plane, hit)) return;
    const m = drag === 'mic' ? .05 : st.mode === 'quad' ? .225 + st.R + .05 : st.R + .05;
    const x = Math.min(dims.width - m, Math.max(m, hit.x)), z = Math.min(dims.length - m, Math.max(m, hit.z));
    if (drag === 'mic') { st.micPos = [x, st.micPos[1], z]; onMicMove?.(x, z, false); }
    else { st.hub = [x, st.hub[1], z]; onDroneMove?.(x, z, false); }
    layout();
  });
  const end = () => { if (!drag) return; const d = drag; drag = null; controls.enabled = true; canvas.classList.remove('dragging'); if (d === 'mic') onMicMove?.(st.micPos[0], st.micPos[2], true); else onDroneMove?.(st.hub[0], st.hub[2], true); };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);

  // ---------- Camera presets ----------
  function view(name, instant = false) {
    st.follow = name === 'follow';
    if (st.follow) { st.camAnim = null; return; }
    const { width: W, length: L, height: H } = dims, c = new THREE.Vector3(st.hub[0], st.height, st.hub[2]);
    let pos, target;
    if (name === 'top') { pos = new THREE.Vector3(W / 2, Math.max(W, L) * 1.35 + H, L / 2 + .01); target = new THREE.Vector3(W / 2, 0, L / 2); }
    else if (name === 'mic') { const m = new THREE.Vector3(...st.micPos), d = m.clone().sub(c).setY(0).normalize(); pos = m.clone().add(d.multiplyScalar(.9)).add(new THREE.Vector3(0, .25, 0)); target = c.clone(); }
    else if (name === 'chase') { pos = c.clone().add(new THREE.Vector3(.55, .32, .75)); target = c.clone(); }
    else {
      // Three-quarter view framing both the airframe and the microphone.
      const m = new THREE.Vector3(...st.micPos), mid = c.clone().lerp(m, .5), span = Math.max(1.2, c.distanceTo(m));
      const dir = new THREE.Vector3(1, .55, 1.25).normalize();
      pos = mid.clone().add(dir.multiplyScalar(span * 1.6 + 1.6)); target = mid;
    }
    if (name === 'room') { pos = st.outdoor ? new THREE.Vector3(W * .85, Math.max(W, L) * .45, L * 1.2) : new THREE.Vector3(W * 1.15 + 1.5, H * 1.25 + 1.2, L * 1.35 + 2); target = new THREE.Vector3(W / 2, st.outdoor ? 0 : H * .35, L / 2); }
    if (name === 'top' && st.outdoor) { pos = new THREE.Vector3(W / 2, Math.max(W, L) * 1.25, L / 2 + .01); }
    if (instant) { camera.position.copy(pos); controls.target.copy(target); controls.update(); return; }
    st.camAnim = { from: camera.position.clone(), to: pos, tf: controls.target.clone(), tt: target, t: 0 };
  }

  // ---------- Heatmap ----------
  const ramp = [[0, [20, 40, 90]], [.25, [30, 140, 170]], [.5, [70, 210, 150]], [.7, [240, 220, 70]], [.85, [250, 140, 40]], [1, [220, 40, 50]]];
  const colorOf = t => { t = Math.max(0, Math.min(1, t)); let i = 0; while (i < ramp.length - 2 && ramp[i + 1][0] < t) i++; const [a, ca] = ramp[i], [b, cb] = ramp[i + 1], f = (t - a) / (b - a); return ca.map((v, k) => v + f * (cb[k] - v)); };
  function setHeatmap(gridData, nx, nz, lo, hi) {
    if (!gridData) { heat.mesh.visible = false; return; }
    const data = new Uint8Array(nx * nz * 4);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const v = gridData[j]?.[i], k = ((nz - 1 - j) * nx + i) * 4;
      if (v == null) { data[k + 3] = 0; continue; }
      const [r, g, b] = colorOf((v - lo) / (hi - lo)); data[k] = r; data[k + 1] = g; data[k + 2] = b; data[k + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, nx, nz); tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true;
    heat.mesh.material.map?.dispose(); heat.mesh.material.map = tex; heat.mesh.material.needsUpdate = true; heat.mesh.visible = true;
  }

  // ---------- Loop ----------
  const resize = () => { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  new ResizeObserver(resize).observe(canvas);
  let last = performance.now(), waveTimer = 0;
  const tmp = new THREE.Vector3(), waveColor = new THREE.Color();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000); last = now; st.time += dt;
    if (st.camAnim) { const a = st.camAnim; a.t = Math.min(1, a.t + dt * 1.6); const e = 1 - (1 - a.t) ** 3; camera.position.lerpVectors(a.from, a.to, e); controls.target.lerpVectors(a.tf, a.tt, e); if (a.t >= 1) st.camAnim = null; }
    if (st.follow && st.mode === 'quad') {
      const yaw = st.att ? st.att.yaw : (st.yaw || 0), back = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const dp = drone.position, want = dp.clone().addScaledVector(back, 1.7).add(new THREE.Vector3(0, .62, 0));
      if (!st.outdoor) { want.x = Math.min(dims.width - .05, Math.max(.05, want.x)); want.z = Math.min(dims.length - .05, Math.max(.05, want.z)); want.y = Math.min(dims.height - .05, want.y); }
      want.y = Math.max(.15, want.y);
      camera.position.lerp(want, 1 - Math.exp(-dt * 3.5));
      controls.target.lerp(dp.clone().addScaledVector(back, -.9).add(new THREE.Vector3(0, .02, 0)), 1 - Math.exp(-dt * 6));
    }
    if (st.outdoor) {
      const dp = drone.visible ? drone.position : bench.position;
      sun.position.set(dp.x + 9, dp.y + 22, dp.z + 6); sun.target.position.copy(dp);
      const sc = sun.shadow.camera; if (sc.right !== 10) { sc.left = -10; sc.right = 10; sc.top = 10; sc.bottom = -10; sc.near = 1; sc.far = 80; sc.updateProjectionMatrix(); }
    }
    controls.update();
    // Cutaway: hide walls between camera and room interior.
    const p = camera.position, { width: W, length: L, height: H } = dims;
    walls.left.visible = p.x > 0; walls.right.visible = p.x < W; walls.front.visible = p.z > 0; walls.back.visible = p.z < L; walls.ceiling.visible = p.y < H; lights.visible = p.y < H;
    for (const d of decor.children) d.visible = walls[d.userData.face]?.visible ?? true;
    // Rotor spin (slowed for readability) + blur.
    const flying = st.rpm > 0;
    const omega = st.rpm / 60 * 2 * Math.PI * st.playback;
    st.spin += omega * dt;
    const blur = Math.min(.85, st.rpm / 6000);
    (st.spinners || []).forEach(s => { s.rotation.y = st.spin * st.direction * (s.userData.mirror ? -1 : 1); });
    if (st.benchSpinner) st.benchSpinner.rotation.y = st.spin * st.direction;
    for (const d of discs) d.material.opacity = blur * .55;
    // Hover micro-motion for life.
    if (st.mode === 'quad') {
      const bob = !st.att && flying && st.height > GEAR + .05 ? 1 : 0;
      drone.position.y = Math.max(GEAR, st.height) + bob * Math.sin(st.time * 1.7) * .006;
      const a = st.att || { pitch: bob * Math.sin(st.time * .9 + 1) * .01, roll: bob * Math.sin(st.time * 1.1) * .012, yaw: st.yaw || 0 };
      drone.rotation.set(a.pitch, a.yaw, a.roll, 'YXZ');
    }
    // Waves
    waveTimer += dt;
    const src = tmp.set(st.hub[0], st.mode === 'quad' ? drone.position.y : st.hub[1], st.hub[2]);
    if (st.wavesOn && flying && waveTimer > .32) {
      waveTimer = 0;
      const w = waves.find(x => x.age > 2.6); if (w) { w.age = 0; w.mesh.position.copy(src); }
    }
    const t = Math.max(0, Math.min(1, (st.level - 45) / 45));
    const col = waveColor.setRGB(...colorOf(t).map(v => v / 255));
    for (const w of waves) {
      w.age += dt; const vis = st.wavesOn && w.age < 2.6; w.mesh.visible = vis;
      if (!vis) continue;
      const r = .15 + w.age * 1.35; w.mesh.scale.setScalar(r); w.mesh.material.opacity = .55 * (1 - w.age / 2.6) ** 1.6; w.mesh.material.color.copy(col);
    }
    micRing.material.opacity = .45 + .35 * Math.sin(st.time * 4) ** 2;
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);

  return {
    setRoom(env) { setRoom(env); layout(); },
    setProp,
    setState(s) { Object.assign(st, s); layout(); },
    setPose(s) { Object.assign(st, s); drone.position.set(st.hub[0], Math.max(GEAR, st.height), st.hub[2]); const [mx, my, mz] = st.micPos; micHead.lookAt(st.hub[0], drone.position.y, st.hub[2]); if (st.pathsOn) drawPaths(); },
    get state() { return st; },
    setHeatmap, view,
    project(pos) { const v = new THREE.Vector3(...pos).project(camera); const r = canvas.getBoundingClientRect(); return { x: (v.x + 1) / 2 * r.width, y: (1 - v.y) / 2 * r.height, visible: v.z < 1 }; },
    micAnchor() { return [st.micPos[0], st.micPos[1] + .12, st.micPos[2]]; },
    droneAnchor() { return [st.hub[0], (st.mode === 'quad' ? drone.position.y : st.hub[1]) + .14, st.hub[2]]; },
    resize
  };
}
