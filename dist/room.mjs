// Octave-band energy absorption at 125 Hz through 8 kHz.
// https://github.com/LCAV/pyroomacoustics/blob/master/pyroomacoustics/data/materials.json
export const materials = {
  concrete: ['거친 콘크리트', [.02,.03,.03,.03,.04,.07,.07]],
  plaster: ['석고보드 · 흡음재 충전', [.15,.10,.06,.04,.04,.05,.05]],
  wood: ['목재 패널', [.27,.23,.22,.15,.10,.07,.06]],
  carpet: ['면 카펫', [.07,.31,.49,.81,.66,.54,.48]],
  glass: ['3 mm 단판 유리', [.08,.04,.03,.03,.02,.02,.02]],
  curtain: ['두꺼운 면 커튼', [.30,.45,.65,.56,.59,.71,.71]]
};
export const faces = [
  ['left','왼쪽 벽','plaster'],['right','오른쪽 벽','plaster'],
  ['floor','바닥','wood'],['ceiling','천장','plaster'],
  ['front','앞 벽','plaster'],['back','뒤 벽','plaster']
];
export function absorption(material,hz){
  const bands=materials[material][1];
  const band=Math.min(6,Math.max(0,Math.log2(hz/125)));
  const i=Math.floor(band), t=band-i;
  return bands[i]*(1-t)+bands[Math.min(i+1,6)]*t;
}
export function roomPaths(env,radius=0){
  const dims=[env.width,env.height,env.length];
  const source=[env.sx,env.sy,env.sz], mic=[env.mx,env.my,env.mz];
  for(let i=0;i<3;i++){
    if(!(mic[i]>0 && mic[i]<dims[i]))throw Error('마이크 좌표가 방 밖입니다. 방 크기와 좌표를 확인하세요.');
    const clearance=i===1?0:radius;
    if(!(source[i]>clearance && source[i]<dims[i]-clearance))throw Error('회전축과 날개가 방 안에 들어오도록 허브 위치를 조정하세요.');
  }
  const order=env.order;
  const paths=[];
  // Mirror receiver instead of rotor to retain emission direction in rotor coordinates.
  for(let x=-order;x<=order;x++)for(let y=-order;y<=order;y++)for(let z=-order;z<=order;z++){
    const n=Math.abs(x)+Math.abs(y)+Math.abs(z);
    if(n>order)continue;
    const hits=[];
    const delta=[x,y,z].map((tile,i)=>{
      const count=Math.abs(tile),odd=count%2;
      hits.push(Math.floor(count/2)+(tile<0?odd:0),Math.floor(count/2)+(tile>0?odd:0));
      return tile*dims[i]+(odd?dims[i]-mic[i]:mic[i])-source[i];
    });
    paths.push({delta,hits,n});
  }
  return paths.sort((a,b)=>a.n-b.n);
}
export function pathGain(hits,coefficients){
  return hits.reduce((gain,n,i)=>gain*coefficients[i]**n,1);
}

