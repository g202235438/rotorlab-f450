import {absorption,faces,pathGain,roomPaths} from './room.mjs';
// Frequency-domain rotating surface monopoles. SI units, RMS relative to 20 µPa.
const tau = 2 * Math.PI;
export function bessel(order, x) {
  let term = 1;
  for (let j = 1; j <= order; j++) term *= x / (2*j);
  let sum = term;
  for (let j = 1; j <= 60; j++) {
    term *= -x*x / (4*j*(order+j));
    sum += term;
    if (Math.abs(term) < Math.abs(sum)*1e-14) break;
  }
  return sum;
}
export function summarizeSurface(triangles, radius, passages) {
  const cells = new Map();
  for(let i=0;i<triangles.length;i+=9) {
    const [ax,ay,az,bx,by,bz,cx,cy,cz] = triangles.subarray(i,i+9);
    const x=(ax+bx+cx)/3, y=(ay+by+cy)/3, z=(az+bz+cz)/3;
    const areaX=((by-ay)*(cz-az)-(bz-az)*(cy-ay))/2;
    const areaZ=((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))/2;
    const flux=x*areaZ-z*areaX;
    if(!flux) continue;
    const r=Math.hypot(x,z), angle=Math.atan2(z,x);
    const key=Math.floor(r/radius*96)+','+Math.floor(y/radius*64);
    let cell=cells.get(key);
    if(!cell){cell={r:0,y:0,w:0,real:[0,0,0],imag:[0,0,0]};cells.set(key,cell);}
    const w=Math.abs(flux); cell.r+=w*r;cell.y+=w*y;cell.w+=w;
    for(let j=0;j<3;j++){
      const phase=(j+1)*passages*angle;
      cell.real[j]+=flux*Math.cos(phase);cell.imag[j]+=flux*Math.sin(phase);
    }
  }
  for(const c of cells.values()){c.r/=c.w;c.y/=c.w;}
  return [...cells.values()];
}
export function predict(cells, model, env) {
  const {rpm,temperature,pressure,direction}=env;
  const speed=Math.sqrt(1.4*287.05*(temperature+273.15)), rho=pressure/(287.05*(temperature+273.15));
  const omega=tau*rpm/60, radius=model.diameter/2000;
  const rays=roomPaths(env,radius);
  if(omega*radius/speed>0.45) throw Error('간이 해석 범위(끝 마하수 0.45 이하)를 벗어납니다.');
  const direct=Math.hypot(...rays[0].delta), kMax=3*model.blades*omega/speed;
  if(direct<Math.max(4*radius,2*kMax*radius*radius)) throw Error('원거리 근사에 비해 마이크가 너무 가깝습니다. 거리를 늘리세요.');
  const tones=[];
  for(let j=0;j<3;j++){
    const order=(j+1)*model.blades, k=order*omega/speed, spin=-direction;
    const coefficients=faces.map(([key])=>Math.sqrt(1-absorption(env[key],order*rpm/60)));
    let re=0, im=0,directAmplitude=0, previousAmplitude=0;
    for(const {delta:[dx,dy,dz],hits,n} of rays){
      const gain=pathGain(hits,coefficients);
      if(!gain) continue;
      const d=Math.hypot(dx,dy,dz), horizontal=Math.hypot(dx,dz)/d;
      const base=order*Math.PI/2-k*d-spin*order*Math.atan2(dz,dx);
      for(const c of cells){
        const phase=base+k*c.y*dy/d;
        const weight=gain/d*bessel(order,k*c.r*horizontal);
        const a=c.real[j], b=spin*c.imag[j];
        re+=weight*(a*Math.cos(phase)-b*Math.sin(phase));
        im+=weight*(a*Math.sin(phase)+b*Math.cos(phase));
      }
      if(n===0)directAmplitude=Math.hypot(re,im);
      if(n<env.order)previousAmplitude=Math.hypot(re,im);
    }
    const scale=Math.SQRT2*rho*omega*(order*omega)/(4*Math.PI);
    const rms=scale*Math.hypot(re,im);
    tones.push({hz:order*rpm/60,rms,direct:scale*directAmplitude,previous:scale*previousAmplitude});
  }
  return tones;
}
export function level(rms){return rms>0?20*Math.log10(rms/0.00002):-Infinity;}

