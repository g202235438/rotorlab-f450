import {hearing} from './hearing.mjs';
import {level} from './acoustics.mjs';
import {csvCell} from './mechanics.mjs';

export function classroom(host){
  host.innerHTML=`
  <details>
    <summary>교실 시연 · 관객 위치별 비교</summary>
    <p>좌석마다 왼쪽 벽·앞 벽·바닥에서 잰 거리를 m로 입력하세요. 이름, 왼쪽, 앞, 높이 순서로 한 줄씩 적습니다.</p>
    <label for="classroom-seats">관객 좌표 (최대 12곳)</label>
    <textarea id="classroom-seats" rows="4" spellcheck="false">앞줄, 3, 1.5, 1.2
가운데, 3, 4, 1.2
뒤쪽, 4.5, 4.5, 1.2</textarea>
    <p>위 좌표는 6 × 5 m 예시 공간 기준입니다. 반사 차수 차이는 마지막 반사를 추가했을 때의 변화이며, 실제 시연 오차를 뜻하지 않습니다.</p>
    <button type="button" class="outline" id="classroom-export" disabled>좌석별 CSV 저장</button>
    <p id="classroom-status" role="status"></p>
    <div class="table-scroll"><table>
      <thead><tr><th>도안</th><th>좌석</th><th>거리</th><th>실내 두께 소음</th><th>세 성분 합계 dB(A)</th><th>직접음</th><th>반사 차수 차이</th></tr></thead>
      <tbody id="classroom-body"></tbody>
    </table></div>
  </details>`;
  const input=host.querySelector('textarea'), status=host.querySelector('[role=status]');
  const body=host.querySelector('tbody'), button=host.querySelector('button');
  const rows=[];
  const formatted=rms=>rms>0?level(rms).toFixed(1)+' dB':'—';
  button.addEventListener('click',()=>{
    const headers=['도안','좌석','X_m','Z_m','높이_m','허브거리_m','실내두께_dBSPL','두께3성분_dBA','직접음_dBSPL','반사차수차이_dB','RPM','반사차수','상태'];
    const url=URL.createObjectURL(new Blob(['\uFEFF'+[headers,...rows].map(r=>r.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download='RotorLab_교실_좌석별.csv';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  });
  return {
    details:host.querySelector('details'),
    clear(){rows.length=0;body.replaceChildren();button.disabled=true;status.textContent='';},
    read(){
      const lines=input.value.split(/\r?\n/).filter(s=>s.trim());
      if(lines.length>12){status.textContent='좌석은 최대 12곳까지 입력하세요.';return [];}
      try{
        return lines.map((line,i)=>{
          const parts=line.split(',').map(s=>s.trim()), [name,x,z,y]=parts;
          if(parts.length!==4||parts.some(s=>!s)||[x,z,y].some(s=>!Number.isFinite(Number(s))))throw Error(`${i+1}번째 줄의 이름과 좌표를 확인하세요.`);
          return {name,mx:Number(x),mz:Number(z),my:Number(y)};
        });
      }catch(e){status.textContent=e.message;return [];}
    },
    show(model,seat,env,result){
      const distance=Math.hypot(seat.mx-env.sx,seat.my-env.sy,seat.mz-env.sz);
      const error=result.error;
      const sum=key=>Math.hypot(...(result.tones??[]).map(t=>t[key]));
      const {dba}=hearing(result.tones??[]);
      const room=sum('rms'),direct=sum('direct'),previous=sum('previous');
      const diff=env.order&&room&&previous?20*Math.log10(room/previous):null;
      const row=body.insertRow();
      const values=[model.name,seat.name,distance.toFixed(2)+' m',error??formatted(room),dba?.toFixed(1)??"—",formatted(direct),diff===null?'—':diff.toFixed(1)+' dB'];
      for(const value of values)row.insertCell().textContent=value;
      rows.push([model.name,seat.name,seat.mx,seat.mz,seat.my,distance.toFixed(3),room?level(room).toFixed(2):'',dba?.toFixed(2)??'',direct?level(direct).toFixed(2):'',diff?.toFixed(2)??'',env.rpm,env.order,error??(env.rpm?'두께 소음 예측':'음원 정지')]);
      button.disabled=false;
    }
  };
}
