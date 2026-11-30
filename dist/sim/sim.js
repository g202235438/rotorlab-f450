import {candidateMass, micOffsets, positionLeaders} from './field.mjs';
import { createWorld, GEAR, ROTORS } from './world.js';
import { conventionalGeometry, toroidalGeometry, prepareModel } from '../model.js';
import { triangleSoup } from '../engine/mesh.mjs';
import { modelFromBuffer, storedModels, storeModel, deleteModel } from './loader.js';
import { verticalStep } from '../quad.mjs';
import { materials, faces } from '../room.mjs';
import { createCalibration } from './calibration.js';
import { etaAt } from '../engine/benchfit.mjs';
import { createPilot } from './pilot.js';
import { createOptimizer } from './optimizer.js';
import { drivePoint, checkRotorSpacing, gravity } from './drive.mjs';

const $ = id => document.getElementById(id);
const qa = (s, el = document) => [...el.querySelectorAll(s)];
const fmt = (v, d = 1) => Number.isFinite(v) ? v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '--';
const ARM = 0.450 / (2 * Math.SQRT2);

// ---------------- State ----------------
const PRESETS = {
  class: { width: 6, length: 5, height: 3, left: 'plaster', right: 'plaster', floor: 'wood', ceiling: 'plaster', front: 'plaster', back: 'plaster' },
  hall: { width: 12, length: 9, height: 3.6, left: 'plaster', right: 'glass', floor: 'wood', ceiling: 'plaster', front: 'plaster', back: 'wood' },
  living: { width: 5, length: 4, height: 2.4, left: 'curtain', right: 'plaster', floor: 'carpet', ceiling: 'plaster', front: 'plaster', back: 'wood' },
  ware: { width: 14, length: 10, height: 6, left: 'concrete', right: 'concrete', floor: 'concrete', ceiling: 'concrete', front: 'concrete', back: 'concrete' },
  dead: { width: 6, length: 5, height: 3, left: 'curtain', right: 'curtain', floor: 'carpet', ceiling: 'curtain', front: 'curtain', back: 'curtain' },
  field: { width: 40, length: 40, height: 30, outdoor: true, ground: 'grass' }
};
const DEFAULTS = {
  mode: 'quad', active: 'preset-01', mass: 1.4, op: 'hover', rpm: 5000, preset: 'class',
  env: { ...PRESETS.class, sx: 3, sy: 1.5, sz: 2.5, mx: 3, my: 1.5, mz: 1.5, order: 2 },
  air: { temperature: 20, humidity: 50, hpa: 1013 }, background: 35,
  frame: true, armWidth: 22, armDrop: 35, tripped: true, precision: 'std', playback: 0.025,
  weighting: 'A', waves: true, paths: false, heat: false, calApply: true,
  geomMods: {}, imbalance: 4, motorOn: true, motorLwA: 55, motorPairs: 7, motorKV: 920, cells: 3, warble: 1.0, turbulence: 4
};
const KEY = 'rotorlab-sim-v1';
let S;
try { const saved = JSON.parse(localStorage.getItem(KEY) || 'null'); S = saved ? { ...DEFAULTS, ...saved, env: { ...DEFAULTS.env, ...saved.env }, air: { ...DEFAULTS.air, ...saved.air }, heat: false } : structuredClone(DEFAULTS); }
catch { S = structuredClone(DEFAULTS); }
// v2: boundary layer defaults to tripped (BPM laminar-shedding term is unreliable for rotating small props).
if (S.blVersion !== 2) { S.tripped = true; S.blVersion = 2; }
let saveTimer;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { } }, 400); };

const models = [
  { id: 'preset-01', name: 'F450_01 오픈 2엽', note: '내 도안 · STL', url: './presets/F450_01_Open_2Blade_CCW.stl', format: 'stl', loop: false, type: 'preset' },
  { id: 'preset-02', name: 'F450_02 토로이달 2루프', note: '내 도안 · STL', url: './presets/F450_02_Toroidal_2Loop_CCW.stl', format: 'stl', loop: true, type: 'preset' },
  { id: 'preset-05', name: 'F450_05 토로이달 넓은 간격', note: '내 도안 · STL', url: './presets/F450_05_Toroidal_WiderGap_CCW.stl', format: 'stl', loop: true, type: 'preset' },
  { id: 'demo-1045', name: '1045 기본형', note: '예시 형상', source: conventionalGeometry(), axis: 'Y', diameter: 254, loop: false, type: 'demo' },
  { id: 'demo-toroid', name: '토로이달 예시', note: '예시 형상', source: toroidalGeometry(), axis: 'Y', diameter: 254, loop: true, type: 'demo' }
];
const overrides = (() => { try { return JSON.parse(localStorage.getItem(KEY + ':props') || '{}'); } catch { return {}; } })();
const saveOverrides = () => { try { localStorage.setItem(KEY + ':props', JSON.stringify(overrides)); } catch { } };
const active = () => models.find(m => m.id === S.active) || models[0];

// ---------------- Worker ----------------
const worker = new Worker(new URL('../engine/worker.mjs', import.meta.url), { type: 'module' });
let seq = 0;
const pending = new Map();
worker.onmessage = ({ data }) => {
  if (data.type === 'progress') { progress(data.value); return; }
  if (data.type === 'heatrow') { heatRow(data); return; }
  const p = pending.get(data.id); if (!p) return; pending.delete(data.id);
  data.type === 'error' ? p.reject(Error(data.message)) : p.resolve(data);
};
worker.onerror = e => { setStatus('error', '계산 엔진을 시작하지 못했습니다: ' + (e.message || '알 수 없는 오류')); };
function call(msg, transfer) { const id = ++seq; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); worker.postMessage({ ...msg, id }, transfer || []); }); }

async function ensureSource(m, modelOverrides = overrides[m.id]) {
  if (m.source) return m;
  if (!m.loading) m.loading = (async () => {
    const res = await fetch(m.url); if (!res.ok) throw Error(m.name + ' 파일을 불러오지 못했습니다.');
    const loaded = await modelFromBuffer(await res.arrayBuffer(), m.name, m.format);
    Object.assign(m, { source: loaded.source, axis: m.axis || loaded.axis, diameter: m.diameter || loaded.diameter });
    Object.assign(m, modelOverrides || {});
  })();
  await m.loading; return m;
}
async function ensureGeo(m) {
  await ensureSource(m);
  const key = [m.id, m.axis, m.diameter].join('|');
  if (m.geo?.key === key) return m.geo;
  const { object } = prepareModel(m.source, m.axis, m.diameter);
  const tri = triangleSoup(object);
  object.traverse(o => { if (o.isMesh) o.material.dispose(); });
  const r = await call({ type: 'model', key, triangles: tri, R: m.diameter / 2000 }, [tri.buffer]);
  m.geo = { key, direction: r.direction, tip: r.tip, R: m.diameter / 2000 };
  return m.geo;
}

// ---------------- World ----------------
let world;
try {
  world = createWorld($('world'), {
    onMicMove(x, z, done) { S.env.mx = round(x); S.env.mz = round(z); syncInputs(); if (done) { save(); schedule(); } },
    onDroneMove(x, z, done) { S.env.sx = round(x); S.env.sz = round(z); syncInputs(); if (done) { save(); schedule(); } }
  });
} catch (e) { console.error(e); document.body.insertAdjacentHTML('beforeend', '<div class="tag" style="left:50%;top:50%;transform:translate(-50%,-50%);position:fixed">WebGL을 시작하지 못했습니다. 하드웨어 가속을 켜 주세요.</div>'); }
const round = v => Math.round(v * 100) / 100;

