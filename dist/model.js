import * as THREE from 'three';

function surfaceGeometry(rings){
  const vertices=[],indices=[];const n=rings.length,m=rings[0].length;
  for(const ring of rings)for(const p of ring)vertices.push(...p);
  for(let j=0;j<n-1;j++)for(let k=0;k<m;k++){const a=j*m+k,b=j*m+(k+1)%m,d=(j+1)*m+k,e=(j+1)*m+(k+1)%m;indices.push(a,d,b,b,d,e);}
  for(const end of [0,n-1]){const ring=rings[end];const center=ring.reduce((a,p)=>a.map((v,i)=>v+p[i]/m),[0,0,0]);const ci=vertices.length/3;vertices.push(...center);for(let k=0;k<m;k++){const a=end*m+k,b=end*m+(k+1)%m;indices.push(...(end===0?[ci,a,b]:[ci,b,a]));}}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.setIndex(indices);g.computeVertexNormals();return g;
}

export function conventionalGeometry(blades=2){
  const group=new THREE.Group();
  const rings=[];
  for(let j=0;j<=42;j++){
    const t=j/42,r=15+t*(127-15);
    const chord=(15+19*Math.sin(Math.PI*t*.83))*(1-.77*Math.pow(t,5));
    const pitch=Math.atan2(114.3,2*Math.PI*r);
    const ring=[];
    for(let k=0;k<32;k++){
      const theta=k/32*Math.PI*2;
      const q=(1+Math.cos(theta))/2;
      const thickness=5*.12*(.2969*Math.sqrt(Math.max(0,q))-.126*q-.3516*q*q+.2843*q**3-.1036*q**4)*chord;
      const z=(q-.38)*chord,y=Math.sign(Math.sin(theta))*thickness+chord*.025*Math.sin(Math.PI*q);
      const azimuth=(z*Math.cos(pitch)-y*Math.sin(pitch)+8*t*t)/r;
      ring.push([r*Math.cos(azimuth),y*Math.cos(pitch)+z*Math.sin(pitch),r*Math.sin(azimuth)]);
    }
    rings.push(ring);
  }
  const geometry=surfaceGeometry(rings);
  for(let i=0;i<blades;i++){const mesh=new THREE.Mesh(geometry);mesh.rotation.y=i*2*Math.PI/blades;group.add(mesh);}
  group.add(new THREE.Mesh(new THREE.CylinderGeometry(16,16,8,48)));
  return group;
}

export function toroidalGeometry(){
  const group=new THREE.Group();
  const curve=new THREE.CatmullRomCurve3([
    new THREE.Vector3(14,1,0),new THREE.Vector3(42,5,22),new THREE.Vector3(90,8,27),
    new THREE.Vector3(119,2,3),new THREE.Vector3(94,-5,-23),new THREE.Vector3(44,-3,-19)
  ],true,'centripetal');
  const rings=[];
  for(let j=0;j<=160;j++){
    const t=j/160,p=curve.getPointAt(t%1),tangent=curve.getTangentAt(t%1);
    const horizontal=new THREE.Vector3(-tangent.z,0,tangent.x).normalize();
    const pitch=.28*Math.sin(2*Math.PI*t)+.12;
    const normal=horizontal.clone().multiplyScalar(Math.cos(pitch)).add(new THREE.Vector3(0,Math.sin(pitch),0));
    const vertical=new THREE.Vector3().crossVectors(tangent,normal).normalize();
    const width=11+6*Math.sin(Math.PI*t)**2;
    const ring=[];
    for(let k=0;k<12;k++){const a=k/12*Math.PI*2;const v=p.clone().addScaledVector(normal,Math.cos(a)*width/2).addScaledVector(vertical,Math.sin(a)*1.15);ring.push(v.toArray());}
    rings.push(ring);
  }
  const geometry=surfaceGeometry(rings);
  for(let i=0;i<2;i++){const mesh=new THREE.Mesh(geometry);mesh.rotation.y=i*Math.PI;group.add(mesh);}
  group.add(new THREE.Mesh(new THREE.CylinderGeometry(16,16,8,48)));
  return group;
}

