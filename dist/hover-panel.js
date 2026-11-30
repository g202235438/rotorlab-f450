import {hoverPoint} from './hover.mjs';
import {hearing} from './hearing.mjs';
export function hoverPanel(host){
  host.innerHTML=`<h3>같은 추력에서 정지비행 비교</h3><p>F450 X형 수평 정지비행 · 로터 균등 분담 · 지면효과 제외. 각 도안의 실제 직경·회전 방향·공기 조건에 맞는 정지 성능표를 사용하세요.</p>
  <div class="room-fields"><label>총 비행 질량 (kg)<input id="hover-mass" type="number" value="1.4" min=".01" step=".01"></label><label>로터 수<input id="hover-count" type="number" value="4" readonly></label></div>
  <label>비교 실험 <select id="hover-mode"><option value="singleT">단일 모터 · 같은 추력 3.43 N</option><option value="singleR">단일 모터 · 같은 설정 RPM</option><option value="equal" selected>기체 · 같은 총질량</option><option value="actual">기체 · 각자의 실제 총질량</option><option value="sweep">기체 · 같은 도안의 질량 변화</option></select></label><label> 질량 변화 단계 (kg) <input id="mass-series" value="1.3,1.4,1.5"></label><p class="hover-target"></p><details><summary>도안별 성능표 입력</summary><p>한 줄에 RPM, 추력(N), 축 토크(N·m)를 입력하세요. 목표 추력 전후 두 점 사이를 선형 보간합니다. 전력 비교 시 해당 운전점의 모터·ESC 합산 효율도 입력하세요.</p><div class="hover-inputs"></div></details>
  <div class="table-scroll"><table><thead><tr><th>도안</th><th>조건 / 로터당 추력</th><th>RPM / BPF</th><th>모터당 축 토크</th><th>전체 축동력</th><th>전체 추진 전력</th><th>앞쪽 설정 마이크 · 두께음 3성분 dB(A)</th></tr></thead><tbody></tbody></table></div>`;
  const inputs=host.querySelector('.hover-inputs'),body=host.querySelector('tbody'),controls=new Map();
  function sync(models,env){
    body.replaceChildren();
    const mass=host.querySelector('#hover-mass').valueAsNumber,count=host.querySelector('#hover-count').valueAsNumber;
    const target=mass*9.80665/count;
    const mode=host.querySelector('#hover-mode').value;
    const single=mode.startsWith('single');
    const valid=mass>0&&Number.isInteger(count)&&count>0&&Number.isFinite(target);
    const note=single?'모터 1개 · 교실 앞쪽 설정 마이크':mode==='equal'?'공통 시험 질량에서 실제 구성 질량을 뺀 값이 추가할 추입니다.':'각 질량 단계에서 로터당 목표 추력 = 질량 × 9.80665 / 4';
    host.querySelector('.hover-target').textContent=valid?`총 비행 질량 기준 로터당 목표 추력 ${target.toFixed(3)} N · 전체 ${(target*count).toFixed(2)} N · 동력은 네 모터 합계 · ${note}`:'질량과 로터 수를 확인하세요.';
    const singleOption=host.querySelector('#hover-mode option[value="singleT"]');
    singleOption.textContent='단일 모터 · 같은 추력 '+(valid?target.toFixed(2)+' N':'(질량 확인)');
    const keys=new Set();
    for(const m of models){
      const key=[m.id,m.axis,m.diameter,env.direction,env.temperature,env.pressure].join('|');keys.add(key);
      if(controls.has(key))continue;
      const group=document.createElement('fieldset');
      group.innerHTML='<legend></legend><label>RPM, 추력, 토크<br><textarea rows="3"></textarea></label><label> 실제 장착 총질량 (kg)<input class="actual" type="number" min="0.01" step=".01"></label><label> 모터·ESC 효율 (%) <input type="number" min="0.1" max="100" step=".1"></label>';
      group.querySelector('legend').textContent=m.name+' · Ø '+m.diameter+' mm';
      const curve=group.querySelector('textarea'),eta=group.querySelector('input:last-child[type=number][max]'),actual=group.querySelector('.actual');
      try{const saved=JSON.parse(localStorage.getItem('hover-v1:'+key)||'{}');curve.value=saved.curve||'';eta.value=saved.eta||'';actual.value=saved.actual||'';}catch{}
      group.oninput=()=>{try{localStorage.setItem('hover-v1:'+key,JSON.stringify({curve:curve.value,eta:eta.value,actual:actual.value}));}catch{}};
      inputs.append(group);controls.set(key,{curve,eta,actual,group});
    }
    for(const [key,c] of controls)if(!keys.has(key)){c.group.remove();controls.delete(key);}
    return async function render(m,solve,current){
      const entry=controls.get([m.id,m.axis,m.diameter,env.direction,env.temperature,env.pressure].join('|'));
      const series=host.querySelector('#mass-series').value.split(',').map(Number);
      const masses=mode==='sweep'&&series.length>=2&&series.length<=3&&new Set(series).size===series.length?series:mode==='sweep'?[NaN]:[mode==='actual'?entry.actual.valueAsNumber:mass];
      for(const flyingMass of masses){if(!current())return;
      const row=body.insertRow();row.insertCell().textContent=m.name;
      try{
        if(!single&&!(flyingMass>0))throw Error('유효한 시험 질량을 입력하세요. 질량 변화는 서로 다른 2~3단계입니다.');
        if(mode==='equal'&&entry.actual.valueAsNumber>flyingMass)throw Error('공통 질량이 실제 장착 질량보다 작습니다.');
        if(mode==='singleT'&&!valid)throw Error('총 비행 질량을 확인하세요.');
        const target=single?mass*9.80665/count:flyingMass*9.80665/4;
        const c=controls.get([m.id,m.axis,m.diameter,env.direction,env.temperature,env.pressure].join('|'));
        const op=hoverPoint(c.curve.value,mode==='singleR'?env.rpm:target,c.eta.value===''?null:c.eta.valueAsNumber/100,mode==='singleR'?'rpm':'thrust');
        const count=single?1:4;
        const ballast=mode==='equal'?(entry.actual.value?' · 추 '+(flyingMass-entry.actual.valueAsNumber).toFixed(3)+' kg':' · 추 산출용 실질량 필요'):'';
        for(const value of [(single?'단일':flyingMass+' kg'+ballast)+' / '+op.thrust.toFixed(3)+' N',op.rpm.toFixed(0)+' / '+(op.rpm*m.blades/60).toFixed(1)+' Hz',op.torque.toFixed(4)+' N·m',(count*op.shaft).toFixed(2)+' W',op.electric===null?'효율 필요':(count*op.electric).toFixed(2)+' W'])row.insertCell().textContent=value;
        const res=await solve(op.rpm,!single);if(!current())return;
        if(!res.tones)throw Error(res.error||res.primaryError||'음향 결과 없음');
        row.insertCell().textContent=hearing(res.tones).dba?.toFixed(1)??'—';
      }catch(e){const cell=row.insertCell();cell.colSpan=8-row.cells.length;cell.textContent=e.message;}}
    };
  }
  return {sync,clear(){body.replaceChildren();}};
}
