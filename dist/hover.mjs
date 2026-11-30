export function hoverPoint(text,target,efficiency,axis="thrust"){
  const rows=text.trim().split(/\r?\n/).filter(s=>s.trim()).map(line=>{
    const parts=line.split(',').map(s=>s.trim());
    const [rpm,thrust,torque]=parts.map(Number);
    if(parts.length!==3||parts.some(s=>!s)||![rpm,thrust,torque].every(Number.isFinite)||rpm<=0||thrust<=0||torque<=0)
      throw Error('각 줄에 양수 RPM, 추력(N), 축 토크(N·m)를 입력하세요.');
    return {rpm,thrust,torque};
  }).sort((a,b)=>a.rpm-b.rpm);
  if(rows.length===0)throw Error('해당 도안의 실측 또는 CFD 성능표 필요');
  if(rows.some((r,i)=>i&&(r.rpm<=rows[i-1].rpm||r.thrust<=rows[i-1].thrust)))throw Error('RPM과 추력이 함께 증가하는 구간을 입력하세요.');
  const upper=rows.findIndex(r=>r[axis]>=target);
  if(upper<0||target<rows[0][axis])throw Error('성능표에 목표 운전점을 포함하는 구간이 필요합니다.');
  const b=rows[upper],a=b[axis]===target?b:rows[upper-1];
  const f=a===b?0:(target-a[axis])/(b[axis]-a[axis]);
  const rpm=a.rpm+(b.rpm-a.rpm)*f, torque=a.torque+(b.torque-a.torque)*f;
  const shaft=2*Math.PI*rpm/60*torque;
  if(efficiency!==null&&!(efficiency>0&&efficiency<=1))throw Error('모터·ESC 합산 효율은 0 초과 100% 이하입니다.');
  return {rpm,thrust:a.thrust+(b.thrust-a.thrust)*f,torque,shaft,electric:efficiency===null?null:shaft/efficiency};
}
