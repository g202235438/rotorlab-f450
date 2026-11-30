import * as T from 'three';
import {prepareModel} from './model.js';
import {rotorOffsets,verticalStep} from './quad.mjs';
export function flight(host,state){
  host.innerHTML=`<h2>F450 X형 쿼드콥터 · 가상 비행</h2><p>APM 2.x / ArduCopter · FlySky FS-i6X / FS-iA6B (AFHDS 2A, PPM) · 3S 11.1 V 2200 mAh · GPS 없음 · 텔레메트리 기체 모듈만 장착</p>
  <details><summary>1045 기본 프로펠러 · 덕트 설계 치수</summary><p>기준 도안은 직경 254 mm(10인치), 반경 127 mm, 공칭 피치 114.3 mm(4.5인치)의 2엽입니다. 날개 단면은 예시 형상입니다.</p><p>덕트 초기 치수는 한쪽 날개 끝 간극 5 mm, 내경 264 mm, 벽 두께 3 mm, 외경 270 mm입니다. 현재 비행·음향 계산은 개방형 프로펠러 조건입니다.</p></details>
  <div class="quad-scene" style="height:290px;background:#172936"></div>
  <p><button class="primary" type="button" data-fly>이륙 · 설정 높이 유지</button> <button class="outline" type="button" data-land>착륙</button></p>
  <output></output><p>대각 모터 간격 450 mm 가정. 수평 자세에서 수직 운동만 계산합니다. 목표 높이는 방 설정의 허브 높이입니다. 추력은 이상적인 고도 제어기의 요구값이며 로터 회전은 관찰용 저속 재생입니다.</p>`;
  const area=host.querySelector('.quad-scene'),out=host.querySelector('output');
  let renderer;
  try{renderer=new T.WebGLRenderer({antialias:true});}catch{area.textContent='3D 표시를 사용할 수 없습니다.';return;}
  area.append(renderer.domElement);renderer.setClearColor(0x172936);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(36,1,.01,100);
  scene.add(new T.HemisphereLight(0xffffff,0x8aa4aa,2.5));
  const light=new T.DirectionalLight(0xffffff,2);light.position.set(2,4,2);scene.add(light);
  scene.add(new T.GridHelper(8,32,0x518479,0x354753));
  const craft=new T.Group();scene.add(craft);
  function box(x,y,z,color){
    const mesh=new T.Mesh(new T.BoxGeometry(x,y,z),new T.MeshStandardMaterial({color}));
    craft.add(mesh);return mesh;
  }
  box(.13,.045,.15,0x404951);
  const rotors=[];
  for(const [x,z] of rotorOffsets){
    const arm=box(.021,.018,.225,z<0?0xb64c3b:0xd2dce0);
    arm.rotation.y=Math.atan2(x,z);arm.position.set(x*.07955,0,z*.07955);
    const pivot=new T.Group();pivot.position.set(x*.1591,.033,z*.1591);craft.add(pivot);rotors.push(pivot);
  }
  const resize=new ResizeObserver(()=>{const w=area.clientWidth,h=area.clientHeight;if(!w||!h)return;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();});resize.observe(area);
  let flying=false,s={height:0,speed:0,thrust:0},last=0,signature='',lastText=0;
  host.querySelector('[data-fly]').onclick=()=>{flying=true;};
  host.querySelector('[data-land]').onclick=()=>{flying=false;};
  function frame(now){
    requestAnimationFrame(frame);
    const dt=Math.min(.05,Math.max(0,(now-last)/1000));last=now;
    const m=state.models.find(item=>item.id===state.active)||state.models[0];
    if(!m)return;
    const key=[m.id,m.diameter,m.axis].join('/');
    if(key!==signature){
      signature=key;
      rotors.forEach((r,i)=>{
        r.traverse(o=>{if(o.isMesh)o.material.dispose();});r.clear();
        const {object}=prepareModel(m.source,m.axis,m.diameter,m.color);
        object.scale.multiplyScalar(.001);if(i%2)object.scale.z*=-1;r.add(object);
      });
    }
    const mass=document.getElementById('hover-mass').valueAsNumber;
    const goal=document.getElementById('room-sy').valueAsNumber,ceiling=document.getElementById('room-height').valueAsNumber;
    if(!(mass>0&&goal>0&&goal<ceiling)){out.textContent='질량과 실내 목표 높이를 확인하세요.';return;}
    s=verticalStep(s,flying?goal:0,mass,dt);
    craft.position.y=s.height+.025;
    rotors.forEach((r,i)=>{if(s.thrust>0)r.rotation.y+=dt*state.rpm*Math.PI/30*.02*(i%2?-1:1)*state.direction;});
    camera.position.set(.8,craft.position.y+.55,1);camera.lookAt(0,craft.position.y,0);
    renderer.render(scene,camera);
    if(now-lastText>120){lastText=now;out.textContent=`상승 높이 ${s.height.toFixed(2)} m · 수직 속도 ${s.speed.toFixed(2)} m/s · 총 요구 추력 ${s.thrust.toFixed(2)} N · 모터당 ${(s.thrust/4).toFixed(2)} N`;}
  }
  requestAnimationFrame(frame);
}
