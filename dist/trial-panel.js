import {installedMass,benchAt,flightTrials} from './trial.mjs';
const common=[
 ['drive','모터·ESC 모델',''],['hardware','탑재물·가드·FC 설정',''],['battery','배터리 모델','Poly-Tronics 3S 2200 mAh'],['soc','초기 충전 상태 (%)',''],['voltage','목표 시작 전압 (V)',''],['environment','온도·밀도·풍속·풍향','20 °C / 1.204 kg/m³ / 무풍'],['path','비행 구간·목표 속도·경로','실내 정지 호버 / 0 m/s'],['observer','위치·고도·마이크 거리·각도','교실 앞 / 호버 1.5 m / 거리 1 m / 측면 90° (회전축 기준)'],['mic','마이크·게인·보정',''],['duration','구간·반복','안정 호버 20초 × 3회']
];
function field(parent,label,value='',multi=false){
  const wrap=document.createElement('label'),input=document.createElement(multi?'textarea':'input');
  wrap.textContent=label;input.value=value;if(multi)input.rows=3;wrap.append(input);parent.append(wrap);return input;
}
const optional=s=>s.trim()===''?null:Number(s);
export function trialPanel(host,state){
  host.innerHTML=`<h2>실제 장착 질량과 기존 대비 ΔdBA</h2><p>1045 기본형을 기준으로 1.400 kg · 4모터 · Ø254 mm · 2엽을 적용합니다. 각 도안의 네 장 질량 또는 완성 기체 계량값을 입력하세요. Δ는 후보 − 기존이며 음수일 때 후보가 더 조용합니다.</p>
  <label>독립 기록 세트 <select><option>앞쪽 측면</option><option>기체 아래쪽</option></select></label><details><summary>공통 시험 조건과 전원 기록</summary><div class="room-fields common"></div><p>한 세트는 동일 장비·환경·비행 경로의 기록입니다. 조건을 바꾸면 새 조건에 맞는 측정값을 입력하세요. 풍속·경로·충전 상태는 실험 기록용이며 기존 물리 시뮬레이션은 무풍 수평 호버 기준입니다.</p></details>
  <details open><summary>도안 사양 · 시험대 곡선 · 완성 기체 검증</summary><p>시험대 한 줄 = 추력 N, RPM, 모터·ESC 전기 입력 W, LAeq dBA. 목표 추력을 둘러싼 점 사이에서 선형 보간합니다.</p>
  <p>완성 기체 한 줄 = LAeq dBA, 전기 입력 W, RPM1, RPM2, RPM3, RPM4, 시작 전압 V, 운전 평균 전압 V, 실제 계량 kg. 반복마다 한 줄씩 기록하세요.</p><div class="entries"></div></details>
  <div class="table-scroll"><table><thead><tr><th>구성</th><th>총질량 / 로터당 추력</th><th>시험대 RPM / 입력 W</th><th>시험대 LAeq / Δ</th><th>완성 기체 LAeq / Δ</th><th>기체 전력 / 반복</th><th>검토</th></tr></thead><tbody></tbody></table></div>
  <button class="outline">시험 기록 JSON 저장</button>`;
  const baseId='demo-standard-1045',entries=host.querySelector('.entries'),body=host.querySelector('tbody'),select=host.querySelector('select');
  const panels=new Map(),settings=new Map();let loaded='',models=[],last={};
  const storageKey=()=> 'rotor-trial-v1:'+select.value;
  function restore(){try{return JSON.parse(localStorage.getItem(storageKey())||'{}');}catch{return {};}}
  function save(){try{localStorage.setItem(storageKey(),JSON.stringify(last));}catch{}}
  function draw(){
    const cfg=Object.fromEntries([...settings].map(([k,i])=>[k,i.value]));
    const data={},out=[];
    for(const m of models){
      const panel=panels.get(m.id),d=Object.fromEntries(Object.entries(panel.fields).map(([k,f])=>[k,f.value]));
      data[m.id]={...d,name:m.name,diameterMm:m.diameter,blades:m.blades};
    }
    const base=optional(data[baseId]?.grams??'');
    for(const m of models){
      const d=data[m.id],notes=[];
      const mass=installedMass(1.4,base,optional(d.grams),optional(d.weighed))??(m.id===baseId&&!d.weighed?1.4:null);
      const target=mass?mass*9.80665/4:null;
      let bench=null,flight=null,comparable=true;
      try{if(target)bench=benchAt(d.curve,target);}catch(e){notes.push(e.message);}
      try{flight=flightTrials(d.flight);}catch(e){notes.push(e.message);}
      if(flight){
        if(flight.runs.some(v=>!mass||Math.abs(v[8]-mass)>.001)){notes.push('계량 질량 불일치 (>1 g)');comparable=false;}
        if(cfg.voltage&&flight.runs.some(v=>Math.abs(v[6]-Number(cfg.voltage))>.05)){notes.push('시작 전압 불일치 (>0.05 V)');comparable=false;}
        if(flight.n<3)notes.push('3회 미만');
      }
      if(!mass)notes.push('질량 필요');if(!bench)notes.push('시험대 곡선 확인');if(!flight)notes.push('비행 검증 대기');
      out.push({id:m.id,mass,target,bench,flight,comparable,notes});
    }
    body.replaceChildren();const ref=out.find(r=>r.id===baseId);
    const pair=(v,b)=>v==null?'—':v.toFixed(2)+' / '+(b==null?'—':(v-b).toFixed(2)+' dB');
    for(const r of out){
      const b=r.bench,f=r.flight;
      const values=[data[r.id].name,r.mass?r.mass.toFixed(3)+' kg / '+r.target.toFixed(3)+' N':'—',b?b.rpm.toFixed(0)+' / '+b.w.toFixed(2)+' W':'—',pair(b?.db,ref?.bench?.db),pair(f?.db,r.comparable&&ref?.comparable?ref?.flight?.db:null),f?f.w.toFixed(2)+' W / '+f.n+'회'+(f.sd===null?'':' / SD '+f.sd.toFixed(2)+' dB'):'—',r.notes.join(' · ')||'입력 완료'];
      const row=body.insertRow();values.forEach(v=>row.insertCell().textContent=v);
    }
    last={frame:'F450',referenceKg:1.4,rotors:4,observation:select.value,conditions:cfg,models:data,results:out};
  }
  function sync(){
    const list=state.models;
    const signature=JSON.stringify([select.value,...list.map(m=>[m.id,m.diameter,m.blades])]);
    if(signature===loaded)return;loaded=signature;models=[...list];
    const stored=restore();settings.clear();panels.clear();entries.replaceChildren();
    const cp=host.querySelector('.common');cp.replaceChildren();
    for(const [k,label,initial] of common)settings.set(k,field(cp,label,stored.conditions?.[k]??(k==='observer'&&select.selectedIndex?'기체 아래쪽 / 회전축 기준 180°':initial)));
    for(const m of models){
      const g=document.createElement('fieldset'),l=document.createElement('legend'),fields={};
      l.textContent=m.name+' · Ø'+m.diameter+' mm · '+m.blades+'엽';g.append(l);entries.append(g);
      const grid=document.createElement('div');grid.className='room-fields';g.append(grid);
      for(const [k,label,initial] of [['grams','프로펠러 네 장 합 (g)',''],['weighed','완성 기체 직접 계량 (kg, 우선)',''],['pitch','공칭 피치 (mm)',m.id===baseId?'114.3':''],['material','형상·재질',''],['inertia','로터당 관성 (kg·m²)',''],['curve','시험대 곡선',''],['flight','완성 기체 반복 기록',''],['files','스펙트럼·원본 WAV·전압 로그 파일명','']])
        fields[k]=field(grid,label,stored.models?.[m.id]?.[k]??initial,k==='curve'||k==='flight');
      panels.set(m.id,{fields});
    }
    draw();
  }
  host.oninput=e=>{if(e.target===select)return;draw();save();};select.onchange=sync;
  host.querySelector('button').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(last,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='RotorLab_시험기록.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);};
  return sync;
}

