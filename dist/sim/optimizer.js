// "최적 설계" tab: runs the propeller optimiser in its own worker, shows progress and ranked
// designs, draws the blade planform/twist, and turns a design into a real STL in the library.
import { paramMesh, stlFromTriangles, chordAt, betaAt } from '../engine/paramprop.mjs';

const $ = id => document.getElementById(id);
const f1 = v => Number.isFinite(v) ? v.toFixed(1) : '--';

export function createOptimizer(api) {
  let worker = null, running = false, history = {}, results = [], baseline = null, selected = 0;
  const colors = { 2: '#6fb4ff', 3: '#3ee0c0', 4: '#ffb547', 5: '#ff6fa8' };
  $('opt-weight').oninput = e => { $('opt-weight-out').textContent = Number(e.target.value).toFixed(2); };
  $('opt-weight-out').textContent = Number($('opt-weight').value).toFixed(2);

  function cond() {
    const S = api.state, m = api.active();
    $('opt-cond').innerHTML = `<b>기준 = 현재 선택 도안</b><br>${m.name} · 총 ${S.mass} kg 호버 · 모터 ${S.motorKV} KV · ${S.cells}S (최대 약 ${Math.round(S.motorKV * S.cells * 3.7 * 0.82).toLocaleString()} RPM)<br>F450 인접 로터 겹침 한계: 지름 318 mm 미만`;
  }

  $('opt-run').onclick = async () => {
    if (running) return;
    const S = api.state, blades = [...document.querySelectorAll('[data-blades]')].filter(c => c.checked).map(c => Number(c.dataset.blades));
    const Dmin = Number($('opt-dmin').value), Dmax = Math.min(317, Number($('opt-dmax').value));
    if (!blades.length) { api.toast('날개 수를 하나 이상 고르세요.'); return; }
    if (!(Dmin >= 120 && Dmax > Dmin)) { api.toast('지름 범위를 확인하세요.'); return; }
    running = true; history = {}; results = []; baseline = null; selected = 0;
    $('opt-run').disabled = true; $('opt-stop').disabled = false; $('opt-body').replaceChildren(); $('opt-note').textContent = '';
    $('opt-progress').textContent = '현재 도안 기준값 계산 중…';
    let base = null;
    try { const m = api.active(), geo = await api.ensureGeo(m); base = await api.call({ type: 'stations', key: geo.key }); }
    catch (e) { api.toast('현재 도안을 기준으로 쓰지 못했습니다: ' + e.message); }
    worker = new Worker(new URL('../engine/opt-worker.mjs', import.meta.url), { type: 'module' });
    const t0 = performance.now();
    worker.onmessage = ({ data }) => {
      if (data.type === 'baseline') { baseline = data.baseline; drawChart(); }
      if (data.type === 'progress') {
        (history[data.B] ||= []).push(data.best.J);
        const done = Object.values(history).reduce((s, h) => s + h.length, 0), total = blades.length * data.generations;
        $('opt-progress').textContent = `${data.B}엽 ${data.gen}/${data.generations}세대 · 지금까지 최저 ${f1(data.best.LA)} dB(A) · 설계 ${data.evals}개 평가 · ${Math.round((performance.now() - t0) / 1000)}초 · 진행 ${Math.round(done / total * 100)}%`;
        drawChart();
      }
      if (data.type === 'done') { results = data.results; finish(); renderTable(); drawShape(); }
      if (data.type === 'error') { api.toast('최적화 오류: ' + data.message); finish(); }
    };
    worker.postMessage({
      type: 'run', atmosphere: api.atmosphere(), baseline: base && base.geo ? { stations: base.stations, geo: base.geo } : null,
      ctx: {
        mass: S.mass, rpmLimit: S.motorKV * S.cells * 3.7 * 0.82, minChordMm: Number($('opt-minchord').value), maxStall: Number($('opt-stall').value) / 100,
        maxPowerRatio: Number($('opt-power').value) / 100, powerWeight: Number($('opt-weight').value), Dmin, Dmax, blades,
        generations: Number($('opt-gens').value), seed: 1 + Math.floor(Math.random() * 1e6),
        opts: { motor: S.motorOn ? { pairs: S.motorPairs, LwA: S.motorLwA } : null, armWidth: S.armWidth / 1000, armDrop: S.armDrop / 1000 }
      }
    });
  };
  function finish() { running = false; worker?.terminate(); worker = null; $('opt-run').disabled = false; $('opt-stop').disabled = true; if (results.length) $('opt-progress').textContent += ' · 완료'; }
  $('opt-stop').onclick = () => { if (!running) return; finish(); $('opt-progress').textContent = '중지했습니다.'; };

  function drawChart() {
    const cv = $('opt-chart'), dpr = Math.min(devicePixelRatio, 2), w = cv.clientWidth || 600, h = 150;
    cv.width = w * dpr; cv.height = h * dpr; const c = cv.getContext('2d'); c.scale(dpr, dpr);
    const all = Object.values(history).flat().filter(v => v < 150);
    if (baseline?.ok) all.push(baseline.LA);
    if (!all.length) return;
    const lo = Math.floor(Math.min(...all) - 1), hi = Math.ceil(Math.max(...all) + 1), n = Math.max(...Object.values(history).map(a => a.length), 2);
    const X = i => 36 + i / (n - 1) * (w - 46), Y = v => 14 + (1 - (v - lo) / (hi - lo)) * (h - 34);
    c.font = '10px ' + getComputedStyle(document.body).getPropertyValue('--mono'); c.fillStyle = '#5f7480'; c.strokeStyle = 'rgba(255,255,255,.06)';
    for (let v = lo; v <= hi; v += Math.max(1, Math.round((hi - lo) / 5))) { c.beginPath(); c.moveTo(36, Y(v)); c.lineTo(w - 10, Y(v)); c.stroke(); c.fillText(v, 4, Y(v) + 3); }
    c.fillText('세대별 최저 비용(≈ dB(A)) · 점선 = 현재 도안', 36, 10);
    if (baseline?.ok) { c.strokeStyle = 'rgba(255,255,255,.55)'; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(36, Y(baseline.LA)); c.lineTo(w - 10, Y(baseline.LA)); c.stroke(); c.setLineDash([]); }
    for (const [B, hist] of Object.entries(history)) {
      c.strokeStyle = colors[B]; c.lineWidth = 2; c.beginPath();
      hist.forEach((v, i) => { const y = Y(Math.min(v, hi)); i ? c.lineTo(X(i), y) : c.moveTo(X(i), y); }); c.stroke();
      c.fillStyle = colors[B]; c.fillText(B + '엽', X(hist.length - 1) - 18, Y(Math.min(hist.at(-1), hi)) - 4);
    }
  }

  function renderTable() {
    const body = $('opt-body'); body.replaceChildren();
    const rows = baseline?.ok ? [{ base: true, e: baseline }] : [];
    results.forEach((r, i) => rows.push({ r, i, e: r.precise || r.e }));
    for (const row of rows) {
      const tr = body.insertRow(), e = row.e, p = row.r?.params;
      const delta = !row.base && baseline?.ok && e?.ok ? e.LA - baseline.LA : null;
      const cells = row.base
        ? ['현재', '—', '—', '—', Math.round(e.rpm).toLocaleString(), f1(e.power) + ' W', f1(e.LA), e.levels.map(f1).join(' / '), '기준']
        : [row.i + 1, p.B, Math.round(p.D) + ' mm', p.PD.toFixed(2), e?.ok ? Math.round(e.rpm).toLocaleString() : '--', e?.ok ? f1(e.power) + ' W' : '--', e?.ok ? f1(e.LA) : '--', e?.ok ? e.levels.map(f1).join(' / ') : (row.r.pen?.map(q => q[0]).join(', ') || '--'), delta == null ? '--' : (delta > 0 ? '+' : '') + delta.toFixed(1) + ' dB'];
      cells.forEach((v, k) => { const td = tr.insertCell(); td.textContent = v; if (k === 8 && delta != null && delta < 0) td.className = 'good'; });
      const act = tr.insertCell();
      if (!row.base && e?.ok) {
        const add = document.createElement('button'); add.className = 'ghost'; add.textContent = '도안 목록에 추가'; add.onclick = ev => { ev.stopPropagation(); addToLibrary(row.r); };
        const stl = document.createElement('button'); stl.className = 'ghost'; stl.textContent = 'STL'; stl.onclick = ev => { ev.stopPropagation(); downloadStl(row.r); };
        act.append(add, ' ', stl);
        tr.onclick = () => { selected = row.i; [...body.rows].forEach(x => x.classList.toggle('sel', x === tr)); drawShape(); };
        if (row.i === selected) tr.classList.add('sel');
      }
    }
    const best = results[0];
    if (best?.precise?.ok && baseline?.ok) {
      const p = best.params, e = best.precise;
      $('opt-note').textContent = `최적: ${p.B}엽 · 지름 ${Math.round(p.D)} mm · 피치 ${(p.PD * p.D).toFixed(0)} mm (P/D ${p.PD.toFixed(2)}) · 캠버 ${(p.camber * 100).toFixed(1)}% · 두께 ${(p.tc * 100).toFixed(1)}% · 호버 ${Math.round(e.rpm)} RPM · 실속 ${Math.round(e.stall * 100)}% · FM ${e.FM.toFixed(2)}. 모델 예측이므로 STL로 출력해 추력 시험대와 녹음으로 확인하세요.`;
    }
  }

  function drawShape() {
    const r = results[selected]; if (!r) return;
    const p = r.params, cv = $('opt-shape'), dpr = Math.min(devicePixelRatio, 2), w = cv.clientWidth || 600, h = 170;
    cv.width = w * dpr; cv.height = h * dpr; const c = cv.getContext('2d'); c.scale(dpr, dpr);
    c.font = '10px ' + getComputedStyle(document.body).getPropertyValue('--mono');
    // Planform (top view of one blade) on the left, chord & pitch-angle curves on the right.
    const half = w * 0.45, R = p.D / 2, sx = (half - 30) / R;
    c.fillStyle = '#5f7480'; c.fillText(`${p.B}엽 날개 평면형 (위에서 본 모습, mm)`, 8, 12);
    c.save(); c.translate(14, h / 2);
    c.fillStyle = 'rgba(62,224,192,.25)'; c.strokeStyle = '#3ee0c0'; c.beginPath();
    const xs = Array.from({ length: 40 }, (_, i) => 0.18 + 0.81 * i / 39);
    xs.forEach((x, i) => { const cm = chordAt(p, x) * 1000; const X = x * R * sx, Y = -0.25 * cm * sx; i ? c.lineTo(X, Y) : c.moveTo(X, Y); });
    [...xs].reverse().forEach(x => { const cm = chordAt(p, x) * 1000; c.lineTo(x * R * sx, 0.75 * cm * sx); });
    c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#e7f1f3'; c.beginPath(); c.arc(0, 0, Math.max(9, 0.12 * R) * sx, 0, 7); c.fill();
    c.restore();
    const ox = half + 30, ww = w - ox - 40, X = x => ox + (x - 0.18) / 0.81 * ww;
    const cmax = Math.max(...xs.map(x => chordAt(p, x) * 1000)), bmax = Math.max(...xs.map(x => betaAt(p, x) * 57.3));
    const Yc = v => 20 + (1 - v / (cmax * 1.1)) * (h - 44), Yb = v => 20 + (1 - v / (bmax * 1.1)) * (h - 44);
    c.fillStyle = '#5f7480'; c.fillText('r/R →  시위 mm (청록) · 피치각 ° (주황)', ox, 12);
    c.lineWidth = 2;
    c.strokeStyle = '#3ee0c0'; c.beginPath(); xs.forEach((x, i) => { const v = chordAt(p, x) * 1000; i ? c.lineTo(X(x), Yc(v)) : c.moveTo(X(x), Yc(v)); }); c.stroke();
    c.strokeStyle = '#ffb547'; c.beginPath(); xs.forEach((x, i) => { const v = betaAt(p, x) * 57.3; i ? c.lineTo(X(x), Yb(v)) : c.moveTo(X(x), Yb(v)); }); c.stroke();
    c.fillStyle = '#3ee0c0'; c.fillText(cmax.toFixed(0) + ' mm', ox - 34, Yc(cmax) + 3);
    c.fillStyle = '#ffb547'; c.fillText(bmax.toFixed(0) + '°', w - 34, Yb(bmax) + 3);
    c.fillStyle = '#5f7480'; for (const x of [0.2, 0.5, 0.75, 1]) c.fillText(x.toFixed(2), X(Math.min(x, 0.99)) - 10, h - 6);
  }

  const nameOf = r => `최적 ${r.params.B}엽 Ø${Math.round(r.params.D)} P/D${r.params.PD.toFixed(2)}`;
  function stlOf(r) { return stlFromTriangles(paramMesh(r.params), nameOf(r).replace(/[^\x20-\x7e]/g, '')); }
  function downloadStl(r) {
    const url = URL.createObjectURL(new Blob([stlOf(r)], { type: 'model/stl' }));
    const a = document.createElement('a'); a.href = url; a.download = `RotorLab_${r.params.B}blade_D${Math.round(r.params.D)}_CCW.stl`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 3000);
    api.toast('STL을 저장했습니다. 반시계(CCW) 방향입니다. 시계 방향 프로펠러는 슬라이서에서 좌우 대칭(미러)으로 출력하세요. 허브 축 구멍은 모터 축에 맞게 뚫어 주세요.');
  }
  async function addToLibrary(r) {
    try { await api.addModel(stlOf(r), nameOf(r), r.params.D); api.toast('도안 목록에 추가하고 선택했습니다. 3D 장면과 교실 소음, 듣기로 바로 확인할 수 있습니다.'); }
    catch (e) { api.toast('추가하지 못했습니다: ' + e.message); }
  }
  return { cond };
}
