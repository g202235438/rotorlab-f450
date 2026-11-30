export const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
export function metrics(rpm,diameterMm,blades,temperatureC=20,pressurePa=101325){
  const hz=rpm/60, radius=diameterMm/2000, omega=hz*2*Math.PI;
  const kelvin=temperatureC+273.15;
  const density=pressurePa/(287.05*kelvin),soundSpeed=Math.sqrt(1.4*287.05*kelvin);
  return {hz,omega,bpf:hz*blades,tipSpeed:omega*radius,mach:omega*radius/soundSpeed,density,soundSpeed};
}
export function nextAngle(angle,rpm,seconds,playback=1,direction=1){
  return ((angle+rpm/60*2*Math.PI*seconds*playback*direction)%(2*Math.PI)+2*Math.PI)%(2*Math.PI);
}
export function csvCell(value){return '"'+String(value??'').replaceAll('"','""')+'"';}
export function modelId(){return globalThis.crypto?.randomUUID?.()??`${Date.now()}-${Math.random().toString(36).slice(2)}`;}

