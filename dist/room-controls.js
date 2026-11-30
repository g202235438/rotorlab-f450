import {faces,materials,roomPaths} from './room.mjs';
const groups=[
 ['방 치수 (m)',[['width','너비',6,2,30],['length','길이',5,2,30],['height','높이',3,2,12]]],
 ['허브 위치 (m)',[['sx','왼쪽 벽에서',3,.01,30],['sz','앞 벽에서',2.5,.01,30],['sy','바닥에서',1.5,.01,12]]],
 ['마이크 위치 (m)',[['mx','왼쪽 벽에서',3,.01,30],['mz','앞 벽에서',1.5,.01,30],['my','바닥에서',1.5,.01,12]]]
];
export function roomControls(host){
  const numbers=groups.flatMap(([,fields])=>fields);
  const options=Object.entries(materials);
  host.innerHTML=groups.map(([group,fields])=>`<fieldset><legend>${group}</legend><div class="room-fields">${fields.map(([key,label,value,min,max])=>`<label>${label}<input type="number" id="room-${key}" min="${min}" max="${max}" step=".01" value="${value}"></label>`).join('')}</div></fieldset>`).join('')+
    `<fieldset><legend>표면 재질</legend><div class="room-fields">${faces.map(([key,label,initial])=>`<label>${label}<select id="room-${key}">${options.map(([v,[name]])=>`<option value="${v}" ${v===initial?'selected':''}>${name}</option>`).join('')}</select></label>`).join('')}</div></fieldset>
    <label>최대 반사 횟수 <select id="room-order"><option value="0">0 · 직접음만</option><option value="1">1회</option><option value="2">2회</option><option value="3" selected>3회</option><option value="4">4회</option></select></label>
    <p>수평 좌표는 왼쪽·앞 벽에서 잽니다. 각 면 전체에 선택한 재질을 적용합니다. 재질값은 125 Hz~8 kHz 대표 흡음률이며 범위 밖은 끝 대역값을 사용합니다. <a href="https://github.com/LCAV/pyroomacoustics/blob/master/pyroomacoustics/data/materials.json" target="_blank" rel="noopener">흡음률 자료</a></p>`;
  const get=key=>document.getElementById('room-'+key);
  const keys=[...numbers.map(f=>f[0]),...faces.map(f=>f[0]),'order'];
  const headers=[...numbers.map(([k],i)=>groups[Math.floor(i/3)][0]+' '+numbers[i][1]),...faces.map(f=>f[1]+' 재질'),'최대반사횟수'];
  return {headers,values:()=>keys.map(key=>get(key).value),read(){
    const e={};
    for(const [key,label,,min,max] of numbers){
      const v=get(key).valueAsNumber;
      if(!(v>=min && v<=max))throw Error(label+' 입력 범위를 확인하세요.');
      e[key]=v;
    }
    for(const [key] of faces)e[key]=get(key).value;
    e.order=Number(get('order').value);
    const paths=roomPaths(e);
    return {env:e,count:paths.length,distance:Math.hypot(...paths[0].delta)};
  }};
}
export function roomPlan(canvas,e){
  const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  ctx.clearRect(0,0,w,h);
  if(!e)return;
  const scale=Math.min((w-36)/e.width,(h-40)/e.length);
  const left=(w-e.width*scale)/2,top=(h-e.length*scale)/2;
  const x=v=>left+v*scale, z=v=>top+(e.length-v)*scale;
  ctx.fillStyle='#eff7f6';ctx.fillRect(left,top,e.width*scale,e.length*scale);
  ctx.strokeStyle='#638085';ctx.strokeRect(left,top,e.width*scale,e.length*scale);
  ctx.beginPath();ctx.moveTo(x(e.sx),z(e.sz));ctx.lineTo(x(e.mx),z(e.mz));ctx.stroke();
  for(const [u,v,color] of [[e.sx,e.sz,'#126957'],[e.mx,e.mz,'#c0642a']]){
    ctx.beginPath();ctx.arc(x(u),z(v),6,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
  }
  ctx.fillStyle='#405660';ctx.font='12px sans-serif';ctx.textAlign='center';ctx.fillText('앞 벽',w/2,z(0)+15);
}