// ---------------- Flight ----------------
const flight = { phase: 'hover', h: 0, v: 0, thrust: 0 };
function hoverHeight() { return S.env.sy; }
function setPhase(p) {
  flight.phase = p;
  const labels = { ground: '지상 대기', takeoff: '이륙 중', hover: '호버', landing: '착륙 중', run: '운전 중', stop: '정지', manual: '수동 조종' };
  $('phase').textContent = labels[p];
  if (p === 'ground' || p === 'stop') { renderMeter(); }
  if (p === 'hover' || p === 'run') { renderMeter(); }
  updateWorldRpm();
}
$('takeoff').onclick = () => {
  if (pilot.on) { toast('수동 조종 중에는 ↑ 키로 이륙합니다.'); return; }
  if (S.mode === 'bench') { setPhase('run'); return; }
  if (flight.phase === 'ground' || flight.phase === 'landing') {
    if (!canLift()) { toast('현재 추력 범위에서 이륙할 수 없습니다.'); return; }
    setPhase('takeoff');
  }
};
$('land').onclick = () => {
  if (pilot.on) { toast('수동 조종 중에는 ↓ 키로 내려 착지하세요.'); return; }
  if (S.mode === 'bench') { setPhase('stop'); return; }
  if (flight.phase !== 'ground') setPhase('landing');
};
function operatingPoint(thrust) {
  if (!last?.curve || last.key !== active().geo?.key) return drivePoint(null, thrust);
  return drivePoint(last.curve, thrust, last.driveRpmLimit);
}
function canLift() {
  return operatingPoint(Infinity).thrust * 4 > S.mass * gravity;
}
function currentRpm() {
  if (!last) return 0;
  if (pilot.on) return pilot.state.rpm;
  if (S.mode === 'bench') return flight.phase === 'run' ? last.rotor.rpm : 0;
  if (flight.phase === 'ground') return 0;
  if (flight.phase === 'hover') return last.rotor.rpm;
  return operatingPoint(flight.thrust / 4).rpm;
}
function updateWorldRpm() { world?.setState({ rpm: currentRpm(), height: S.mode === 'quad' ? GEAR + flight.h : hoverHeight() }); }
let lastT = performance.now();
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(.05, (now - lastT) / 1000); lastT = now;
  if (S.mode === 'quad' && (flight.phase === 'takeoff' || flight.phase === 'landing')) {
    const target = flight.phase === 'takeoff' ? hoverHeight() - GEAR : 0;
    const s = verticalStep({ height: flight.h, speed: flight.v }, target, S.mass, dt, request => operatingPoint(request / 4).thrust * 4);
    flight.h = s.height; flight.v = s.speed; flight.thrust = s.thrust;
    if (flight.phase === 'takeoff' && Math.abs(flight.h - target) < .01 && Math.abs(flight.v) < .02) { flight.h = target; flight.v = 0; setPhase('hover'); }
    if (flight.phase === 'landing' && flight.h <= 0.0005) { flight.h = 0; flight.v = 0; flight.thrust = 0; setPhase('ground'); }
    updateWorldRpm(); renderTiles();
  }
  audio.update(soundCtrl());
  if (pilot.on) flyStep(Math.min(0.25, (now - (tick.prev ?? now)) / 1000), now);
  tick.prev = now;
  renderMeterLive();
  placeTags();
}

