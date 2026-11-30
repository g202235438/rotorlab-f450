import {analyze,toneWave} from './wav-analysis.mjs';
import {csvCell} from './mechanics.mjs';
// decodeAudioData resamples to the context rate, so decode at the file's own rate.
function wavRate(buffer){
  const v=new DataView(buffer);
  for(let i=12;i+8<=v.byteLength;i+=8+v.getUint32(i+4,true)+(v.getUint32(i+4,true)&1)){
    if(String.fromCharCode(v.getUint8(i),v.getUint8(i+1),v.getUint8(i+2),v.getUint8(i+3))==='fmt '&&i+16<=v.byteLength){
      const rate=v.getUint32(i+12,true);
      if(rate>=3000&&rate<=768000)return rate;
      break;
    }
  }
  return 48000;
}
export function wavPanel(host,state,results){
  host.innerHTML=`<h2>교실 앞쪽 · WAV 구간 분석</h2>
  <p>원본 WAV의 첫 채널을 분석합니다. 안정 호버는 같은 길이로, 이륙·상승은 해당 구간을 지정하세요. 같은 위치·입력 게인을 사용한 반복 파일은 한 번에 선택할 수 있습니다.</p>
  <div class="room-fields"><label>자료<select data-id="source"><option>실물 녹음</option><option>외부 시뮬레이션</option></select></label>
  <label>구간<select data-id="phase"><option>안정 호버</option><option>이륙·상승</option><option>배경</option></select></label>
  <label>시험 조건<select data-id="condition"><option>단일 모터 · 같은 추력</option><option>단일 모터 · 같은 RPM</option><option>기체 · 같은 총질량</option><option>기체 · 실제 총질량</option><option>기체 · 동일 도안 질량 변화</option></select></label>
  <label>도안·질량·운전점<input data-id="name" placeholder="예: 1045 / 1.40 kg / 3.43 N"></label>
  <label>측정 위치·장비·게인<input data-id="setup" placeholder="예: 앞쪽 1 m / 마이크 A / 게인 1"></label>
  <label>시작 (초)<input data-id="start" type="number" value="0" min="0" step=".1"></label>
  <label>길이 (초)<input data-id="duration" type="number" value="20" min=".1" step=".1"></label>
  <label>보정 상수 (dB)<input data-id="offset" type="number" step=".01" placeholder="미입력 시 dBFS(A)"></label>
  <label>구간 대표 RPM<input data-id="rpm" type="number" min="0" placeholder="선택"></label><label>엽수<input data-id="blades" type="number" value="2" min="1"></label></div>
  <details><summary>시간별 RPM 기록 (선택)</summary><p>원본 WAV 시작 기준 초, RPM을 시간순으로 한 줄씩 입력하세요. 분석 구간의 BPF와 배음 궤적을 표시합니다.</p><textarea data-id="track" rows="3" placeholder="0, 3000"></textarea></details><p>보정 상수 = 1 kHz 교정기의 기준 SPL − 같은 게인에서 읽은 교정음 RMS dBFS. 실측 배경은 같은 설정과 길이로 등록하세요.</p>
  <label>원본 WAV 선택 <input data-id="file" type="file" multiple accept=".wav,audio/wav"></label>
  <button data-id="simulation" class="outline">선택 도안 · 현재 RPM 합성 WAV 분석</button>
  <p>합성은 앞쪽 가상 마이크의 두께음 3성분으로 만든 20초 정상 신호입니다. 절대 위상은 0으로 가정합니다.</p>
  <p data-id="status" role="status"></p><div class="table-scroll"><table><thead><tr><th>자료 / 원본</th><th>조건 / 구간</th><th>평균 LAeq,T</th><th>FAST 최대 LAFmax</th><th>배경과 차이</th><th>반복 표준편차</th><th>스펙트럼</th></tr></thead><tbody></tbody></table></div>
  <button data-id="report" disabled>구간별 결과표 저장</button><p data-id="caption"></p><canvas data-id="trajectory" width="800" height="110" hidden style="max-width:100%"></canvas><canvas data-id="plot" width="800" height="170" style="max-width:100%"></canvas><button data-id="csv" disabled>주파수별 PSD 저장</button>`;
  const el=k=>host.querySelector('[data-id="'+k+'"]'),val=k=>el(k).value.trim(),runs=[];
  let selected;
  const fmt=x=>Number.isFinite(x)?x.toFixed(1):'−∞';
  function download(url,name){const a=document.createElement('a');a.href=url;a.download=name;a.click();}
  function plot(r){
    selected=r;el('csv').disabled=false;
    const canvas=el('plot'),ctx=canvas.getContext('2d'),{psd,df}=r.a,w=canvas.width,h=canvas.height;
    const high=Math.min(20000,(psd.length-1)*df),x=f=>45+(w-55)*Math.log(f/20)/Math.log(high/20);
    const top=Math.ceil((Math.max(...psd.slice(Math.ceil(20/df)))+r.offset)/10)*10||0;
    const ceiling=Number.isFinite(top)?top:0;
    ctx.fillStyle='#152733';ctx.fillRect(0,0,w,h);ctx.strokeStyle='#75ddcd';ctx.beginPath();
    for(let i=Math.ceil(20/df);i*df<=high;i++){
      const y=10+Math.min(1,Math.max(0,(ceiling-psd[i]-r.offset)/100))*(h-35);
      ctx.lineTo(x(i*df),y);
    }
    ctx.stroke();ctx.fillStyle='white';ctx.fillText(ceiling+' dB',2,15);ctx.fillText((ceiling-100)+'',2,h-25);
    for(const f of [20,100,1000,10000])ctx.fillText(f+' Hz',x(f),h-6);
    const tc=el('trajectory'),points=r.track;tc.hidden=!points.length;
    if(points.length){
      const c=tc.getContext('2d'),limit=Math.max(1,...points.map(p=>p[1]*r.blades/60*5));
      c.fillStyle='#172936';c.fillRect(0,0,800,110);c.fillStyle='white';c.fillText('RPM 기록 기준 1~5차 · 0–'+Math.round(limit)+' Hz',6,12);
      for(let h=1;h<=5;h++){c.strokeStyle=h===1?'#ffbf70':'#75ddcd';c.beginPath();
        points.forEach(([t,rpm],i)=>{const x=5+790*(t-r.start)/r.duration,y=103-84*(rpm*r.blades*h/60)/limit;if(i)c.lineTo(x,y);else c.moveTo(x,y);});c.stroke();}
      c.fillText(r.start+' s',5,109);c.fillText((r.start+r.duration)+' s',750,109);
    }
    const bpf=r.rpm*r.blades/60;
    if(bpf>0){ctx.fillStyle='#ffbf70';for(let j=1;j<=5;j++){const f=bpf*j;if(f>=20&&f<=high)ctx.fillRect(x(f),5,1,h-28);}}
    el('caption').textContent=r.file.name+' · 비가중 Welch PSD ('+(r.cal?'dB re (20 µPa)²/Hz':'dBFS/Hz')+') · FFT 간격 '+df.toFixed(2)+' Hz'+(bpf?' · 대표 RPM 기준 BPF '+bpf.toFixed(1)+' Hz와 2~5차 표시':' · RPM 미입력');
  }
  el('csv').onclick=()=>{const r=selected,lines=[['Hz','PSD_dB_per_Hz','기준'],...Array.from(r.a.psd,(p,i)=>[i*r.a.df,p+r.offset,r.cal?'20 µPa':'FS'])];const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.map(l=>l.map(csvCell).join(',')).join('\r\n')]));download(url,r.file.name+'.csv');setTimeout(()=>URL.revokeObjectURL(url),2000);};
  el('report').onclick=()=>{
    const lines=[['자료','파일','도안','위치·게인','조건','구간','시작_s','길이_s','대표RPM','엽수','보정_dB','단위','평균','FAST최대','배경차이_dB','반복표준편차_dB','횟수'],...runs.map(r=>[r.source,r.file.name,r.name,r.setup,r.condition,r.phase,r.start,r.duration,r.rpm,r.blades,r.cal?r.offset:'',r.cal?'dBA':'dBFS(A)',r.a.eq+r.offset,r.a.max+r.offset,...r.stats])];
    const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.map(l=>l.map(csvCell).join(',')).join('\r\n')]));download(url,'RotorLab_구간분석.csv');setTimeout(()=>URL.revokeObjectURL(url),2000);
  };
  function draw(){
    el('report').disabled=!runs.length;
    const body=host.querySelector('tbody');body.replaceChildren();
    for(const r of runs){
      const same=t=>t.setup===r.setup&&t.source===r.source&&t.cal===r.cal&&t.offset===r.offset&&t.duration===r.duration;
      const bg=runs.filter(t=>same(t)&&t.phase==='배경');
      const peers=runs.filter(t=>same(t)&&t.phase===r.phase&&t.name===r.name&&t.condition===r.condition&&t.rpm===r.rpm&&t.blades===r.blades);
      const vals=peers.map(t=>t.a.eq),avg=vals.reduce((a,b)=>a+b,0)/vals.length;
      const sd=Math.sqrt(vals.reduce((s,v)=>s+(v-avg)**2,0)/(vals.length-1));
      const diff=r.a.eq-10*Math.log10(bg.reduce((s,t)=>s+10**(t.a.eq/10),0)/bg.length);
      r.stats=[Number.isFinite(diff)&&r.phase!=='배경'?diff:'',Number.isFinite(sd)?sd:'',vals.length];
      const tr=body.insertRow(),label=tr.insertCell();label.textContent=r.source+' · '+r.name+' ';const a=document.createElement('a');a.href=r.url;a.download=r.file.name;a.textContent=r.file.name;label.append(a);
      const unit=r.cal?' dB(A)':' dBFS(A)';
      for(const value of [r.condition+' / '+r.phase+' '+r.start+'–'+(r.start+r.duration)+' s',fmt(r.a.eq+r.offset)+unit,fmt(r.a.max+r.offset)+unit+(r.a.clipped?' · 포화 의심':''),r.phase==='배경'?'배경':!bg.length?'배경 자료 필요':fmt(diff)+' dB'+(diff<10?' · 배경 영향 주의':''),Number.isFinite(sd)?sd.toFixed(2)+' dB (n='+vals.length+')':'반복 필요'])tr.insertCell().textContent=value;
      const b=document.createElement('button');b.textContent='보기';b.onclick=()=>plot(r);tr.insertCell().append(b);
    }
  }
  async function process(files,synthetic){
    const meta={source:val('source'),phase:val('phase'),condition:val('condition'),name:val('name'),setup:val('setup'),start:el('start').valueAsNumber,duration:el('duration').valueAsNumber,cal:val('offset')!=='',offset:Number(val('offset')),rpm:Number(val('rpm')),blades:Number(val('blades')),...synthetic};
    if(!meta.setup||(!meta.name&&meta.phase!=='배경'))throw Error('측정 위치·장비·게인과 도안 조건을 입력하세요.');
    if(!(meta.rpm>=0&&Number.isInteger(meta.blades)&&meta.blades>=1&&Number.isFinite(meta.offset)))throw Error('RPM·엽수·보정값을 확인하세요.');
    meta.track=[];
    const entries=synthetic?'':val('track');
    if(entries){
      const points=entries.split(/\r?\n/).map(line=>line.split(',').map(s=>s.trim()===''?NaN:Number(s)));
      if(points.some(([t,r],i)=>points[i].length!==2||!Number.isFinite(t)||!Number.isFinite(r)||r<0||t<0||(i&&t<=points[i-1][0])))throw Error('시간·RPM 기록의 순서와 숫자를 확인하세요.');
      const end=meta.start+meta.duration;
      if(points[0][0]>meta.start||points.at(-1)[0]<end)throw Error('RPM 기록이 분석 구간 전체를 포함해야 합니다.');
      function sample(t){const i=points.findIndex(p=>p[0]>=t);if(points[i][0]===t)return points[i];const [a,u]=points[i-1],[b,v]=points[i];return [t,u+(v-u)*(t-a)/(b-a)];}
      meta.track=[sample(meta.start),...points.filter(([t])=>t>meta.start&&t<end),sample(end)];
    }
    let accepted=0;const failures=[];
    for(const file of files)try{
      const data=await file.arrayBuffer(),tag=String.fromCharCode(...new Uint8Array(data).slice(8,12));
      if(tag!=='WAVE')throw Error('WAV 형식을 확인하세요.');
      const ctx=new OfflineAudioContext(1,1,wavRate(data)),audio=await ctx.decodeAudioData(data);
      const a=analyze(audio.getChannelData(0),audio.sampleRate,meta.start,meta.duration);
      const r={...meta,file,url:URL.createObjectURL(file),a};runs.push(r);accepted++;plot(r);
    }catch(e){failures.push(file.name+' · '+e.message);}
    draw();el('status').textContent=accepted+'개 분석 완료. '+failures.join(' / ');
  }
  el('file').onchange=async e=>{try{await process([...e.target.files]);}catch(e){el('status').textContent=e.message;}finally{el('file').value='';}};
  el('simulation').onclick=async()=>{try{
    const m=state.models.find(m=>m.id===state.active)??state.models[0],res=results.get(m.id);
    if(!res?.tones)throw Error('현재 도안의 음향 계산 완료 후 사용할 수 있습니다.');
    const wave=toneWave(res.tones),file=new File([wave.buffer],m.name+'_'+res.env.rpm+'RPM_합성.wav',{type:'audio/wav'});
    await process([file],{name:m.name,source:'합성 예측',condition:'쿼드 · 같은 RPM',setup:'앞쪽 가상 마이크',start:0,duration:20,phase:'안정 호버',cal:true,offset:wave.offset,rpm:res.env.rpm,blades:m.blades});
  }catch(e){el('status').textContent=e.message;}};
}

