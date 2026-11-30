import {aircraftTones as predict} from './quad.mjs';
import {summarizeSurface} from './acoustics.mjs';
const cache=new Map();
self.onmessage=({data})=>{
  const {id,key,triangles,model,env,seats}=data;
  try{
    if(triangles){
      if(cache.size>=12)cache.delete(cache.keys().next().value);
      cache.set(key,summarizeSurface(triangles,model.diameter/2000,model.blades));
    }
    if(!cache.has(key)){self.postMessage({id,key,missing:true});return;}
    const cells=cache.get(key);
    let tones, primaryError;
    try{tones=predict(cells,model,env);}
    catch(e){primaryError=e.message;}
    const seatResults=seats.map(({mx,my,mz})=>{
      try{
        const tones=predict(cells,model,{...env,mx,my,mz});
        return {tones};
      }catch(e){return {error:e.message};}
    });
    self.postMessage({id,tones,primaryError,seatResults});
  }catch(e){self.postMessage({id,error:e.message});}
};