// ---------------- Audio + meter ----------------
// Real-time drone voice (AudioWorklet). Playback keeps physical loudness ratios:
// 78 dB SPL at the microphone plays at -14 dBFS RMS; the volume slider scales everything.
const audio = {
  ctx: null, node: null, gain: null, playing: false, live: null, laf: null,
  load(syn) { this.live = syn.live; $('listen').disabled = false; this.send(); },
  send() {
    if (!this.node || !this.live) return;
    const r = currentRpm();
    this.node.port.postMessage({ type: 'load', data: this.live.data, noise: this.live.noise, background: this.live.background, feel: this.live.feel, startRpm: r });
  },
  async init() {
    if (this.node) return;
    this.ctx ||= new AudioContext({ latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule(new URL('./drone-worklet.js', import.meta.url));
    this.node = new AudioWorkletNode(this.ctx, 'drone-voice', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
    this.node.port.onmessage = ({ data }) => { if (data.laf != null) this.laf = data.laf; };
    this.gain = this.ctx.createGain();
    const lim = this.ctx.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = .002; lim.release.value = .2;
    this.node.connect(this.gain).connect(lim).connect(this.ctx.destination);
    this.node.port.postMessage({ type: 'master', value: 0.2 / (20e-6 * 10 ** (78 / 20)) });
    this.send();
  },
  async play() {
    try { await this.init(); } catch (e) { console.error(e); toast('오디오 엔진을 시작하지 못했습니다: ' + e.message); return; }
    this.gain.gain.value = Number($('volume').value);
    await this.ctx.resume();
    this.playing = true; this.laf = null;
    $('listen').classList.add('on'); $('listen').innerHTML = '<span>■</span> 정지';
  },
  stop() { this.ctx?.suspend(); this.playing = false; this.laf = null; $('listen').classList.remove('on'); $('listen').innerHTML = '<span>▶</span> 듣기'; },
  update(ctrl) { if (this.node && this.playing) this.node.port.postMessage({ type: 'ctrl', ctrl }); },
  time(seconds) { return (performance.now() / 1000) % seconds; }
};
$('listen').onclick = () => { if (audio.playing) audio.stop(); else audio.play(); };
// Per-frame control of the live voice: motor RPM targets, propagation gain, Doppler.
function soundCtrl() {
  const nR = audio.live?.data.rotors.length || 4;
  if (!last?.scene) return { rpm: Array(nR).fill(0), gain: 1, dop: 1 };
  if (pilot.on) {
    const p = pilot.state, c = last.air?.c || 343, vr = pilot.radialSpeedTo([S.env.mx, S.env.my, S.env.mz]);
    return {
      rpm: p.armed ? p.motorRpm.slice(0, nR) : Array(nR).fill(0),
      gain: liveLA != null ? 10 ** ((liveLA - last.scene.metrics.LA) / 20) : 1,
      dop: c / (c - Math.max(-60, Math.min(60, vr)))
    };
  }
  return { rpm: Array(nR).fill(currentRpm()), gain: 1, dop: 1 };
}
$('volume').oninput = e => { if (audio.gain) audio.gain.gain.value = Number(e.target.value); };
const sounding = () => (S.mode === 'quad' && !pilot.on && flight.phase === 'hover') || (pilot.on && pilot.sounding) || (S.mode === 'bench' && flight.phase === 'run');
let meterStats = null;

function liveLevel() {
  if (!last?.scene) return null;
  const M = last.scene.metrics;
  if (audio.playing && audio.laf != null) {
    // Listening: the meter reads the actual synthesized pressure signal (A-weighted, FAST).
    return S.weighting === 'A' ? audio.laf : (S.weighting === 'C' ? M.LC : M.LZ) + (audio.laf - M.LA);
  }
  if (pilot.on) {
    if (!pilot.sounding) return S.background;
    // Live level = fast re-prediction at the current pose + RPM scaling, with the measured LAF fluctuation on top.
    const L = pilotLevel(), w = S.weighting;
    const base = w === 'A' && meterStats ? meterStats.laf[Math.min(meterStats.laf.length - 1, Math.floor(audio.time(meterStats.seconds) * 10))] + (L - meterStats.LAeq) : (w === 'C' ? M.LC : M.LZ) + (L - M.LA);
    return 10 * Math.log10(10 ** (base / 10) + 10 ** (S.background / 10));
  }
  if (sounding() && meterStats) {
    if (S.weighting !== 'A') return S.weighting === 'C' ? M.LC : M.LZ;
    const laf = meterStats.laf, t = audio.time(meterStats.seconds);
    return laf[Math.min(laf.length - 1, Math.floor(t * 10))];
  }
  if (S.mode === 'quad' && (flight.phase === 'takeoff' || flight.phase === 'landing')) {
    const r = currentRpm(); if (!(r > 0)) return S.background;
    const est = M.LA + 55 * Math.log10(r / last.rotor.rpm);
    return 10 * Math.log10(10 ** (est / 10) + 10 ** (S.background / 10));
  }
  return S.background;
}
let lastShown = 0;
function renderMeterLive() {
  const now = performance.now(); if (now - lastShown < 90) return; lastShown = now;
  const v = liveLevel();
  $('slm-value').textContent = v == null ? '--.-' : v.toFixed(1);
  $('slm-bar').style.width = v == null ? '0' : Math.max(0, Math.min(100, (v - 30) / 80 * 100)) + '%';
  $('mic-tag').querySelector('b').textContent = v == null ? '--' : v.toFixed(1);
  world?.setState({ level: v ?? 40 });
}
function renderMeter() {
  const w = S.weighting;
  $('slm-wt').textContent = `dB(${w})`;
  $('slm-tw').textContent = w === 'A' ? 'LAF · 125 ms' : `L${w}eq`;
  qa('#weighting button').forEach(b => b.setAttribute('aria-pressed', b.dataset.w === w));
  const on = sounding() && meterStats;
  const st = meterStats || {};
  const set = (id, v) => { $(id).textContent = on && Number.isFinite(v) ? v.toFixed(1) : '--'; };
  set('s-leq', st.LAeq); set('s-max', st.LAFmax); set('s-min', st.LAFmin); set('s-l10', st.LA10); set('s-l90', st.LA90); set('s-peak', st.LCpeak); set('s-lz', st.LZeq);
  $('slm-peak').style.left = on ? Math.max(0, Math.min(100, (st.LAFmax - 30) / 80 * 100)) + '%' : '0';
  const M = last?.scene?.metrics;
  $('s-lwa').textContent = on && M?.LWA ? M.LWA.toFixed(1) : '--';
  $('s-rt').textContent = last?.scene?.rt60 ? last.scene.rt60.toFixed(2) + ' s' : '--';
  if (M && on) {
    const t = 10 ** (M.tonalA / 10), b = 10 ** (M.broadbandA / 10), tot = t + b;
    $('split-tonal').style.width = (t / tot * 100) + '%'; $('split-bb').style.width = (b / tot * 100) + '%';
    $('split-t').textContent = M.tonalA.toFixed(1) + ' dB(A)'; $('split-b').textContent = M.broadbandA.toFixed(1) + ' dB(A)';
  } else { $('split-tonal').style.width = '0'; $('split-bb').style.width = '0'; $('split-t').textContent = '--'; $('split-b').textContent = '--'; }
  drawSpectrum(on ? M : null);
  const ul = $('tones'); ul.replaceChildren();
  if (on && M) for (const t of M.prominent.slice(0, 5)) {
    const li = document.createElement('li');
    const order = bladePassages() ? t.k / bladePassages() : null;
    li.innerHTML = `<span class="${t.prominent ? 'prom' : ''}">${t.hz.toFixed(0)} Hz ${order && Number.isInteger(order) ? `· BPF×${order}` : `· 회전×${t.k}`}</span><span>${t.levelA.toFixed(1)} dB(A) · TNR ${Number.isFinite(t.tnr) ? t.tnr.toFixed(1) : '∞'}${t.prominent ? ' ▲' : ''}</span>`;
    ul.append(li);
  }
}
qa('#weighting button').forEach(b => b.onclick = () => { S.weighting = b.dataset.w; save(); renderMeter(); });

function drawSpectrum(M) {
  const cv = $('spectrum'), dpr = Math.min(devicePixelRatio, 2), w = cv.clientWidth, h = 150;
  cv.width = w * dpr; cv.height = h * dpr; const c = cv.getContext('2d'); c.scale(dpr, dpr); c.clearRect(0, 0, w, h);
  const pad = { l: 26, r: 6, t: 8, b: 18 }, n = 30, bw = (w - pad.l - pad.r) / n;
  const top = M ? Math.ceil((Math.max(...M.spectrum.map(s => s.Z).filter(Number.isFinite)) + 3) / 10) * 10 : 90, bottom = top - 70;
  const y = v => pad.t + (1 - Math.max(0, Math.min(1, (v - bottom) / (top - bottom)))) * (h - pad.t - pad.b);
  c.font = '9px ' + getComputedStyle(document.body).getPropertyValue('--mono'); c.fillStyle = '#5f7480'; c.strokeStyle = 'rgba(255,255,255,.06)';
  for (let v = bottom; v <= top; v += 10) { c.beginPath(); c.moveTo(pad.l, y(v)); c.lineTo(w - pad.r, y(v)); c.stroke(); c.fillText(v, 2, y(v) + 3); }
  [[2, '31.5'], [9, '125'], [15, '500'], [21, '2k'], [27, '8k']].forEach(([i, l]) => c.fillText(l, pad.l + i * bw, h - 5));
  if (!M) { c.fillStyle = '#8ea3ad'; c.font = '12px sans-serif'; c.fillText('소음원 정지', w / 2 - 30, h / 2); return; }
  M.spectrum.forEach((s, i) => {
    if (!Number.isFinite(s.Z)) return;
    const x = pad.l + i * bw + 1, yt = y(s.Z), hb = h - pad.b - yt;
    c.fillStyle = 'rgba(111,180,255,.55)'; c.fillRect(x, yt, bw - 2, hb);
    if (s.tonalShare > .5) { c.fillStyle = 'rgba(255,181,71,.9)'; c.fillRect(x, yt, bw - 2, Math.min(hb, 4 + hb * (s.tonalShare - .5))); }
  });
  c.strokeStyle = '#3ee0c0'; c.lineWidth = 1.5; c.beginPath();
  M.spectrum.forEach((s, i) => { const x = pad.l + (i + .5) * bw; if (Number.isFinite(s.A)) c.lineTo(x, y(s.A)); }); c.stroke();
}

// ---------------- HUD tiles ----------------
function bladePassages() {
  if (!last?.stations?.length) return 0;
  const mid = last.stations[Math.floor(last.stations.length * .55)].n;
  return last.tip === 'closed' ? mid / 2 : mid;
}
function renderTiles() {
  const r = last?.rotor, rpm = currentRpm(), quad = S.mode === 'quad';
  const thrust = rpm && r ? (pilot.on ? pilot.state.thrust / 4 : flight.phase === 'hover' || !quad ? r.thrust : flight.thrust / 4) : 0;
  const power = rpm && r ? r.power * (rpm / r.rpm) ** 3 : 0;
  const totalP = quad ? power * 4 : power;
  const aero = active().geo && aeroFor(active().geo.key), measuredEta = aero ? etaAt(aero.eta, power) : null;
  const wh = 11.1 * 2.2 * 0.8, eta = measuredEta || 0.72;
  const minutes = quad && totalP > 0 ? wh / (totalP / eta) * 60 : null;
  const passes = bladePassages();
  const tiles = [
    ['회전수', fmt(rpm, 0), 'RPM'],
    ['로터당 추력', fmt(thrust, 2), `N · ${fmt(thrust / 9.80665 * 1000, 0)} g`],
    [quad ? '총 축동력 (4)' : '축동력', fmt(totalP, 1), 'W'],
    quad ? ['예상 비행시간', minutes ? fmt(minutes, 1) : '--', `분 (3S 2200, η${Math.round(eta * 100)}%${measuredEta ? ' 실측' : ' 가정'})`] : ['축 토크', fmt(r && rpm ? r.torque : NaN, 3), 'N·m'],
    ['호버 효율 FM', fmt(r?.FM, 3), ''],
    ['끝 마하', fmt(r && rpm ? r.tipMach * rpm / r.rpm : NaN, 3), ''],
    ['BPF', passes && rpm ? fmt(rpm / 60 * passes, 1) : '--', 'Hz'],
    quad ? ['고도', fmt(GEAR + flight.h - GEAR, 2), `m${r?.groundFactor > 1.005 ? ' · 지면효과' : ''}`] : ['실속 비율', fmt((r?.stallFraction || 0) * 100, 0), '% 추력']
  ];
  $('tiles').innerHTML = tiles.map(([k, v, u], i) => `<div class="tile${(i === 5 && r?.tipMach > .5) || (i === 7 && !quad && r?.stallFraction > .15) ? ' warn' : ''}"><small>${k}</small><b>${v}<em>${u}</em></b></div>`).join('');
  $('drone-tag').textContent = rpm ? `${fmt(rpm, 0)} RPM · ${fmt(thrust, 2)} N` : '정지';
}
function placeTags() {
  if (!world) return;
  const show = (el, anchor) => { const p = world.project(anchor); el.style.display = p.visible ? '' : 'none'; el.style.left = p.x + 'px'; el.style.top = p.y + 'px'; };
  show($('mic-tag'), world.micAnchor()); show($('drone-tag'), world.droneAnchor());
}

// ---------------- Compute pipeline ----------------
let last = null, revision = 0, timer, lastSynth = null;
function clearSound() {
  audio.update({ rpm: [0, 0, 0, 0], gain: 1, dop: 1 });
  meterStats = lastSynth = null;
  $('listen').disabled = true;
}
function schedule(delay = 280) {
  if (S.op === 'rpm' && S.rpm === 0) clearSound();
  ++revision;
  clearTimeout(timer); timer = setTimeout(compute, delay);
}
function setStatus(kind, text) { const el = $('status'); el.className = 'status' + (kind === 'busy' ? ' busy' : kind === 'error' ? ' error' : ''); el.querySelector('span').textContent = text; el.title = text; if (kind !== 'busy') progress(0); }
function progress(v) { $('status').querySelector('.progress s').style.width = (v * 100).toFixed(0) + '%'; }
function engineEnv() { return { ...S.env, order: Number(S.env.order) }; }
function geomModFor(m) { const g = S.geomMods?.[m?.id]; return g && (g.pitch || g.chord !== 1) ? { pitch: g.pitch || 0, chord: g.chord || 1 } : null; }
function engineOpts() {
  const p = { fast: [256, 8], std: [512, 16], high: [1024, 24] }[S.precision] || [512, 16];
  return { quad: S.mode === 'quad', order: Number(S.env.order), frame: S.frame, armWidth: S.armWidth / 1000, armDrop: S.armDrop / 1000, tripped: S.tripped, N: p[0], naz: p[1],
    imbalance: S.imbalance / 100, motor: S.motorOn ? { pairs: S.motorPairs, LwA: S.motorLwA } : null, motorKV: S.motorKV, cells: S.cells };
}
function atmosphere() { return { temperature: S.air.temperature, pressure: S.air.hpa * 100, humidity: S.air.humidity }; }
function calibrationFor(key) { return S.calApply ? calib.profileFor(key) : null; }
function aeroFor(key) { return S.calApply ? calib.aeroFor(key) : null; }
function modeSpec() { return S.op === 'hover' ? { kind: 'hover', mass: S.mass, rotors: 4 } : { kind: 'rpm', rpm: S.rpm }; }
let propKey = '';
async function compute() {
  const rev = ++revision;
  setStatus('busy', '형상 분석 중…');
  try {
    const m = active();
    validatePositions();
    const geo = await ensureGeo(m);
    if (rev !== revision) return;
    const pk = geo.key;
    if (pk !== propKey && world) { world.setProp(m, geo.direction); propKey = pk; }
    renderPropInfo(m, geo);
    setStatus('busy', 'BEM · F1A · BPM 계산 중…');
    const res = await call({ type: 'solve', key: geo.key, atmosphere: atmosphere(), mode: modeSpec(), env: engineEnv(), opts: engineOpts(), calibration: calibrationFor(geo.key), aero: aeroFor(geo.key), geomMod: geomModFor(m) });
    if (rev !== revision) return;
    calib.info(geo.key);
    last = res; meterStats = null;
    if (S.mode === 'quad' && S.op === 'hover' && flight.phase === 'hover' && !canLift()) {
      flight.h = flight.v = flight.thrust = 0;
      setPhase('ground');
    }
    renderTiles(); renderMeter(); updateWorldRpm(); renderSheet();
    if (!res.scene) { clearSound(); renderMeter(); setStatus('ok', '회전수 0 — 소음원 정지'); return; }
    setStatus('busy', '소음계 측정 신호 합성 중…');
    const syn = await call({ type: 'synth', ref: res.id, opts: { background: S.background, feel: { warble: S.warble, turbulence: S.turbulence } } });
    if (rev !== revision) return;
    meterStats = syn.stats; audio.load(syn); lastSynth = { z: syn.z, fs: syn.fs };
    if (pilot.on) calibrateLive();
    renderMeter();
    const M = res.scene.metrics;
    const driveLabel = S.mode !== 'quad' ? '' : res.driveLimitMeasured
      ? ' · 비행 한계: 시험대 상한' : ' · 비행 한계: 모델 추정';
    const insufficient = S.mode === 'quad' && S.op === 'hover' && !canLift() ? ' · 가용 추력 부족' : '';
    setStatus('ok', `${m.name}${geomModFor(m) ? ' (가정 형상)' : ''} · ${fmt(res.rotor.rpm, 0)} RPM · 마이크 ${fmt(M.LA, 1)} dB(A)${res.aeroCalibrated ? ' · 공력 보정' : ''}${res.calibrated ? ' · 소음 보정' : ''} · 반사 경로 ${res.scene.paths}개/로터${driveLabel}${insufficient}`);
    if (S.heat) runHeatmap();
  } catch (e) { console.error(e); if (rev === revision) { setStatus('error', e.message); last = null; clearSound(); updateWorldRpm(); renderTiles(); renderMeter(); } }
}

function validatePositions() {
  const e = S.env, R = (active().diameter || 254) / 2000, reach = S.mode === 'quad' ? ARM * Math.SQRT2 + R + .05 : R + .05; // any heading: rotor hub can sit 225 mm from centre
  if (S.mode === 'quad') checkRotorSpacing(2 * R);
  for (const k of ['width', 'length', 'height', 'sx', 'sy', 'sz', 'mx', 'my', 'mz']) if (!Number.isFinite(e[k])) e[k] = DEFAULTS.env[k];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  e.sx = round(clamp(e.sx, reach, e.width - reach)); e.sz = round(clamp(e.sz, reach, e.length - reach));
  e.sy = round(clamp(e.sy, S.mode === 'quad' ? GEAR + .05 : .3, e.height - .15));
  e.mx = round(clamp(e.mx, .05, e.width - .05)); e.mz = round(clamp(e.mz, .05, e.length - .05)); e.my = round(clamp(e.my, .1, e.height - .05));
  if (reach > e.width / 2 || reach > e.length / 2) throw Error('기체가 들어가기에 공간이 너무 좁습니다.');
  const c = Math.cos(e.yaw || 0), s = Math.sin(e.yaw || 0);
  const hubs = S.mode === 'quad' ? ROTORS.map(([x, z]) => [e.sx + (x * c + z * s) * ARM, e.sz + (-x * s + z * c) * ARM]) : [[e.sx, e.sz]];
  if (hubs.some(([x, z]) => Math.hypot(e.mx - x, e.my - e.sy, e.mz - z) < R + .12)) throw Error('마이크가 프로펠러에 너무 가깝습니다. 마이크를 옮겨 주세요.');
  syncInputs();
  world?.setRoom(e);
  world?.setState({ hub: pilot.on ? [pilot.state.pos[0], pilot.state.pos[1], pilot.state.pos[2]] : [e.sx, e.sy, e.sz], micPos: [e.mx, e.my, e.mz], mode: S.mode, height: S.mode === 'quad' ? GEAR + flight.h : e.sy, yaw: e.yaw || 0 });
  qa('.indoor-only').forEach(el => el.hidden = !!e.outdoor); qa('.outdoor-only').forEach(el => el.hidden = !e.outdoor);
}

// ---------------- Heatmap ----------------
let heat = null;
function runHeatmap() {
  if (!last?.scene || !world) return;
  const e = engineEnv(), cell = { fast: .5, std: .38, high: .28 }[S.precision] || .38;
  const nx = Math.max(6, Math.min(30, Math.round(e.width / cell))), nz = Math.max(6, Math.min(26, Math.round(e.length / cell)));
  heat = { grid: [], nx, nz };
  const h = heat;
  setStatus('busy', '소음 지도 계산 중…');
  call({ type: 'heatmap', ref: last.id, key: active().geo.key, env: e, nx, nz, quad: S.mode === 'quad', frame: S.frame, tripped: S.tripped })
    .then(() => { if (heat === h) setStatus('ok', '소음 지도 완료 · 귀 높이 ' + e.my + ' m · 직접음 + 확산 잔향'); }).catch(err => setStatus('error', err.message));
  h.id = seq;
}
function heatRow({ id, j, row }) {
  if (!heat || heat.id !== id) return;
  heat.grid[j] = row;
  const vals = heat.grid.flat().filter(v => v != null && Number.isFinite(v));
  if (!vals.length) return;
  const lo = Math.floor(Math.min(...vals)), hi = Math.ceil(Math.max(...vals));
  world.setHeatmap(heat.grid, heat.nx, heat.nz, lo, Math.max(hi, lo + 1));
  $('legend').hidden = false; $('legend-lo').textContent = lo; $('legend-hi').textContent = hi;
  progress((j + 1) / heat.nz);
}

// ---------------- Panels ----------------
const PROP_ICON = loop => loop ? '<svg viewBox="0 0 40 40"><ellipse cx="13" cy="20" rx="10" ry="6" transform="rotate(-25 13 20)"/><ellipse cx="27" cy="20" rx="10" ry="6" transform="rotate(-25 27 20)"/><circle cx="20" cy="20" r="2.5"/></svg>' : '<svg viewBox="0 0 40 40"><path d="M18 21C3 23 2 13 8 13c5 0 8 4 12 7m2-1c15-2 16 8 10 8-5 0-8-4-12-7"/><circle cx="20" cy="20" r="2.5"/></svg>';
function renderProps() {
  $('props').innerHTML = models.map(m => `<button class="prop" data-id="${m.id}" aria-pressed="${m.id === S.active}">${PROP_ICON(m.loop)}<div><span>${esc(m.name)}</span><small>${esc(m.note)}${m.diameter ? ' · Ø' + m.diameter + ' mm' : ''}</small></div>${m.type === 'upload' ? `<span class="x" data-del="${m.id}" title="삭제">✕</span>` : ''}</button>`).join('');
  qa('#props .prop').forEach(b => b.onclick = e => {
    if (e.target.dataset.del) { removeModel(e.target.dataset.del); return; }
    S.active = b.dataset.id; save(); renderProps(); syncPropFields(); schedule(0);
  });
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function removeModel(id) {
  const i = models.findIndex(m => m.id === id); if (i < 0) return;
  models.splice(i, 1); await deleteModel(id);
  if (S.active === id) S.active = models[0].id;
  save(); renderProps(); syncPropFields(); schedule(0);
}
function syncPropFields() { syncGeomMod(); const m = active(); $('diameter').value = m.diameter || ''; $('axis').value = m.axis || 'Y'; }
function renderPropInfo(m, geo) {
  const r = last?.rotor;
  $('prop-info').innerHTML = [
    `<span class="chip">${geo.direction > 0 ? '반시계 CCW' : '시계 CW'} · 자동 판별</span>`,
    `<span class="chip">${geo.tip === 'closed' ? '닫힌 고리 끝 (끝 와류 없음)' : '자유 날개 끝'}</span>`,
    r?.stallFraction > .15 ? `<span class="chip warn">실속 ${Math.round(r.stallFraction * 100)}% — 광대역 소음 증가</span>` : '',
    geomModFor(m) ? `<span class="chip warn">가정 형상: 피치 ${geomModFor(m).pitch >= 0 ? '+' : ''}${geomModFor(m).pitch}° · 폭 ×${geomModFor(m).chord.toFixed(2)}</span>` : ''
  ].join('');
}
$('diameter').onchange = e => { const m = active(); m.diameter = Math.min(600, Math.max(50, Number(e.target.value) || 254)); overrides[m.id] = { ...overrides[m.id], diameter: m.diameter }; saveOverrides(); if (m.type === 'upload') storeModel(m); renderProps(); schedule(0); };
$('axis').onchange = e => { const m = active(); m.axis = e.target.value; overrides[m.id] = { ...overrides[m.id], axis: m.axis }; saveOverrides(); if (m.type === 'upload') storeModel(m); schedule(0); };
$('upload').onchange = async e => {
  for (const file of e.target.files) {
    try {
      const format = file.name.split('.').pop().toLowerCase();
      if (!['stl', '3mf'].includes(format)) throw Error('STL 또는 3MF만 지원합니다.');
      if (file.size > 50 * 1024 * 1024) throw Error('파일당 50 MB까지 가능합니다.');
      const m = await modelFromBuffer(await file.arrayBuffer(), file.name, format);
      Object.assign(m, { id: crypto.randomUUID?.() ?? String(Date.now()), type: 'upload', note: '업로드 · ' + format.toUpperCase(), loop: false });
      models.push(m); await storeModel(m); S.active = m.id;
      toast(`${file.name}: 회전축 ${m.axis}, 직경 ${m.diameter} mm로 인식했습니다. 다르면 수정하세요.`);
    } catch (err) { toast(file.name + ': ' + err.message); }
  }
  e.target.value = ''; save(); renderProps(); syncPropFields(); schedule(0);
};

function syncInputs() {
  qa('[data-env]').forEach(i => { i.value = S.env[i.dataset.env]; });
  qa('[data-air]').forEach(i => { i.value = S.air[i.dataset.air]; });
  qa('#materials select').forEach(s => { s.value = S.env[s.dataset.face]; });
  $('preset').value = S.preset;
  $('mass').value = S.mass; $('mass-out').textContent = S.mass.toFixed(2) + ' kg';
  $('rpm').value = S.rpm; $('rpm-out').textContent = S.rpm.toLocaleString() + ' RPM';
  $('background').value = S.background; $('bg-out').textContent = S.background + ' dB(A)';
  $('frame').checked = S.frame; $('arm-width').value = S.armWidth; $('arm-drop').value = S.armDrop;
  $('ground').value = S.env.ground || 'grass';
  for (const [id, key, unit, d] of [['imbalance', 'imbalance', '%', 1], ['motor-lwa', 'motorLwA', ' dB', 0], ['warble', 'warble', '%', 1], ['turbulence', 'turbulence', '%', 0]]) { $(id).value = S[key]; $(id + '-out').textContent = Number(S[key]).toFixed(d) + unit; }
  $('motor-on').checked = S.motorOn; $('motor-pairs').value = S.motorPairs; $('motor-kv').value = S.motorKV; $('cells').value = S.cells;
  $('tripped').value = String(S.tripped); $('precision').value = S.precision; $('cal-apply').checked = S.calApply; syncGeomMod();
  $('playback').value = S.playback; $('play-out').textContent = '×' + S.playback;
  qa('#op-mode button').forEach(b => b.setAttribute('aria-pressed', b.dataset.op === S.op));
  $('rpm-field').hidden = S.op !== 'rpm';
  $('op-hint').textContent = S.op === 'hover' ? (S.mode === 'quad' ? '총 질량 × g ÷ 4 를 내는 회전수를 BEM으로 찾습니다.' : '기체 호버와 같은 로터당 추력(질량 × g ÷ 4)으로 단일 모터를 운전합니다.') : '설정한 회전수로 운전합니다. 추력은 BEM 결과입니다.';
  qa('.quad-only').forEach(el => el.hidden = false);
  qa('.modes button').forEach(b => b.setAttribute('aria-selected', b.dataset.mode === S.mode));
  qa('[data-toggle]').forEach(b => b.setAttribute('aria-pressed', !!S[b.dataset.toggle]));
  $('takeoff').textContent = S.mode === 'bench' ? '모터 시작' : '이륙';
  $('land').textContent = S.mode === 'bench' ? '정지' : '착륙';
}
$('materials').innerHTML = faces.map(([key, label]) => `<label>${label}<select data-face="${key}">${Object.entries(materials).map(([v, [name]]) => `<option value="${v}">${name}</option>`).join('')}</select></label>`).join('');
qa('#materials select').forEach(s => s.onchange = () => { S.env[s.dataset.face] = s.value; S.preset = 'custom'; changed(); });
qa('[data-env]').forEach(i => i.onchange = () => { const v = Number(i.value); if (Number.isFinite(v)) S.env[i.dataset.env] = v; if (['width', 'length', 'height'].includes(i.dataset.env)) S.preset = 'custom'; changed(); });
qa('[data-air]').forEach(i => i.onchange = () => { const v = Number(i.value); if (Number.isFinite(v)) S.air[i.dataset.air] = v; changed(); });
$('preset').onchange = e => {
  S.preset = e.target.value; const p = PRESETS[S.preset];
  if (p) { Object.assign(S.env, { outdoor: false, ...p }); S.env.yaw = 0; S.env.sx = p.width / 2; S.env.sz = p.length / 2; S.env.mx = p.width / 2; S.env.mz = Math.max(.3, p.length / 2 - 1); S.env.sy = Math.min(1.5, p.height - .5); S.env.my = Math.min(1.5, p.height - .3); }
  if (pilot.on) { pilot.enable({ pos: [S.env.sx, S.env.sy, S.env.sz], yaw: 0 }); flight.h = S.env.sy - GEAR; }
  changed();
  try { validatePositions(); } catch { }
  world?.view(pilot.on ? 'follow' : 'orbit');
};
$('mass').oninput = e => { S.mass = Number(e.target.value); $('mass-out').textContent = S.mass.toFixed(2) + ' kg'; changed(); };
$('rpm').oninput = e => { S.rpm = Number(e.target.value); $('rpm-out').textContent = S.rpm.toLocaleString() + ' RPM'; changed(); };
$('background').oninput = e => { S.background = Number(e.target.value); $('bg-out').textContent = S.background + ' dB(A)'; changed(); };
qa('#op-mode button').forEach(b => b.onclick = () => { S.op = b.dataset.op; changed(); });
$('frame').onchange = e => { S.frame = e.target.checked; changed(); };
$('arm-width').onchange = e => { S.armWidth = Number(e.target.value) || 22; changed(); };
$('arm-drop').onchange = e => { S.armDrop = Number(e.target.value) || 35; changed(); };
$('tripped').onchange = e => { S.tripped = e.target.value === 'true'; changed(); };
$('precision').onchange = e => { S.precision = e.target.value; changed(); };
$('cal-apply').onchange = e => { S.calApply = e.target.checked; changed(); };
function syncGeomMod() {
  const g = S.geomMods?.[active().id] || { pitch: 0, chord: 1 };
  $('gm-pitch').value = g.pitch; $('gm-pitch-out').textContent = (g.pitch >= 0 ? '+' : '') + Number(g.pitch).toFixed(1) + '°';
  $('gm-chord').value = g.chord; $('gm-chord-out').textContent = '×' + Number(g.chord).toFixed(2);
}
function setGeomMod(part) {
  S.geomMods ||= {};
  const cur = { pitch: 0, chord: 1, ...S.geomMods[active().id], ...part };
  if (!cur.pitch && cur.chord === 1) delete S.geomMods[active().id]; else S.geomMods[active().id] = cur;
  syncGeomMod();
}
$('gm-pitch').oninput = e => setGeomMod({ pitch: Number(e.target.value) });
$('gm-chord').oninput = e => setGeomMod({ chord: Number(e.target.value) });
$('gm-pitch').onchange = $('gm-chord').onchange = () => changed();
$('gm-reset').onclick = () => { delete S.geomMods?.[active().id]; syncGeomMod(); changed(); };
for (const [id, key, unit, d] of [['imbalance', 'imbalance', '%', 1], ['motor-lwa', 'motorLwA', ' dB', 0], ['warble', 'warble', '%', 1], ['turbulence', 'turbulence', '%', 0]]) {
  $(id).oninput = e => { S[key] = Number(e.target.value); $(id + '-out').textContent = S[key].toFixed(d) + unit; };
  $(id).onchange = () => changed();
}
$('motor-on').onchange = e => { S.motorOn = e.target.checked; changed(); };
for (const [id, key, lo, hi] of [['motor-pairs', 'motorPairs', 1, 30], ['motor-kv', 'motorKV', 100, 5000], ['cells', 'cells', 1, 12]]) $(id).onchange = e => { S[key] = Math.round(Math.min(hi, Math.max(lo, Number(e.target.value) || lo))); changed(); };
$('playback').oninput = e => { S.playback = Number(e.target.value); $('play-out').textContent = '×' + S.playback; world?.setState({ playback: S.playback }); save(); };
function changed() { syncInputs(); save(); clearHeat(); schedule(); }
function clearHeat() { heat = null; world?.setHeatmap(null); $('legend').hidden = true; }

qa('.modes button').forEach(b => b.onclick = () => {
  if (S.mode === b.dataset.mode) return;
  if (pilot.on) stopManual();
  S.mode = b.dataset.mode; flight.h = S.mode === 'quad' ? hoverHeight() - GEAR : 0; flight.v = 0;
  setPhase(S.mode === 'quad' ? 'hover' : 'run'); changed(); world?.view('orbit');
});
qa('.dock.left .tabs button').forEach(b => b.onclick = () => {
  qa('.dock.left .tabs button').forEach(x => x.setAttribute('aria-selected', x === b));
  qa('.dock.left .tab-body').forEach(t => t.hidden = t.dataset.body !== b.dataset.tab);
});
qa('[data-view]').forEach(b => b.onclick = () => world?.view(b.dataset.view));
qa('[data-toggle]').forEach(b => b.onclick = () => {
  const k = b.dataset.toggle; S[k] = !S[k]; b.setAttribute('aria-pressed', S[k]); save();
  if (k === 'waves') world?.setState({ wavesOn: S.waves });
  if (k === 'paths') world?.setState({ pathsOn: S.paths });
  if (k === 'heat') { if (S.heat) runHeatmap(); else clearHeat(); }
});

// ---------------- Analysis sheet ----------------
$('open-sheet').onclick = () => { $('sheet').hidden = !$('sheet').hidden; renderSheet(); };
$('close-sheet').onclick = () => { $('sheet').hidden = true; };
let sheetTab = 'blade';
qa('[data-sheet]').forEach(b => b.onclick = () => { sheetTab = b.dataset.sheet; qa('[data-sheet]').forEach(x => x.setAttribute('aria-selected', x === b)); qa('[data-sheet-body]').forEach(x => x.hidden = x.dataset.sheetBody !== sheetTab); renderSheet(); });
function chart(cv, series, { x: [x0, x1], xlabel, marks = [] }) {
  const dpr = Math.min(devicePixelRatio, 2), w = cv.clientWidth || 600, h = 260;
  cv.width = w * dpr; cv.height = h * dpr; const c = cv.getContext('2d'); c.scale(dpr, dpr);
  const pad = { l: 48, r: 52, t: 14, b: 30 };
  const X = v => pad.l + (v - x0) / (x1 - x0) * (w - pad.l - pad.r);
  c.font = '11px sans-serif'; c.strokeStyle = 'rgba(255,255,255,.08)'; c.fillStyle = '#8ea3ad';
  for (let i = 0; i <= 5; i++) { const v = x0 + (x1 - x0) * i / 5, x = X(v); c.beginPath(); c.moveTo(x, pad.t); c.lineTo(x, h - pad.b); c.stroke(); c.fillText(Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2), x - 10, h - 12); }
  c.fillText(xlabel, w / 2 - 20, h - 1);
  series.forEach((s, si) => {
    const ys = s.pts.map(p => p[1]).filter(Number.isFinite), lo = s.lo ?? Math.min(0, ...ys), hi = s.hi ?? (Math.max(...ys) * 1.1 || 1);
    const Y = v => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
    c.fillStyle = s.color; const ax = si === 0 ? 4 : w - pad.r + 6;
    for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * i / 4; c.fillText(v.toFixed(Math.abs(hi) < 10 ? 1 : 0), ax, Y(v) + 4); }
    c.fillText(s.label, si === 0 ? 4 : w - pad.r - 40, pad.t - 2);
    c.strokeStyle = s.color; c.lineWidth = 2; c.setLineDash(s.dash || []); c.beginPath();
    s.pts.forEach(([x, y], i) => { if (!Number.isFinite(y)) return; i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)); }); c.stroke(); c.setLineDash([]);
    (s.dots || []).forEach(([x, y, col]) => { c.fillStyle = col; c.beginPath(); c.arc(X(x), Y(y), 4, 0, 7); c.fill(); });
    (s.hlines || []).forEach(v => { c.strokeStyle = 'rgba(255,255,255,.3)'; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(pad.l, Y(v)); c.lineTo(w - pad.r, Y(v)); c.stroke(); c.setLineDash([]); });
  });
  marks.forEach(v => { c.strokeStyle = 'rgba(255,255,255,.5)'; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(X(v), pad.t); c.lineTo(X(v), h - pad.b); c.stroke(); c.setLineDash([]); });
}
function renderSheet() {
  if ($('sheet').hidden) return;
  if (sheetTab === 'compare') { renderMassFields(); return; }
  if (sheetTab === 'calib') { calib.renderCond(); return; }
  if (sheetTab === 'optim') { optim.cond(); return; }
  if (!last) return;
  if (sheetTab === 'blade') {
    const st = last.stations, R = active().diameter / 2000;
    chart($('blade-chart'), [
      { label: '받음각 °', color: '#ffb547', pts: st.map(s => [s.r / R, s.alpha * 180 / Math.PI]), dots: st.filter(s => s.stalled).map(s => [s.r / R, s.alpha * 180 / Math.PI, '#ff6159']), lo: Math.min(-2, ...st.map(s => s.alpha * 180 / Math.PI)), hi: Math.max(16, ...st.map(s => s.alpha * 180 / Math.PI)) },
      { label: '추력 N/m', color: '#3ee0c0', pts: st.map(s => [s.r / R, s.dT]) }
    ], { x: [0.15, 1], xlabel: 'r / R' });
    const re = st.map(s => s.Re), ma = Math.max(...st.map(s => s.M));
    $('blade-note').textContent = `레이놀즈 수 ${fmt(Math.min(...re) / 1000, 0)}k – ${fmt(Math.max(...re) / 1000, 0)}k · 최대 단면 마하 ${ma.toFixed(3)} · 빨간 점 = 실속 단면 · 단면 수 ${st.length} · 날개(또는 고리 다리) ${bladePassages() * (last.tip === 'closed' ? 2 : 1)}개 · 받음각은 무양력각 기준`;
  }
  if (sheetTab === 'perf') {
    const cur = last.curve, T = S.mass * 9.80665 / 4, r = last.rotor, aero = aeroFor(active().geo?.key);
    const bench = aero?.points || [];
    chart($('perf-chart'), [
      { label: '추력 N', color: '#3ee0c0', pts: cur.map(p => [p.rpm, p.thrust]), dots: [...bench.filter(p => p.rpm <= 12000).map(p => [p.rpm, p.thrust, '#9ff5e3']), [r.rpm, r.thrust, '#fff']], hlines: [T], lo: 0, hi: Math.max(...cur.map(p => p.thrust), ...bench.map(p => p.thrust)) * 1.1 },
      { label: '축동력 W', color: '#ffb547', pts: cur.map(p => [p.rpm, p.power]), dots: bench.filter(p => p.torque > 0 && p.rpm <= 12000).map(p => [p.rpm, p.torque * p.rpm * Math.PI / 30, '#ffd590']), lo: 0, hi: Math.max(...cur.map(p => p.power), ...bench.filter(p => p.torque > 0).map(p => p.torque * p.rpm * Math.PI / 30)) * 1.1 }
    ], { x: [1000, 12000], xlabel: 'RPM', marks: [r.rpm] });
  }
}
const massEntries = new Map();
function renderMassFields() {
  const host = $('candidate-masses');
  for (const model of models) {
    if (massEntries.has(model.id)) continue;
    const group = document.createElement('fieldset'), title = document.createElement('legend');
    title.textContent = model.name; group.append(title);
    const storeKey = 'field-mass-v1:' + model.id;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(storeKey)) || {}; } catch {}
    const fields = {};
    for (const [key, label] of [['grams','프로펠러 네 장 (g)'], ['weighed','완성 기체 (kg)']]) {
      const wrap = document.createElement('label'), input = document.createElement('input');
      input.type = 'number'; input.min = '0.001'; input.step = 'any'; input.value = saved[key] ?? '';
      wrap.append(label, input); group.append(wrap); fields[key] = input;
    }
    group.oninput = () => {
      try { localStorage.setItem(storeKey, JSON.stringify({grams:fields.grams.value, weighed:fields.weighed.value})); } catch {}
    };
    host.append(group); massEntries.set(model.id, {group,...fields});
  }
  for (const [id,entry] of massEntries) if (!models.some(m=>m.id===id)) {
    entry.group.remove(); massEntries.delete(id);
  }
}
function massValue(input) {
  return input.validity.badInput ? NaN : input.value === '' ? null : input.valueAsNumber;
}
$('run-compare').onclick = async () => {
  const btn = $('run-compare'); btn.disabled = true;
  const body = $('compare-body'); body.replaceChildren();
  const rows = [];
  const conditions = { atmosphere: atmosphere(), mode: modeSpec(), env: engineEnv(), opts: engineOpts() };
  renderMassFields();
  const useMass = $('compare-installed').checked;
  if (useMass && (!conditions.opts.quad || conditions.mode.kind !== 'hover')) {
    $('compare-note').textContent='실제 질량 비교는 4로터 자동 호버에서 실행하세요.'; btn.disabled=false; return;
  }
  let offsets;
  try { offsets = micOffsets(conditions.env,$('compare-positions').checked); }
  catch(e) { $('compare-note').textContent=e.message; btn.disabled=false; return; }
  const referenceGrams = massValue(massEntries.get('preset-01').grams);
  const useCalibration = S.calApply;
  const pendingModels = models.map(m => ({
    grams: massValue(massEntries.get(m.id).grams), weighed: massValue(massEntries.get(m.id).weighed),
    model: { ...m, loading: null },
    dimensions: { ...overrides[m.id] },
    key: [m.id, overrides[m.id]?.axis ?? m.axis ?? 'Z', overrides[m.id]?.diameter ?? m.diameter ?? 254].join('|')
  })).map(item => ({
    ...item,
    calibration: useCalibration ? calib.profileFor(item.key) : null,
    aero: useCalibration ? calib.aeroFor(item.key) : null
  }));
  for (const { model: m, dimensions, key, calibration, aero, grams, weighed } of pendingModels) {
    const tr = body.insertRow(); tr.insertCell().textContent = m.name; const cell = tr.insertCell(); cell.colSpan = 10; cell.textContent = '계산 중…';
    try {
      await ensureSource(m, dimensions);
      const geo = await ensureGeo(m);
      if (conditions.opts.quad) checkRotorSpacing(geo.R * 2);
      const mass = useMass ? candidateMass(conditions.mode.mass, referenceGrams, grams, weighed, m.id==='preset-01') : conditions.mode.mass;
      const mode = {...conditions.mode, mass};
      const samples = [];
      for (const dx of offsets) {
        const env = {...conditions.env, mx:conditions.env.mx + dx};
        samples.push(await call({type:'solve', comparison:true, key:geo.key, ...conditions, env, mode,
          calibration:geo.key===key?calibration:null, aero:geo.key===key?aero:null, geomMod: geomModFor(m)}));
      }
      const res = samples[0], M = res.scene?.metrics, strong = M?.prominent?.[0];
      const levels = samples.map(s=>s.scene?.metrics.LA);
      const feasible = res.rotor.rpm > 0 && res.rotor.rpm <= res.driveRpmLimit;
      tr.deleteCell(1);
      const vals = [geo.tip==='closed'?'고리':'자유', fmt(res.rotor.rpm,0), fmt(res.rotor.power*(conditions.opts.quad?4:1),1)+' W',
        fmt(res.rotor.FM,3), fmt(M?.LA,1), M ? fmt(M.tonalA,1)+' / '+fmt(M.broadbandA,1) : '—',
        strong ? fmt(strong.hz,0)+' Hz / '+fmt(strong.tnr,1)+' dB' : '—',
        (mode.kind==='hover'?fmt(mass,3):'—')+' / '+fmt(res.rotor.thrust,3),
        offsets.length===3?[levels[1],levels[0],levels[2]].map(v=>fmt(v,1)).join(' / '):'중심만',
        res.rotor.rpm===0?'정지':feasible?(res.driveLimitMeasured?'시험대 RPM 상한 이내':'추정 RPM 상한 이내'):'RPM 상한 초과'];
      vals[0]=(geo.direction>0?'CCW':'CW')+' · '+vals[0];
      vals.forEach(v => tr.insertCell().textContent=v);
      if(feasible && levels.every(Number.isFinite)) rows.push({tr,name:m.name,levels,LA:M.LA,P:res.rotor.power});
    } catch (e) { cell.textContent = e.message; }
  }
  const leaders=positionLeaders(rows);
  const scope=conditions.mode.kind==='rpm'?conditions.mode.rpm+' RPM':useMass?'실제 장착 질량':'공통 질량 '+conditions.mode.mass+' kg';
  const names=offsets.length===3 && leaders.length ? '중심 / 좌 / 우 최저: '+leaders.join(' → ') : '중심 최저: '+(leaders[0]??'유효 후보 없음');
  $('compare-note').textContent=scope+' · RPM 범위 내 후보 '+rows.length+'/'+pendingModels.length+' · '+names+' · 마이크 중심 ('+[conditions.env.mx,conditions.env.my,conditions.env.mz].join(', ')+') m';
  btn.disabled = false;
};