export function prepareModel(source,axis='Y',diameter=254,color='#cce5df',wireframe=false){
  const copy=source.clone(true);
  copy.updateMatrixWorld(true);
  const before=new THREE.Box3().setFromObject(copy),center=before.getCenter(new THREE.Vector3());
  // Rotation axis: the bounding-box centre is off-axis for odd blade counts, so the in-plane centre is the
  // surface-area-weighted centroid (on the axis for any rotationally symmetric propeller).
  {let wsum=0;const acc=new THREE.Vector3(),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),ab=new THREE.Vector3(),ac=new THREE.Vector3();
   copy.traverse(o=>{if(!o.isMesh)return;const pos=o.geometry.getAttribute('position'),idx=o.geometry.index,n=idx?idx.count:pos.count;
     for(let i=0;i<n;i+=3){a.fromBufferAttribute(pos,idx?idx.getX(i):i).applyMatrix4(o.matrixWorld);b.fromBufferAttribute(pos,idx?idx.getX(i+1):i+1).applyMatrix4(o.matrixWorld);c.fromBufferAttribute(pos,idx?idx.getX(i+2):i+2).applyMatrix4(o.matrixWorld);
       const w=ab.subVectors(b,a).cross(ac.subVectors(c,a)).length();if(!(w>0))continue;wsum+=w;acc.x+=w*(a.x+b.x+c.x)/3;acc.y+=w*(a.y+b.y+c.y)/3;acc.z+=w*(a.z+b.z+c.z)/3;}});
   if(wsum>0){acc.divideScalar(wsum);for(const k of ['x','y','z'])if(k!==axis.toLowerCase())center[k]=acc[k];}}
  copy.position.sub(center);
  const oriented=new THREE.Group();oriented.add(copy);
  const axisVector={X:new THREE.Vector3(1,0,0),Y:new THREE.Vector3(0,1,0),Z:new THREE.Vector3(0,0,1)}[axis];
  oriented.quaternion.setFromUnitVectors(axisVector,new THREE.Vector3(0,1,0));
  oriented.updateMatrixWorld(true);
  let maxRadius=0,triangles=0;
  const v=new THREE.Vector3();
  oriented.traverse(o=>{if(!o.isMesh)return;const p=o.geometry.getAttribute('position');for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld);maxRadius=Math.max(maxRadius,Math.hypot(v.x,v.z));}triangles+=(o.geometry.index?o.geometry.index.count:p.count)/3;o.material=new THREE.MeshStandardMaterial({color,roughness:.33,metalness:.4,side:THREE.DoubleSide,wireframe});o.castShadow=true;o.receiveShadow=true;});
  if(!Number.isFinite(maxRadius)||maxRadius<.000001)throw new Error('회전 반경을 확인할 수 없는 도안입니다.');
  oriented.scale.setScalar(diameter/(maxRadius*2));
  return {object:oriented,sourceDiameter:maxRadius*2,triangles:Math.round(triangles)};
}

export function modelDimensions(source){
  source.updateMatrixWorld(true);
  const size=new THREE.Box3().setFromObject(source).getSize(new THREE.Vector3());
  const axis=['X','Y','Z'][[size.x,size.y,size.z].indexOf(Math.min(size.x,size.y,size.z))];
  return {size,axis};
}

export function addTestStand(scene){
  const gray=new THREE.MeshStandardMaterial({color:0x283a49,metalness:.68,roughness:.3});
  const copper=new THREE.MeshStandardMaterial({color:0xc98a52,metalness:.73,roughness:.3});
  const dark=new THREE.MeshStandardMaterial({color:0x0f1a25,metalness:.45,roughness:.4});
  const metal=new THREE.MeshStandardMaterial({color:0xa2b6c3,metalness:.8,roughness:.25});
  function cylinder(rt,rb,h,y,mat){const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,64),mat);m.position.y=y;m.castShadow=true;m.receiveShadow=true;scene.add(m);return m;}
  cylinder(73,78,9,5,dark);cylinder(18,26,73,47,gray);cylinder(32,32,5,86,gray);
  cylinder(23,23,26,102,dark);cylinder(23.5,23.5,4,90,metal);cylinder(23.5,23.5,5,116,gray);
  for(let i=0;i<12;i++){const a=i/12*Math.PI*2,m=new THREE.Mesh(new THREE.CylinderGeometry(3.5,3.5,15,12),copper);m.position.set(18*Math.cos(a),103,18*Math.sin(a));m.castShadow=true;scene.add(m);}
  cylinder(6,6,18,126,metal);
  for(let i=0;i<4;i++){const a=Math.PI/4+i*Math.PI/2;const screw=new THREE.Mesh(new THREE.CylinderGeometry(3,3,2,6),metal);screw.position.set(57*Math.cos(a),10,57*Math.sin(a));scene.add(screw);}
  const ring=new THREE.Mesh(new THREE.TorusGeometry(65,.75,8,96),new THREE.MeshBasicMaterial({color:0x24796c}));ring.rotation.x=Math.PI/2;ring.position.y=10;scene.add(ring);
}
