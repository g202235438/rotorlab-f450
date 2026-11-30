// Measurement calibration UI: analyse a real hover recording, compare with the model,
// store source-correction profiles and expose the active one for predictions.
import { parseWav, encodeWav } from '../engine/measure.mjs';
import { BANDS } from '../engine/atmosphere.mjs';
import { parseBench } from '../engine/benchfit.mjs';

const KEY = 'rotorlab-calib-v1';
const $ = id => document.getElementById(id);
const P0SQ = 4e-10;
const dB = ms => ms > 0 ? 10 * Math.log10(ms / P0SQ) : NaN;
const f1 = v => Number.isFinite(v) ? v.toFixed(1) : '--';

function load() { let s = null; try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { } return { profiles: [], active: {}, aero: [], aeroActive: {}, ...(s || {}) }; }

export function createCalibration(api) {
  let store = load(), result = null, busy = false;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { api.toast('브라우저 저장소에 보정을 저장하지 못했습니다. JSON으로 내보내 두세요.'); } };
  const aeroFor = key => { const id = store.aeroActive[key]; return store.aero.find(p => p.id === id && p.key === key) || null; };
  const profileFor = key => { const id = store.active[key]; return store.profiles.find(p => p.id === id && p.key === key) || null; };

  // ---- method switch ----
  $('cal-method').onchange = e => document.querySelectorAll('[data-cal]').forEach(d => d.hidden = d.dataset.cal !== e.target.value);

  async function readWav(input, label) {
    const file = input.files?.[0];
    if (!file) return null;
    const w = parseWav(await file.arrayBuffer());
    if (w.channels > 1) api.toast(`${label}: ${w.channels}채널 중 첫 채널만 분석합니다.`);
    return { ...w, name: file.name };
  }

  $('cal-run').onclick = async () => {
    if (busy) return;
    busy = true; $('cal-run').disabled = true; $('cal-save').disabled = true;
    try {
      const rec = await readWav($('cal-rec'), '호버 녹음');
      if (!rec) throw Error('호버 녹음 WAV를 선택하세요.');
      const start = Number($('cal-start').value) || 0, duration = Number($('cal-dur').value) || 20;
      if (start + 1 > rec.seconds) throw Error(`녹음 길이가 ${rec.seconds.toFixed(1)}초입니다. 시작 시각을 줄이세요.`);
      const method = $('cal-method').value;
      const cal = { method };
      if (method === 'calibrator') {
        const c = await readWav($('cal-cal'), '교정기 녹음');
        if (!c) throw Error('교정기 WAV를 선택하거나 다른 보정 방법을 고르세요.');
        if (c.fs !== rec.fs) api.toast('교정기와 호버 녹음의 샘플레이트가 다릅니다. 같은 장비·설정인지 확인하세요.');
        Object.assign(cal, { x: c.x, fs: c.fs, ref: Number($('cal-ref').value) });
      } else if (method === 'meter') {
        cal.LAeq = Number($('cal-meter').value);
        if (!Number.isFinite(cal.LAeq) || !$('cal-meter').value) throw Error('소음계 LAeq 값을 입력하세요.');
      } else {
        cal.dB = Number($('cal-offset').value);
        if (!$('cal-offset').value || !Number.isFinite(cal.dB)) throw Error('보정 상수를 입력하세요.');
      }
      const bgw = await readWav($('cal-bg'), '배경 녹음');
      if (bgw && bgw.fs !== rec.fs) throw Error('배경 녹음의 샘플레이트가 호버 녹음과 다릅니다. 같은 장비·설정으로 녹음하세요.');
      const m = api.active(), geo = await api.ensureGeo(m);
      api.status('busy', '실측 녹음 분석 · RPM 검출 · 보정 계산 중…');
      const res = await api.call({
        type: 'calibrate', key: geo.key, atmosphere: api.atmosphere(), mode: api.modeSpec(), env: api.engineEnv(), opts: api.engineOpts(),
        rec: { x: rec.x, fs: rec.fs, start, duration }, bg: bgw ? { x: bgw.x, fs: bgw.fs } : null, cal,
        rpmOverride: Number($('cal-rpm').value) || 0, aero: aeroFor(geo.key)
      });
      result = { ...res, propName: m.name, recName: rec.name, clipped: res.measured.clipped };
      render();
      $('cal-save').disabled = false;
      api.status('ok', `보정 계산 완료 · 측정 ${f1(res.measured.LAeq)} / 모델 ${f1(res.predicted.LA)} dB(A)`);
    } catch (e) { console.error(e); api.status('error', e.message); api.toast(e.message); }
    finally { busy = false; $('cal-run').disabled = false; }
  };

  function render() {
    const r = result; if (!r) return;
    const p = r.profile, d = r.predicted.LA - r.measured.LAeq;
    const rpmErr = p.rpmMeasured ? (r.rpmModel / p.rpmMeasured - 1) * 100 : null;
    const warn = [];
    if (r.clipped > 1e-4) warn.push('녹음에 클리핑이 있습니다');
    if (p.aeroId) warn.push('공력은 저장된 추력 시험대 보정을 사용했습니다 (모델 RPM과의 차이는 질량·설치 효과를 뜻합니다)');
    if (!p.rpmMeasured) warn.push(`RPM 자동 검출 신뢰도 낮음(${f1(r.detection.confidence)}) — 실측 RPM을 입력하면 정확해집니다`);
    if (!r.measured.bgBands) warn.push('배경 녹음이 없어 배경 소음이 광대역 보정에 섞일 수 있습니다');
    const card = (k, v, sub, cls = '') => `<div class="card ${cls}"><small>${k}</small><b>${v}</b><em>${sub}</em></div>`;
    $('cal-cards').innerHTML =
      card('측정 LAeq', f1(r.measured.LAeq), `dB(A) · ${r.measured.seconds.toFixed(1)} s`) +
      card('모델 (보정 전)', f1(r.predicted.LA), `오차 ${d > 0 ? '+' : ''}${f1(d)} dB`, Math.abs(d) > 3 ? 'warn' : 'good') +
      card('보정 후', f1(r.after.LA), `잔차 ${f1(r.after.LA - r.measured.LAeq)} dB`, 'good') +
      card('회전수', p.rpmMeasured ? Math.round(p.rpmMeasured).toLocaleString() : '--', p.rpmMeasured ? `모델 ${Math.round(r.rpmModel).toLocaleString()} (${rpmErr > 0 ? '+' : ''}${f1(rpmErr)}%) · ${p.liftScale ? '양력 ×' + p.liftScale.toFixed(3) : '시험대 공력'}` : '검출 실패', p.rpmMeasured ? '' : 'warn') +
      (warn.length ? `<p class="fine" style="color:var(--amber)">⚠ ${warn.join(' · ')}</p>` : '') +
      `<p class="fine">음압 보정 ${p.method === 'calibrator' ? '교정기' : p.method === 'meter' ? '소음계 LAeq' : '직접 입력'} · 상수 ${p.offsetDb.toFixed(2)} dB · ${r.recName}</p>`;
    drawBands(r); drawTones(r);
  }

  function axes(c, w, h, pad, lo, hi, label) {
    c.font = '10px ' + getComputedStyle(document.body).getPropertyValue('--mono'); c.fillStyle = '#5f7480'; c.strokeStyle = 'rgba(255,255,255,.06)';
    const Y = v => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
    for (let v = lo; v <= hi; v += 10) { c.beginPath(); c.moveTo(pad.l, Y(v)); c.lineTo(w - pad.r, Y(v)); c.stroke(); c.fillText(v, 3, Y(v) + 3); }
    c.fillText(label, pad.l, 10);
    return Y;
  }
  function canvas(el, h) { const dpr = Math.min(devicePixelRatio, 2), w = el.clientWidth || 600; el.width = w * dpr; el.height = h * dpr; const c = el.getContext('2d'); c.scale(dpr, dpr); c.clearRect(0, 0, w, h); return [c, w]; }
  function drawBands(r) {
    const h = 210, [c, w] = canvas($('cal-chart'), h), pad = { l: 30, r: 8, t: 16, b: 18 };
    const idx = BANDS.map((b, i) => i).filter(i => BANDS[i].fc >= 45);
    const meas = idx.map(i => dB(r.measured.bands[i])), pred = idx.map(i => dB(r.predicted.bands[i])), after = idx.map(i => dB(r.after.bands[i]));
    const all = [...meas, ...pred].filter(Number.isFinite), hi = Math.ceil((Math.max(...all) + 3) / 10) * 10, lo = hi - 60;
    const Y = axes(c, w, h, pad, lo, hi, '1/3 옥타브 dB (Z) · 막대 = 측정 · 주황 점선 = 보정 전 모델 · 청록 = 보정 후');
    const bw = (w - pad.l - pad.r) / idx.length, X = j => pad.l + (j + .5) * bw;
    idx.forEach((i, j) => {
      if (!Number.isFinite(meas[j])) return;
      c.fillStyle = r.measured.reliable[i] ? 'rgba(111,180,255,.55)' : 'rgba(111,180,255,.2)';
      c.fillRect(X(j) - bw / 2 + 1, Y(meas[j]), bw - 2, h - pad.b - Y(meas[j]));
    });
    const line = (arr, color, dash) => { c.strokeStyle = color; c.lineWidth = 2; c.setLineDash(dash); c.beginPath(); arr.forEach((v, j) => { if (Number.isFinite(v)) j ? c.lineTo(X(j), Y(v)) : c.moveTo(X(j), Y(v)); }); c.stroke(); c.setLineDash([]); };
    line(pred, '#ffb547', [5, 4]); line(after, '#3ee0c0', []);
    c.fillStyle = '#5f7480';
    idx.forEach((i, j) => { if ([63, 250, 1000, 4000, 16000].includes(BANDS[i].label)) c.fillText(BANDS[i].label >= 1000 ? BANDS[i].label / 1000 + 'k' : BANDS[i].label, X(j) - 8, h - 5); });
  }
  function drawTones(r) {
    const h = 130, [c, w] = canvas($('cal-tones'), h), pad = { l: 30, r: 8, t: 16, b: 18 };
    const n = 10, meas = [], pred = [];
    for (let k = 1; k <= n; k++) {
      const m = r.measured.tones.find(t => t.h === k), p = r.predicted.tones[k * r.passes - 1];
      meas.push(m?.ms ? dB(m.ms) : NaN); pred.push(p ? dB(p.rms ** 2) : NaN);
    }
    const all = [...meas, ...pred].filter(Number.isFinite);
    if (!all.length) return;
    const hi = Math.ceil((Math.max(...all) + 3) / 10) * 10, lo = hi - 50;
    const Y = axes(c, w, h, pad, lo, hi, 'BPF 배음별 톤 레벨 dB · 파랑 = 측정 · 주황 = 보정 전 모델 (흐린 칸 = 측정에서 톤 미검출)');
    const bw = (w - pad.l - pad.r) / n;
    for (let k = 0; k < n; k++) {
      const x = pad.l + k * bw;
      if (Number.isFinite(meas[k])) { c.fillStyle = 'rgba(111,180,255,.75)'; c.fillRect(x + bw * .15, Y(meas[k]), bw * .33, h - pad.b - Y(meas[k])); }
      else { c.fillStyle = 'rgba(255,255,255,.04)'; c.fillRect(x + 2, pad.t, bw - 4, h - pad.t - pad.b); }
      if (Number.isFinite(pred[k])) { c.fillStyle = 'rgba(255,181,71,.85)'; c.fillRect(x + bw * .52, Y(pred[k]), bw * .33, h - pad.b - Y(pred[k])); }
      c.fillStyle = '#5f7480'; c.fillText('×' + (k + 1), x + bw * .35, h - 5);
    }
  }

  $('cal-save').onclick = () => {
    if (!result) return;
    const p = result.profile, id = crypto.randomUUID?.() ?? String(Date.now());
    const name = `${result.propName} · ${new Date().toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
    store.profiles.push({ ...p, id, name, propName: result.propName, recName: result.recName });
    store.active[p.key] = id; save();
    $('cal-save').disabled = true;
    api.toast('보정을 저장하고 이 도안에 적용했습니다.');
    api.setApply(true); renderList(); api.changed();
  };

  function renderList() {
    const key = api.currentKey(), ul = $('cal-list');
    ul.innerHTML = store.profiles.length ? '' : '<li><span class="fine">아직 저장된 보정이 없습니다.</span></li>';
    for (const p of [...store.profiles].reverse()) {
      const on = store.active[p.key] === p.id, mine = p.key === key;
      const li = document.createElement('li'); li.className = on && mine ? 'on' : '';
      li.innerHTML = `<span>${on ? '● ' : ''}${esc(p.name)}</span><span class="fine">측정 ${f1(p.measuredLA)} · 모델 ${f1(p.predictedLA)} dB(A) · ${p.liftScale ? '양력 ×' + p.liftScale.toFixed(3) : '시험대 공력 기반'}${mine ? '' : ' · 다른 도안/직경'}</span><span><button class="ghost" data-use="${p.id}" ${mine ? '' : 'disabled'}>${on ? '사용 중' : '사용'}</button> <button class="ghost" data-del="${p.id}">삭제</button></span>`;
      ul.append(li);
    }
    ul.querySelectorAll('[data-use]').forEach(b => b.onclick = () => { const p = store.profiles.find(x => x.id === b.dataset.use); store.active[p.key] = p.id; save(); api.setApply(true); renderList(); api.changed(); });
    ul.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
      const p = store.profiles.find(x => x.id === b.dataset.del);
      if (!confirm(`'${p.name}' 보정을 삭제할까요? 되돌릴 수 없습니다.`)) return;
      store.profiles = store.profiles.filter(x => x !== p); if (store.active[p.key] === p.id) delete store.active[p.key];
      save(); renderList(); api.changed();
    });
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  $('cal-export').onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'RotorLab_실측보정.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  $('cal-import').onchange = async e => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      const list = (data.profiles || []).filter(p => p.key && Array.isArray(p.tonal) && Array.isArray(p.broadband));
      const aeroList = (data.aero || []).filter(p => p.key && p.liftScale > 0);
      if (!list.length && !aeroList.length) throw Error('보정 프로필을 찾지 못했습니다.');
      const knownA = new Set(store.aero.map(p => p.id));
      for (const p of aeroList) if (!knownA.has(p.id)) store.aero.push(p);
      for (const [k, v] of Object.entries(data.aeroActive || {})) if (!store.aeroActive[k]) store.aeroActive[k] = v;
      const known = new Set(store.profiles.map(p => p.id));
      for (const p of list) if (!known.has(p.id)) store.profiles.push(p);
      for (const [k, v] of Object.entries(data.active || {})) if (!store.active[k]) store.active[k] = v;
      save(); renderList(); api.changed(); api.toast(`소음 보정 ${list.length}개, 공력 보정 ${aeroList.length}개를 가져왔습니다.`); renderAeroList();
    } catch (err) { api.toast('가져오기 실패: ' + err.message); }
    e.target.value = '';
  };
  $('cal-demo').onclick = () => {
    const s = api.lastSynth();
    if (!s) { api.toast('먼저 호버 소음 계산이 끝나야 합니다.'); return; }
    const url = URL.createObjectURL(new Blob([encodeWav(s.z, s.fs)], { type: 'audio/wav' }));
    const a = document.createElement('a'); a.href = url; a.download = 'RotorLab_가상녹음_보정상수_93.98dB.wav'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 4000);
    $('cal-method').value = 'offset'; $('cal-method').dispatchEvent(new Event('change')); $('cal-offset').value = '93.98';
    api.toast('가상 녹음(1.0 = 1 Pa)을 내려받았습니다. 보정 상수 93.98 dB로 설정해 두었습니다. 모델과 같은 신호이므로 보정값은 0 근처가 나와야 합니다.');
  };


  // ================= Thrust stand (aerodynamics) =================
  document.querySelectorAll('#cal-switch button').forEach(b => b.onclick = () => {
    document.querySelectorAll('#cal-switch button').forEach(x => x.setAttribute('aria-pressed', x === b));
    document.querySelectorAll('[data-pane-body]').forEach(d => d.hidden = d.dataset.paneBody !== b.dataset.pane);
  });
  let benchParsed = null, benchFit = null, parseTimer;
  function preview() {
    benchParsed = null;
    const text = $('bench-text').value;
    if (!text.trim()) { $('bench-parse').textContent = ''; return; }
    try {
      const p = parseBench(text, { thrustUnit: $('bench-tu').value, torqueUnit: $('bench-qu').value });
      benchParsed = p;
      const withQ = p.points.filter(x => x.torque > 0).length, withE = p.points.filter(x => x.elec > 0).length;
      $('bench-parse').textContent = `${p.rows}행 → RPM ${p.points.length}단계 (${Math.round(p.points[0].rpm)}–${Math.round(p.points.at(-1).rpm)}) · 추력 ${p.units.thrust}${withQ ? ` · 토크 ${p.units.torque} ${withQ}점` : ' · 토크 없음'}${withE ? ` · 전력 ${withE}점` : ' · 전압·전류 없음'}${p.hasHeader ? '' : ' · 머리글 없음(순서 해석)'}`;
      $('bench-parse').style.color = '';
    } catch (e) { $('bench-parse').textContent = e.message; $('bench-parse').style.color = 'var(--amber)'; }
  }
  const schedulePreview = () => { clearTimeout(parseTimer); parseTimer = setTimeout(preview, 250); };
  $('bench-text').oninput = schedulePreview; $('bench-tu').onchange = preview; $('bench-qu').onchange = preview;
  $('bench-file').onchange = async e => { const f = e.target.files?.[0]; if (!f) return; $('bench-text').value = await f.text(); preview(); };
  $('bench-demo').onclick = async () => {
    try {
      const geo = await api.ensureGeo(api.active());
      const r = await api.call({ type: 'bench-demo', key: geo.key, atmosphere: api.atmosphere() });
      $('bench-text').value = r.text; $('bench-tu').value = 'auto'; $('bench-qu').value = 'auto'; preview();
      api.toast('가상 시험대 기록을 채웠습니다 (실제 양력 ×0.88, 항력 ×1.3, 효율 72%로 만든 값). 공력 보정 계산을 눌러 복원되는지 확인하세요.');
    } catch (e) { api.toast(e.message); }
  };
  $('bench-run').onclick = async () => {
    if (busy) return;
    preview();
    if (!benchParsed) { api.toast($('bench-parse').textContent || '시험대 데이터를 넣으세요.'); return; }
    busy = true; $('bench-run').disabled = true; $('bench-save').disabled = true;
    try {
      const m = api.active(), geo = await api.ensureGeo(m);
      api.status('busy', '시험대 데이터로 양력·항력 배율 맞추는 중…');
      const r = await api.call({ type: 'bench-fit', key: geo.key, atmosphere: api.atmosphere(), points: benchParsed.points, fitDrag: $('bench-drag').checked });
      benchFit = { ...r, key: geo.key, propName: m.name, points: benchParsed.points, units: benchParsed.units };
      renderBench(); $('bench-save').disabled = false;
      api.status('ok', `공력 보정 계산 완료 · 양력 ×${r.liftScale.toFixed(3)} · 항력 ×${r.dragScale.toFixed(3)}`);
    } catch (e) { console.error(e); api.status('error', e.message); api.toast(e.message); }
    finally { busy = false; $('bench-run').disabled = false; }
  };
  const pctTxt = v => v == null ? '--' : v.toFixed(1) + '%';
  function renderBench() {
    const r = benchFit; if (!r) return;
    const etas = r.eta.filter(e => e.eta > 0 && e.eta <= 1).map(e => e.eta * 100);
    const card = (k, v, sub, cls = '') => `<div class="card ${cls}"><small>${k}</small><b>${v}</b><em>${sub}</em></div>`;
    $('bench-cards').innerHTML =
      card('양력 배율', '×' + r.liftScale.toFixed(3), `추력 오차 ${pctTxt(r.error.thrustBefore)} → ${pctTxt(r.error.thrustAfter)}`, 'good') +
      card('항력 배율', r.fitDrag ? '×' + r.dragScale.toFixed(3) : '—', r.fitDrag ? `토크 오차 ${pctTxt(r.error.torqueBefore)} → ${pctTxt(r.error.torqueAfter)}` : '토크 데이터 없음', r.fitDrag ? 'good' : '') +
      card('모터+ESC 효율', etas.length ? `${Math.min(...etas).toFixed(0)}–${Math.max(...etas).toFixed(0)}%` : '—', etas.length ? `${etas.length}점 · ${r.eta.some(e => e.measuredTorque) ? '실측 토크' : '모델 토크'} 기준` : '전압·전류 없음') +
      card('측정점', r.points.length, `RPM ${Math.round(r.points[0].rpm)}–${Math.round(r.points.at(-1).rpm)}`) +
      (r.warnings.length ? `<p class="fine" style="color:var(--amber)">⚠ ${r.warnings.join(' · ')}</p>` : '');
    drawBench(r); drawEta(r);
  }
  function drawBench(r) {
    const h = 220, [c, w] = canvas($('bench-chart'), h), pad = { l: 40, r: 52, t: 18, b: 22 };
    const xmax = Math.max(...r.curve.map(p => p.rpm)), X = v => pad.l + v / xmax * (w - pad.l - pad.r);
    const tmax = Math.max(...r.points.map(p => p.thrust), ...r.curve.map(p => Math.max(p.before.thrust, p.after.thrust))) * 1.08;
    const qv = r.points.map(p => p.torque).filter(v => v > 0), qmax = Math.max(...qv, ...r.curve.map(p => Math.max(p.before.torque, p.after.torque))) * 1.08;
    const YT = v => pad.t + (1 - v / tmax) * (h - pad.t - pad.b), YQ = v => pad.t + (1 - v / qmax) * (h - pad.t - pad.b);
    c.font = '10px ' + getComputedStyle(document.body).getPropertyValue('--mono'); c.strokeStyle = 'rgba(255,255,255,.06)';
    for (let i = 0; i <= 4; i++) { const y = pad.t + i / 4 * (h - pad.t - pad.b); c.beginPath(); c.moveTo(pad.l, y); c.lineTo(w - pad.r, y); c.stroke(); c.fillStyle = '#3ee0c0'; c.fillText((tmax * (1 - i / 4)).toFixed(1), 4, y + 3); c.fillStyle = '#ffb547'; c.fillText((qmax * (1 - i / 4)).toFixed(3), w - pad.r + 4, y + 3); }
    c.fillStyle = '#5f7480'; for (let i = 0; i <= 4; i++) { const v = xmax * i / 4; c.fillText(Math.round(v), X(v) - 12, h - 6); }
    c.fillText('추력 N (청록) · 토크 N·m (주황) · 점 = 시험대 · 점선 = 보정 전 · 실선 = 보정 후 · 가로축 RPM', pad.l, 11);
    const line = (key, Y, color, dash) => { c.strokeStyle = color; c.lineWidth = 2; c.setLineDash(dash); c.beginPath(); r.curve.forEach((p, i) => { const v = key(p); i ? c.lineTo(X(p.rpm), Y(v)) : c.moveTo(X(p.rpm), Y(v)); }); c.stroke(); c.setLineDash([]); };
    line(p => p.before.thrust, YT, 'rgba(62,224,192,.55)', [5, 4]); line(p => p.after.thrust, YT, '#3ee0c0', []);
    line(p => p.before.torque, YQ, 'rgba(255,181,71,.55)', [5, 4]); line(p => p.after.torque, YQ, '#ffb547', []);
    for (const p of r.points) {
      c.fillStyle = '#e7f1f3'; c.beginPath(); c.arc(X(p.rpm), YT(p.thrust), 3.5, 0, 7); c.fill();
      if (p.torque > 0) { c.fillStyle = '#ffd590'; c.fillRect(X(p.rpm) - 3, YQ(p.torque) - 3, 6, 6); }
    }
  }
  function drawEta(r) {
    const h = 120, [c, w] = canvas($('bench-eta'), h), pad = { l: 40, r: 52, t: 18, b: 20 };
    const pts = r.eta.filter(e => e.eta > 0);
    c.font = '10px ' + getComputedStyle(document.body).getPropertyValue('--mono'); c.fillStyle = '#5f7480';
    if (!pts.length) { c.fillText('전압·전류(또는 전력) 열이 있으면 모터+ESC 효율을 표시합니다.', pad.l, h / 2); return; }
    const xmax = Math.max(...r.curve.map(p => p.rpm)), X = v => pad.l + v / xmax * (w - pad.l - pad.r), Y = v => pad.t + (1 - v) * (h - pad.t - pad.b);
    c.strokeStyle = 'rgba(255,255,255,.06)';
    for (const v of [0, .25, .5, .75, 1]) { c.beginPath(); c.moveTo(pad.l, Y(v)); c.lineTo(w - pad.r, Y(v)); c.stroke(); c.fillText((v * 100) + '%', 4, Y(v) + 3); }
    c.fillText('모터+ESC 효율 = 축동력 ÷ 전기 입력 (축동력: 실측 토크 × ω, 없으면 보정 모델 토크)', pad.l, 11);
    c.strokeStyle = '#6fb4ff'; c.lineWidth = 2; c.beginPath(); pts.forEach((p, i) => { const v = Math.min(1.05, p.eta); i ? c.lineTo(X(p.rpm), Y(v)) : c.moveTo(X(p.rpm), Y(v)); }); c.stroke();
    for (const p of pts) { c.fillStyle = p.eta > 1 ? '#ff6159' : '#6fb4ff'; c.beginPath(); c.arc(X(p.rpm), Y(Math.min(1.05, p.eta)), 3, 0, 7); c.fill(); }
  }
  $('bench-save').onclick = () => {
    const r = benchFit; if (!r) return;
    const id = crypto.randomUUID?.() ?? String(Date.now());
    const name = `${r.propName} 시험대 · ${new Date().toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
    store.aero.push({ id, key: r.key, name, propName: r.propName, created: new Date().toISOString(), liftScale: r.liftScale, dragScale: r.dragScale, fitDrag: r.fitDrag, error: r.error, eta: r.eta, points: r.points.map(({ rpm, thrust, torque, elec }) => ({ rpm, thrust, torque, elec })), atmosphere: api.atmosphere() });
    store.aeroActive[r.key] = id; save();
    $('bench-save').disabled = true;
    api.setApply(true); renderAeroList(); api.changed();
    api.toast('공력 보정을 저장하고 적용했습니다. 이어서 ② 호버 녹음으로 소음을 보정하면 이 공력 위에서 계산합니다.');
  };
  function renderAeroList() {
    const key = api.currentKey(), ul = $('bench-list');
    ul.innerHTML = store.aero.length ? '' : '<li><span class="fine">아직 저장된 공력 보정이 없습니다.</span></li>';
    for (const p of [...store.aero].reverse()) {
      const on = store.aeroActive[p.key] === p.id, mine = p.key === key;
      const li = document.createElement('li'); li.className = on && mine ? 'on' : '';
      li.innerHTML = `<span>${on ? '● ' : ''}${esc(p.name)}</span><span class="fine">양력 ×${p.liftScale.toFixed(3)} · 항력 ${p.fitDrag ? '×' + p.dragScale.toFixed(3) : '—'} · 추력 오차 ${pctTxt(p.error?.thrustAfter)}${mine ? '' : ' · 다른 도안/직경'}</span><span><button class="ghost" data-ause="${p.id}" ${mine ? '' : 'disabled'}>${on ? '사용 중' : '사용'}</button> <button class="ghost" data-adel="${p.id}">삭제</button></span>`;
      ul.append(li);
    }
    ul.querySelectorAll('[data-ause]').forEach(b => b.onclick = () => { const p = store.aero.find(x => x.id === b.dataset.ause); store.aeroActive[p.key] = p.id; save(); api.setApply(true); renderAeroList(); api.changed(); });
    ul.querySelectorAll('[data-adel]').forEach(b => b.onclick = () => {
      const p = store.aero.find(x => x.id === b.dataset.adel);
      if (!confirm(`'${p.name}' 공력 보정을 삭제할까요? 되돌릴 수 없습니다.`)) return;
      store.aero = store.aero.filter(x => x !== p); if (store.aeroActive[p.key] === p.id) delete store.aeroActive[p.key];
      save(); renderAeroList(); api.changed();
    });
  }

  return {
    profileFor, aeroFor,
    renderCond() {
      const e = api.state.env, m = api.active();
      $('cal-cond').innerHTML = `<b>측정 조건 = 현재 설정</b><br>${esc(m.name)} · ${api.state.mode === 'quad' ? `F450 호버 ${api.state.mass} kg` : '단일 모터 벤치'} · 방 ${e.width}×${e.length}×${e.height} m<br>기체 (${e.sx}, ${e.sy}, ${e.sz}) · 마이크 (${e.mx}, ${e.my}, ${e.mz}) m · 직선거리 ${Math.hypot(e.mx - e.sx, e.my - e.sy, e.mz - e.sz).toFixed(2)} m`;
      renderList(); renderAeroList();
      $('bench-cond').innerHTML = `<b>시험 대상 = 현재 선택 도안</b><br>${esc(m.name)} · Ø${m.diameter} mm · 회전축 ${m.axis}<br>공기 ${api.state.air.temperature} °C · ${api.state.air.hpa} hPa · 습도 ${api.state.air.humidity}% (환경 탭 값 사용)`;
    },
    info(key) {
      const a = aeroFor(key);
      $('aero-info').textContent = a ? `공력: ${a.name} · 양력 ×${a.liftScale.toFixed(3)} · 항력 ${a.fitDrag ? '×' + a.dragScale.toFixed(3) : '—'}` : '공력: 추력 시험대 보정 없음 (분석 → 실측 보정 ①).';
      const p = profileFor(key);
      $('cal-info').textContent = p ? `${p.name} · 측정 ${f1(p.measuredLA)} / 보정 전 모델 ${f1(p.predictedLA)} dB(A) · 양력 ×${(p.liftScale || 1).toFixed(3)}` : '이 도안의 보정이 없습니다. 분석 → 실측 보정에서 녹음으로 만드세요.';
    }
  };
}
