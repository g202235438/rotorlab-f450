export function installedMass(baseMass,baseGrams,grams,weighed){
  if(weighed!==null)return weighed>0?weighed:null;
  if(!(baseMass>0&&baseGrams>0&&grams>0))return null;
  const kg=baseMass+(grams-baseGrams)/1000;
  return kg>0?kg:null;
}
export function benchAt(text,target){
  if(!text.trim())return null;
  const points=text.trim().split(/\r?\n/).map(line=>{
    const raw=line.split(',').map(v=>v.trim());
    const [t,rpm,w,db]=raw.map(Number);
    if(raw.length!==4||raw.some(v=>!v)||![t,rpm,w,db].every(Number.isFinite)||Math.min(t,rpm,w)<=0)throw Error('성능표 형식 또는 단위 확인');
    return {t,rpm,w,db};
  }).sort((a,b)=>a.t-b.t);
  if(points.some((p,i)=>i&&p.t===points[i-1].t))throw Error('동일 추력 반복값은 에너지 평균 후 입력');
  const i=points.findIndex(p=>p.t>=target-1e-9);
  if(i<0||target<points[0].t-1e-9)throw Error('목표 추력이 시험 범위 밖');
  const b=points[i],a=points[Math.max(0,i-1)],f=a===b?0:(target-a.t)/(b.t-a.t);
  const interpolate=k=>a[k]+f*(b[k]-a[k]);
  return {rpm:interpolate('rpm'),w:interpolate('w'),db:interpolate('db')};
}
export function flightTrials(text){
  if(!text.trim())return null;
  const runs=text.trim().split(/\r?\n/).map(line=>{
    const raw=line.split(',').map(s=>s.trim()),v=raw.map(Number);
    if(raw.length!==9||raw.some(s=>!s)||!v.every(Number.isFinite)||v.slice(1).some(n=>n<=0))throw Error('완성 기체 기록은 9개 숫자가 필요합니다.');
    return v;
  });
  const n=runs.length;
  const db=10*Math.log10(runs.reduce((s,v)=>s+10**(v[0]/10),0)/n);
  const mean=runs.reduce((s,v)=>s+v[0],0)/n;
  return {n,db,sd:n>1?Math.sqrt(runs.reduce((s,v)=>s+(v[0]-mean)**2,0)/(n-1)):null,w:runs.reduce((s,v)=>s+v[1]/n,0),runs};
}