let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 4200); }

const optim = createOptimizer({
  state: S, active, ensureGeo, call, atmosphere, toast,
  async addModel(buffer, name, diameter) {
    const m = await modelFromBuffer(buffer, name, 'stl', { axis: 'Y', diameter: Math.round(diameter * 10) / 10 });
    Object.assign(m, { id: crypto.randomUUID?.() ?? String(Date.now()), type: 'upload', note: '최적 설계 · STL', loop: false });
    models.push(m); await storeModel(m); S.active = m.id;
    save(); renderProps(); syncPropFields(); schedule(0);
  }
});
const calib = createCalibration({
  call, state: S, active, ensureGeo, atmosphere, modeSpec, engineEnv, engineOpts, toast,
  status: setStatus, lastSynth: () => lastSynth, currentKey: () => active().geo?.key,
  setApply(v) { S.calApply = v; syncInputs(); save(); }, changed
});

// ---------------- Manual flight ----------------
let liveLA = null, liveBias = 0, liveBusy = false, kInfoT = 0;
const pilot = createPilot({
  S, radius: () => (active().diameter || 254) / 2000, drivePoint: operatingPoint, direction: () => active().geo?.direction || 1,
  keys(set) { qa('#keys kbd').forEach(k => k.classList.toggle('on', set.has(k.dataset.k))); },
  settle(pose) {
    Object.assign(S.env, { sx: round(pose.x), sy: round(pose.y), sz: round(pose.z), yaw: Math.round(pose.yaw * 1000) / 1000 });
    flight.h = pose.y - GEAR; syncInputs(); save(); clearHeat(); schedule(0);
  },
  live(pose) {
    if (liveBusy || !last?.scene || !active().geo) return false;
    liveBusy = true;
    call({ type: 'live', ref: last.id, key: active().geo.key, env: { ...engineEnv(), sx: pose.x, sy: pose.y, sz: pose.z, yaw: pose.yaw }, opts: engineOpts() })
      .then(r => { liveLA = r.LA + liveBias; }).catch(() => { }).finally(() => { liveBusy = false; });
    return true;
  }
});
function calibrateLive() {
  if (!last?.scene || !active().geo) return;
  liveLA = last.scene.metrics.LA; liveBias = 0;
  call({ type: 'live', ref: last.id, key: active().geo.key, env: engineEnv(), opts: engineOpts() })
    .then(r => { liveBias = last.scene.metrics.LA - r.LA; }).catch(() => { });
}
function pilotLevel() {
  const ref = last.scene.metrics.LA, rpm0 = last.rotor.rpm, rpm = pilot.state.rpm;
  return (liveLA ?? ref) + (rpm > 0 && rpm0 > 0 ? 55 * Math.log10(rpm / rpm0) : -80);
}
function flyStep(dt, now) {
  // Fixed sub-steps keep flight in real time even when the frame rate drops.
  for (let n = Math.max(1, Math.ceil(dt / 0.02)), i = 0; i < n; i++) pilot.step(dt / n);
  const p = pilot.state;
  flight.h = p.pos[1] - GEAR;
  world?.setPose({ hub: [...p.pos], height: p.pos[1], att: pilot.attitude(), rpm: p.rpm });
  const label = p.armed ? (p.pos[1] <= GEAR + 0.003 ? '수동 · 착지' : '수동 조종') : '수동 · 모터 정지';
  if ($('phase').textContent !== label) { $('phase').textContent = label; renderMeter(); }
  if (now - kInfoT > 120) {
    kInfoT = now;
    $('k-speed').textContent = Math.hypot(...p.vel).toFixed(1);
    $('k-alt').textContent = (p.pos[1] - GEAR).toFixed(2);
    $('k-yaw').textContent = String(Math.round(((-p.yaw * 180 / Math.PI) % 360 + 360) % 360));
    $('k-state').textContent = !p.armed ? '↑ 를 누르면 시동·이륙' : p.pos[1] <= GEAR + .003 && p.keys.has('ArrowUp') && !canLift() ? '추력 부족 · 상승 불가' : p.stillT > 1.2 ? '호버 유지 · 이 위치로 정밀 계산' : p.stillT > 0.3 ? '정지 — 곧 정밀 재계산' : '';
    renderTiles();
  }
}
function startManual() {
  if (S.mode !== 'quad') { toast('수동 조종은 F450 비행 모드에서 쓸 수 있습니다.'); return; }
  if (!last?.curve || last.key !== active().geo?.key) { toast('계산이 끝난 뒤 시작할 수 있습니다.'); return; }
  const y = flight.phase === 'ground' ? GEAR : GEAR + flight.h;
  pilot.enable({ pos: [S.env.sx, y, S.env.sz], yaw: S.env.yaw || 0 });
  flight.phase = 'manual';
  $('manual').setAttribute('aria-pressed', 'true'); $('keys').hidden = false;
  calibrateLive();
  world?.view('follow');
  toast('수동 조종: WASD 이동 · ↑↓ 상승/하강 · ←→ 회전. 멈추면 그 자리에서 정밀 재계산합니다.');
}
function stopManual() {
  const p = pilot.state; pilot.disable();
  $('manual').setAttribute('aria-pressed', 'false'); $('keys').hidden = true;
  world?.setState({ att: null, yaw: p.yaw });
  if (p.armed && p.pos[1] > GEAR + 0.01) {
    Object.assign(S.env, { sx: round(p.pos[0]), sy: round(p.pos[1]), sz: round(p.pos[2]), yaw: Math.round(p.yaw * 1000) / 1000 });
    flight.h = p.pos[1] - GEAR; setPhase('hover'); syncInputs(); save(); schedule(0);
  } else { Object.assign(S.env, { sx: round(p.pos[0]), sz: round(p.pos[2]), yaw: Math.round(p.yaw * 1000) / 1000 }); flight.h = 0; setPhase('ground'); save(); }
  world?.view('orbit');
}
$('manual').onclick = () => pilot.on ? stopManual() : startManual();
$('ground').onchange = e => { S.env.ground = e.target.value; changed(); };

// ---------------- Boot ----------------
(async () => {
  for (const m of await storedModels()) models.push({ ...m, note: '업로드 · ' + String(m.format).toUpperCase(), loop: false });
  for (const m of models) if (overrides[m.id] && m.source) Object.assign(m, overrides[m.id]);
  if (!models.some(m => m.id === S.active)) S.active = models[0].id;
  renderProps(); syncInputs(); syncPropFields();
  flight.h = S.mode === 'quad' ? hoverHeight() - GEAR : 0;
  setPhase(S.mode === 'quad' ? 'hover' : 'run');
  world?.setState({ wavesOn: S.waves, pathsOn: S.paths, playback: S.playback });
  try { validatePositions(); } catch { }
  world?.view('orbit', true);
  renderTiles(); renderMeter();
  requestAnimationFrame(tick);
  await ensureSource(active()).catch(e => toast(e.message));
  syncPropFields(); renderProps();
  compute();
})();


