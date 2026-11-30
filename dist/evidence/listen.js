const get = (selector) => document.querySelector(selector);
const playButtons = [get('#play-a'), get('#play-b')];
const voteButtons = [...document.querySelectorAll('[data-vote]')];
const pair = get('#pair');
const next = get('#next');
const status = get('#status');
const totals = { A: { standard: 0, pink: 0, tie: 0 }, B: { standard: 0, pink: 0, tie: 0 } };
const buffers = new Map();
let context;
let source;
let order;
let heard;
let voted;

function reset() {
  source?.stop();
  source = null;
  order = Math.random() < 0.5 ? ['standard', 'pink'] : ['pink', 'standard'];
  heard = [false, false];
  voted = false;
  voteButtons.forEach((button) => { button.disabled = true; });
  next.disabled = true;
  status.textContent = '소리 1과 소리 2를 모두 들어보세요. 투표는 이 페이지를 열어둔 동안 집계됩니다.';
}

try {
  const response = await fetch('./results.json');
  if (!response.ok) throw new Error('results');
  const rows = await response.json();
  const byPair = (variant, trial) => rows.find((row) => row.trial === trial && row.variant === variant);
  for (const row of rows) {
    const tr = get('#results').insertRow();
    const name = row.variant === 'pink' ? '분홍형' : '기본형';
    const values = [`${row.trial} ${name}`, `${row.peak_hz} Hz`, `${row.centroid_hz} Hz`, `${row.high_percent}%`, `${row.rms_dbfs.toFixed(2)} dBFS`, `${row.meter_median_db.toFixed(1)} dB`];
    values.forEach((value) => { tr.insertCell().textContent = value; });
    const link = document.createElement('a');
    link.href = row.clip;
    link.textContent = 'WAV';
    tr.insertCell().append(link);
  }
  reset();
  pair.addEventListener('change', reset);
  next.addEventListener('click', reset);
  playButtons.forEach((button, index) => {
    button.disabled = false;
    button.addEventListener('click', async () => {
      const trial = pair.value;
      const round = order;
      const row = byPair(round[index], trial);
      try {
        context ??= new AudioContext();
        await context.resume();
        if (!buffers.has(row.clip)) {
          const clip = await fetch(row.clip);
          if (!clip.ok) throw new Error('audio');
          buffers.set(row.clip, await context.decodeAudioData(await clip.arrayBuffer()));
        }
        if (round !== order) return;
        source?.stop();
        const player = context.createBufferSource();
        source = player;
        player.buffer = buffers.get(row.clip);
        const gain = context.createGain();
        const target = Math.min(...rows.filter((other) => other.trial === trial).map((other) => other.rms_dbfs));
        gain.gain.value = 10 ** ((target - row.rms_dbfs) / 20);
        player.connect(gain).connect(context.destination);
        player.onended = () => {
          if (source !== player) return;
          source = null;
          heard[index] = true;
          if (!voted && heard.every(Boolean)) voteButtons.forEach((item) => { item.disabled = false; });
        };
        player.start();
      } catch {
        status.textContent = '음원을 재생하지 못했습니다. 아래 원본 WAV 링크를 확인해 주세요.';
      }
    });
  });
  voteButtons.forEach((button) => button.addEventListener('click', () => {
    if (voted) return;
    voted = true;
    const tally = totals[pair.value];
    tally[button.dataset.vote === 'tie' ? 'tie' : order[Number(button.dataset.vote)]] += 1;
    voteButtons.forEach((item) => { item.disabled = true; });
    next.disabled = false;
    status.textContent = `이 세션의 비교 ${pair.value} 집계 · 기본형 ${tally.standard}표 / 분홍형 ${tally.pink}표 / 차이 없음 ${tally.tie}표`;
  }));
} catch {
  status.textContent = '데이터를 불러오지 못했습니다. 저장소에서 npm run dev로 페이지를 열어 주세요.';
}
