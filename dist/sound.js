import {trialPanel} from './trial-panel.js';
import {flight} from './flight.js';
import {wavPanel} from './wav-panel.js';
import {hoverPanel} from './hover-panel.js';
import {classroom} from './classroom.js';
import {hearing} from './hearing.mjs';
import {roomControls,roomPlan} from './room-controls.js';
import {Vector3} from 'three';
import {prepareModel} from './model.js';
import {level} from './acoustics.mjs';
const $=id=>document.getElementById(id);
function meshData(m){
  const {object,triangles}=prepareModel(m.source,m.axis,m.diameter);
  object.updateMatrixWorld(true);
  const data=new Float32Array(triangles*9), point=new Vector3();
  let at=0;
  object.traverse(o=>{
    if(!o.isMesh)return;
    const p=o.geometry.attributes.position,index=o.geometry.index;
    for(let i=0;i<(index?.count??p.count);i++){
      point.fromBufferAttribute(p,index?index.getX(i):i).applyMatrix4(o.matrixWorld);
      data[at++]=point.x*.001;data[at++]=point.y*.001;data[at++]=point.z*.001;
    }
    o.material.dispose();
  });
  return data;
}
export function soundLab(state){
  const section=$('acoustics');
  section.innerHTML=`<section id="quad-flight"></section><div class="eyebrow">VIRTUAL MICROPHONE</div><h2>가상 마이크 · 실내 소음 예측</h2>
  <p>X형 네 로터의 두께 소음을 각 위치에서 계산한 뒤 위상 비동기 가정으로 에너지를 합산합니다. 인접 로터는 서로 거울상이고 반대 방향으로 회전합니다. 로터 간 유동 및 프레임 간섭은 미해석입니다. 아래 값은 날개 통과음과 그 2·3차 고조파의 합입니다.</p>
  <details><summary>방 크기 · 시험대 위치 · 벽면 재질 설정</summary><div id="room-controls"></div></details>
  <div class="room-overview"><figure><canvas id="room-plan" width="260" height="150" aria-label="실내 배치 평면도"></canvas><figcaption><b>● 허브</b>　<span>● 가상 마이크</span></figcaption></figure><div><h3>마이크에 도달하는 소리</h3><p>직접음과 벽에서 돌아온 소리는 위상에 따라 서로 더해지거나 상쇄됩니다. 표의 반사 효과는 같은 위치에서 반사를 껐을 때와 비교한 차이입니다.</p></div></div>
  <p id="room-caption"></p><div class="table-scroll"><table><thead><tr><th>도안</th><th>실내 두께 소음</th><th>세 성분 합계 dB(A)</th><th>A가중 최강 성분</th><th>직접음</th><th>반사 효과</th><th>날개 통과음</th><th>2차</th><th>3차</th></tr></thead><tbody id="sound-body"></tbody></table></div>
  <p>앞쪽 측정점 예시값은 왼쪽 벽에서 3 m, 앞 벽에서 1.5 m, 바닥에서 1.5 m입니다. 실제 위치는 방 설정에서 입력하세요. dB(A)는 세 주파수에 귀의 민감도를 반영한 합계입니다. 청감상 거슬림에는 고주파 음색과 시간에 따른 변동도 영향을 줍니다.</p><small>비가중 열의 단위는 dB SPL (기준 20 µPa, 주파수 가중 없음). 같은 RPM에서의 부분 소음 예측입니다. 날개의 공력 하중, 난류, 모터 소리, 가구에 의한 산란 및 설정 차수를 넘는 잔향은 포함하지 않아 전체 소음 순위는 달라질 수 있습니다. 닫힌 표면과 일관된 삼각형 방향을 가진 도안을 사용하세요.</small><div id="hover-panel"></div><div id="classroom"></div>`;
  const hover=hoverPanel($('hover-panel'));
  const syncTrials=trialPanel($('trial-protocol'),state);
  const room=roomControls($('room-controls'));
  flight($('quad-flight'),state);
  const audience=classroom($('classroom'));
  const worker=new Worker(new URL('./sound-worker.mjs',import.meta.url),{type:'module'});
  const cached=new Set(), pending=new Map();
  let timer, revision=0, seq=0;
  const results=new Map();wavPanel($('wav-lab'),state,results);
  worker.onmessage=({data})=>{const resolve=pending.get(data.id);pending.delete(data.id);resolve?.(data);};
  worker.onerror=()=>{for(const resolve of pending.values())resolve({error:'음향 계산기를 시작할 수 없습니다. 새로고침해 주세요.'});pending.clear();};
  function request(m,env,key,seats){
    const id=++seq,triangles=cached.has(key)?null:meshData(m);
    return new Promise(resolve=>{
      pending.set(id,resolve);worker.postMessage({id,key,triangles,model:{diameter:m.diameter,blades:m.blades},env,seats},triangles?[triangles.buffer]:[]);
    });
  }
  const display=rms=>rms>0?level(rms).toFixed(1)+' dB':state.rpm?'성분 없음':'음원 정지';
  async function run(rev){
    const tbody=$('sound-body');tbody.replaceChildren();
    const env={quad:true,rpm:state.rpm,temperature:state.temperature,pressure:state.pressure,direction:state.direction};
    try{
      const layout=room.read();Object.assign(env,layout.env);roomPlan($('room-plan'),env);
      $('room-caption').textContent=`방 ${env.width} × ${env.length} × ${env.height} m · 허브–마이크 직선거리 ${layout.distance.toFixed(2)} m · 최대 ${env.order}회 반사 · ${layout.count}개 경로 · ${env.rpm} RPM`;
    }catch(e){roomPlan($('room-plan'));$('room-caption').textContent=e.message;return;}
    const matched=hover.sync(state.models,env);
    const seats=audience.details.open?audience.read():[];
    for(const m of [...state.models]){
      const row=tbody.insertRow();row.insertCell().textContent=m.name;
      const status=row.insertCell();status.textContent='표면 계산 중…';
      try{
        const key=[m.id,m.axis,m.diameter,m.blades].join('|');
        let res=await request(m,env,key,seats);
        if(res.missing){cached.delete(key);if(rev!==revision)return;res=await request(m,env,key,seats);}
        if(rev!==revision)return;
        if(res.error)throw Error(res.error);
        cached.add(key);
        res.seatResults.forEach((result,index)=>audience.show(m,seats[index],env,result));
        if(res.primaryError)throw Error(res.primaryError);
        const total=Math.hypot(...res.tones.map(t=>t.rms));
        const direct=Math.hypot(...res.tones.map(t=>t.direct));
        const delta=total>0&&direct>0?20*Math.log10(total/direct):null;
        const perceptual=hearing(res.tones);
        results.set(m.id,{total,direct,delta,env,tones:res.tones,...perceptual});status.textContent=display(total);
        row.insertCell().textContent=perceptual.dba?.toFixed(1)??'—';
        row.insertCell().textContent=perceptual.frequency===null?'—':perceptual.frequency.toFixed(1)+' Hz';
        row.insertCell().textContent=display(direct);
        row.insertCell().textContent=delta===null?'—':(delta>0?'+':'')+delta.toFixed(1)+' dB';
        for(const tone of res.tones)row.insertCell().textContent=`${tone.hz.toFixed(0)} Hz · ${display(tone.rms)}`;
      }catch(e){if(rev!==revision)return;status.colSpan=8;status.textContent=e.message;}
      await matched(m,(rpm,quad)=>request(m,{...env,rpm,quad},[m.id,m.axis,m.diameter,m.blades].join('|'),[]),()=>rev===revision);
      if(rev!==revision)return;
    }
  }
  function update(){syncTrials();const rev=++revision;results.clear();hover.clear();audience.clear();$('sound-body').replaceChildren();$('room-caption').textContent='현재 조건으로 계산 중…';clearTimeout(timer);timer=setTimeout(()=>run(rev),140);}
  section.addEventListener('input',update);
  audience.details.addEventListener('toggle',update);
  return {update,results,room};
}

