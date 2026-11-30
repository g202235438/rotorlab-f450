import {predict} from './acoustics.mjs';
export const rotorOffsets=[[-1,-1],[1,-1],[1,1],[-1,1]];
export function aircraftTones(cells,model,env){
  if(!env.quad)return predict(cells,model,env);
  const diagonal=.450, offset=diagonal/(2*Math.SQRT2);
  if(model.diameter/1000>=diagonal/Math.SQRT2)throw Error('인접 로터의 회전면이 겹칩니다. 직경을 확인하세요.');
  // Opposite-handed rotor: reflect z; azimuth Fourier coefficients conjugate.
  const mirrored=cells.map(c=>({...c,imag:c.imag.map(v=>-v)}));
  const runs=rotorOffsets.map(([x,z],i)=>predict(i%2?mirrored:cells,model,{
    ...env,sx:env.sx+x*offset,sz:env.sz+z*offset,direction:i%2?-env.direction:env.direction
  }));
  return runs[0].map((tone,i)=>({hz:tone.hz,...Object.fromEntries(
    ['rms','direct','previous'].map(key=>[key,Math.hypot(...runs.map(run=>run[i][key]))]))}));
}
export function verticalStep(s,target,mass,dt,availableThrust){
  if(target===0 && s.height<.001 && Math.abs(s.speed)<.01)return {height:0,speed:0,thrust:0};
  const gravity=9.80665;
  const acceleration=Math.max(-gravity,Math.min(3,4*(target-s.height)-4*s.speed));
  const requested=mass*(gravity+acceleration);
  const thrust=availableThrust ? availableThrust(requested) : requested;
  const speed=s.speed+(thrust/mass-gravity)*dt;
  const height=Math.max(0,s.height+speed*dt);
  return {height,speed:height===0?0:speed,thrust:height===0&&target===0?0:thrust};
}
