import {soundLab} from './sound.js';
import {level} from './acoustics.mjs';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {STLLoader} from 'three/addons/loaders/STLLoader.js';
import {ThreeMFLoader} from 'three/addons/loaders/3MFLoader.js';
import {unzipSync,strFromU8} from 'three/addons/libs/fflate.module.js';
import {metrics,nextAngle,clamp,csvCell,modelId} from './mechanics.mjs';
import {conventionalGeometry,toroidalGeometry,prepareModel,modelDimensions,addTestStand} from './model.js';

const $=id=>document.getElementById(id);
const palette=['#cce9df','#d7a790','#9fbce1','#dfc188','#b5a3cf','#96cbbd'];
const state={models:[],active:null,compare:false,running:true,rpm:3000,playback:.02,direction:1,wireframe:false,temperature:20,pressure:101325,view:'perspective',angle:0,viewers:[],lastTime:null};
let toastTimer,refreshTimer,database;
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=(n,d=0)=>Number(n).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const activeModel=()=>state.models.find(m=>m.id===state.active)??state.models[0];
function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),4500);}

function addDemoModels(){
  state.models.push({id:'demo-standard-1045',name:'1045 기본형 · 2엽',type:'demo',source:conventionalGeometry(),diameter:254,blades:2,axis:'Y',color:palette[0],selected:true,triangles:0},
                    {id:'demo-toroidal',name:'토로이달형 · 예시',type:'demo',source:toroidalGeometry(),diameter:254,blades:2,axis:'Y',color:palette[1],selected:true,triangles:0});
  state.active=state.models[0].id;
}

const propIcon=loop=>loop?'<svg viewBox="0 0 40 40"><ellipse cx="12" cy="20" rx="10" ry="6" transform="rotate(-28 12 20)"/><ellipse cx="28" cy="20" rx="10" ry="6" transform="rotate(-28 28 20)"/><circle cx="20" cy="20" r="3"/></svg>':'<svg viewBox="0 0 40 40"><path d="M18 21C2 23 1 13 8 13c5 0 8 4 12 7m2-1c16-2 17 8 10 8-5 0-8-4-12-7"/><circle cx="20" cy="20" r="3"/></svg>';

function renderLibrary(){
  $('model-count').textContent=state.models.length;
  $('model-list').innerHTML=state.models.map(m=>`<article class="model-row ${m.id===state.active?'active':''}" data-model="${escape(m.id)}" tabindex="0" role="button" aria-label="${escape(m.name)} 선택" aria-pressed="${m.id===state.active}"><div class="model-top"><span class="model-icon ${m.id==='demo-toroidal'?'loop':''}">${propIcon(m.id==='demo-toroidal')}</span><div class="model-name">${escape(m.name)}<span class="model-tag">${m.type==='demo'?'예시 형상 · 성능 미검증':m.format.toUpperCase()+' · 내 도안'}</span></div></div><div class="model-bottom"><span>Ø ${number(m.diameter)} mm</span><label class="compare-check"><input type="checkbox" data-compare="${escape(m.id)}" ${m.selected?'checked':''}>비교</label></div>${m.type==='upload'?`<button class="remove-model" data-remove="${escape(m.id)}" aria-label="${escape(m.name)} 삭제"><svg><use href="#i-close"/></svg></button>`:''}</article>`).join('');
  $('model-list').querySelectorAll('[data-model]').forEach(el=>{const choose=()=>{state.active=el.dataset.model;const picked=activeModel();if(state.compare&&!picked.selected){const selected=state.models.filter(m=>m.selected);if(selected.length>=2)selected[selected.length-1].selected=false;picked.selected=true;}renderLibrary();syncFields();rebuildScenes();updateMetrics();};el.addEventListener('click',e=>{if(e.target.closest('input,label,button'))return;choose();});el.addEventListener('keydown',e=>{if(e.target===el&&(e.key==='Enter'||e.key===' ')){e.preventDefault();choose();}});});
  $('model-list').querySelectorAll('[data-compare]').forEach(input=>input.addEventListener('change',()=>{const m=state.models.find(m=>m.id===input.dataset.compare);if(input.checked&&state.models.filter(m=>m.selected).length>=2){input.checked=false;toast('나란히 볼 도안은 최대 2개입니다. 기존 선택을 해제해 주세요.');return;}m.selected=input.checked;if(state.compare)rebuildScenes();}));
  $('model-list').querySelectorAll('[data-remove]').forEach(btn=>btn.addEventListener('click',()=>{const i=state.models.findIndex(m=>m.id===btn.dataset.remove);if(i<0)return;const [m]=state.models.splice(i,1);if(m.type==='upload')dbDelete(m.id);if(state.active===m.id)state.active=state.models[0].id;renderLibrary();syncFields();rebuildScenes();updateMetrics();}));
}

function syncFields(){const m=activeModel();$('diameter').value=m.diameter;$('blades').value=m.blades;$('axis').value=m.axis;$('axis-help').textContent=m.type==='demo'?'예시 도안은 Y축을 기준으로 회전합니다.':'얇은 방향을 회전축으로 자동 추정했습니다. 허브 중심·회전축 정렬을 확인해 주세요.';}

function updateMetrics(){ acoustic.update();
  const m=activeModel(),k=metrics(state.rpm,m.diameter,m.blades,state.temperature,state.pressure);
  $('tip-speed').innerHTML=`${number(k.tipSpeed,2)}<small>m/s</small>`;
  $('mach').textContent=`마하 ${number(k.mach,3)}`;
  $('bpf').innerHTML=`${number(k.bpf,k.bpf%1?1:0)}<small>Hz</small>`;
  $('density').innerHTML=`${number(k.density,3)}<small>kg/m³</small>`;
  $('air-condition').textContent=`${state.temperature} °C · 건조 공기`;
  $('rpm-inline').textContent=`${number(state.rpm)} RPM`;
  $('scene-caption').textContent=state.compare?'동일 RPM · 동일 공간 척도':m.name;
  $('comparison-body').innerHTML=state.models.map(m=>{const k=metrics(state.rpm,m.diameter,m.blades,state.temperature,state.pressure);return `<tr><td><span class="table-name"><i class="color-dot" style="background:${m.color}"></i>${escape(m.name)}<span class="table-tag">${m.type==='demo'?'예시':'내 도안'}</span></span></td><td>${number(m.diameter)} mm</td><td>${m.blades}</td><td>${number(state.rpm)} RPM</td><td>${number(k.tipSpeed,2)} m/s</td><td>${number(k.bpf,1)} Hz</td><td><span class="pending">해석 대기</span></td></tr>`;}).join('');
}

function disposeViewer(v){v.resize.disconnect();v.controls.dispose();v.scene.traverse(o=>{if(o.isMesh){const mats=Array.isArray(o.material)?o.material:[o.material];for(const m of mats)m?.dispose();}if(o.userData.ownedGeometry)o.geometry?.dispose();});v.renderer.dispose();v.renderer.forceContextLoss();v.host.remove();}

function makeViewer(model,sharedDiameter,cameraState){
  const host=document.createElement('div');host.className='scene-host';host.style.cssText='position:relative;flex:1;min-width:0;height:100%;';$('scene').append(host);
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));renderer.setClearColor(0x15212d);renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.38;host.append(renderer.domElement);
  renderer.domElement.setAttribute('aria-label',`${model.name} 3D 회전 장면`);renderer.domElement.setAttribute('role','img');
  const scene=new THREE.Scene();scene.fog=new THREE.Fog(0x15212d,sharedDiameter*2.6,sharedDiameter*9);
  const camera=new THREE.PerspectiveCamera(36,1,1,sharedDiameter*30);
  const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.dampingFactor=.08;controls.minDistance=sharedDiameter*.45;controls.maxDistance=sharedDiameter*8;controls.maxPolarAngle=Math.PI*.86;controls.target.set(0,105,0);
  if(cameraState){camera.position.copy(cameraState.position);controls.target.copy(cameraState.target);}else if(state.view==='top'){camera.position.set(0,105+sharedDiameter*2.4,.01);}else camera.position.set(sharedDiameter*1.25,sharedDiameter*.95+100,sharedDiameter*1.6);
  controls.update();
  scene.add(new THREE.HemisphereLight(0xd7ecf1,0x233344,2.1));
  const key=new THREE.DirectionalLight(0xe2f7ff,3.2);key.position.set(160,450,150);key.castShadow=true;key.shadow.mapSize.set(1024,1024);key.shadow.camera.left=-sharedDiameter;key.shadow.camera.right=sharedDiameter;key.shadow.camera.top=sharedDiameter;key.shadow.camera.bottom=-sharedDiameter;key.shadow.camera.far=2000;key.shadow.bias=-.0003;scene.add(key);
  const fill=new THREE.DirectionalLight(0x49d6b4,1.7);fill.position.set(-260,180,-200);scene.add(fill);
  const warm=new THREE.DirectionalLight(0xffd9b0,1.1);warm.position.set(50,120,-250);scene.add(warm);
  const plane=new THREE.Mesh(new THREE.PlaneGeometry(10000,10000),new THREE.MeshStandardMaterial({color:0x15212d,roughness:.9,metalness:.1}));plane.rotation.x=-Math.PI/2;plane.receiveShadow=true;plane.userData.ownedGeometry=true;scene.add(plane);
  const grid=new THREE.GridHelper(4000,40,0x304957,0x243b49);grid.position.y=.5;grid.material.transparent=true;grid.material.opacity=.4;scene.add(grid);
  addTestStand(scene);
  const prepared=prepareModel(model.source,model.axis,model.diameter,model.color,state.wireframe);model.triangles=prepared.triangles;
  const rotor=new THREE.Group();rotor.position.y=135;rotor.add(prepared.object);rotor.rotation.y=state.angle;scene.add(rotor);
  const nut=new THREE.Mesh(new THREE.CylinderGeometry(7,7,5,6),new THREE.MeshStandardMaterial({color:0xd6e4e7,metalness:.8,roughness:.2}));nut.position.y=7;rotor.add(nut);
  const circle=new THREE.Mesh(new THREE.RingGeometry(model.diameter/2+.5,model.diameter/2+1,128),new THREE.MeshBasicMaterial({color:0x478976,transparent:true,opacity:.24,side:THREE.DoubleSide}));circle.rotation.x=-Math.PI/2;circle.position.y=135;scene.add(circle);
  const resize=new ResizeObserver(()=>{const {width,height}=host.getBoundingClientRect();if(!width||!height)return;renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();});resize.observe(host);
  return {renderer,scene,camera,controls,rotor,resize,host};
}

function rebuildScenes(reset=false){
  const old=state.viewers[0];const cameraState=old&&!reset?{position:old.camera.position.clone(),target:old.controls.target.clone()}:null;
  for(const v of state.viewers)disposeViewer(v);state.viewers=[];
  $('scene').style.display='flex';$('viewport-error').hidden=true;
  let selected=state.compare?state.models.filter(m=>m.selected).slice(0,2):[activeModel()];
  if(!selected.length)selected=[activeModel()];
  const sharedDiameter=Math.max(...selected.map(m=>m.diameter),200);
  try{for(const model of selected)state.viewers.push(makeViewer(model,sharedDiameter,cameraState));}catch(error){console.error(error);$('viewport-error').hidden=false;$('viewport-error').textContent='3D 화면을 시작하지 못했습니다. WebGL을 지원하는 브라우저에서 하드웨어 가속을 켠 뒤 다시 열어 주세요.';}
  $('canvas-labels').innerHTML=state.compare&&selected.length===2?selected.map(m=>`<span>${escape(m.name)} · Ø ${number(m.diameter)} mm</span>`).join(''):'';
  for(const v of state.viewers){v.controls.addEventListener('change',()=>{if(v.syncing)return;for(const other of state.viewers){if(other===v)continue;other.syncing=true;other.camera.position.copy(v.camera.position);other.controls.target.copy(v.controls.target);other.controls.update();other.syncing=false;}});}
  updateMetrics();
}

function animate(time){
  requestAnimationFrame(animate);
  const dt=state.lastTime===null?0:Math.min((time-state.lastTime)/1000,.1);state.lastTime=time;
  if(state.running)state.angle=nextAngle(state.angle,state.rpm,dt,state.playback,state.direction);
  for(const v of state.viewers){v.rotor.rotation.y=state.angle;v.controls.update();v.renderer.render(v.scene,v.camera);}
}

function updateTransport(){const on=state.running&&state.rpm>0;const label=on?'회전 중':state.rpm===0?'0 RPM · 정지':'일시정지';$('rotation-label').textContent=label;$('scene-state').textContent=label;$('scene-state').classList.toggle('paused',!on);$('play').innerHTML=`<svg><use href="#i-${state.running?'pause':'play'}"/></svg>`;$('play').setAttribute('aria-label',state.running?'회전 일시정지':'회전 시작');$('step').disabled=state.running;}

function setRpm(value){state.rpm=clamp(Number(value)||0,0,12000);$('rpm').value=state.rpm;$('rpm-range').value=state.rpm;updateMetrics();updateTransport();}

function decodeFile(buffer,format){
  if(format==='stl'){const geometry=new STLLoader().parse(buffer);if(!geometry.getAttribute('position')?.count)throw new Error('STL 메시가 비어 있습니다.');return {source:new THREE.Group().add(new THREE.Mesh(geometry)),unit:'STL 단위 확인 필요'};}
  const zip=unzipSync(new Uint8Array(buffer));
  const names=Object.keys(zip);const name=names.find(n=>/^3d\/3dmodel\.model$/i.test(n))??names.find(n=>/\.model$/i.test(n));
  const xml=name?new DOMParser().parseFromString(strFromU8(zip[name]),'application/xml'):null;
  const unit=xml?.documentElement?.getAttribute('unit')||'millimeter';
  const scale={micron:.001,millimeter:1,centimeter:10,inch:25.4,foot:304.8,meter:1000}[unit];
  if(!scale)throw new Error('지원하지 않는 3MF 길이 단위입니다.');
  const source=new ThreeMFLoader().parse(buffer);if(!source)throw new Error('3MF 모델을 읽을 수 없습니다.');source.scale.multiplyScalar(scale);source.updateMatrixWorld(true);
  return {source,unit};
}

async function importFiles(files){
  const list=Array.from(files);let added=0;const addedIds=[];
  for(const file of list){try{
    const format=file.name.split('.').pop().toLowerCase();if(!['stl','3mf'].includes(format))throw new Error('STL 또는 3MF 파일을 선택해 주세요.');
    if(file.size>50*1024*1024)throw new Error('파일당 50 MB까지 불러올 수 있습니다.');
    const buffer=await file.arrayBuffer(),{source,unit}=decodeFile(buffer,format);
    let vertices=0;source.traverse(o=>{if(o.isMesh)vertices+=o.geometry.getAttribute('position')?.count||0;});if(!vertices)throw new Error('표시할 메시가 없습니다.');if(vertices>2500000)throw new Error('메시가 너무 큽니다. 250만 정점 이하로 내보내 주세요.');
    const {axis}=modelDimensions(source);const prepared=prepareModel(source,axis,254);
    const rawDiameter=prepared.sourceDiameter;const diameter=rawDiameter>=20&&rawDiameter<=2000?Math.round(rawDiameter*10)/10:254;
    prepared.object.traverse(o=>{if(o.isMesh)o.material.dispose();});
    const model={id:modelId(),name:file.name,type:'upload',format,source,diameter,blades:2,axis,color:palette[state.models.length%palette.length],selected:false,triangles:prepared.triangles,buffer,unit};
    state.models.push(model);state.active=model.id;added++;addedIds.push(model.id);await dbPut(model);
  }catch(error){console.error(error);toast(`${file.name}: ${error.message}`);}}
  if(added){state.compare=added>=2;if(state.compare)for(const m of state.models)m.selected=addedIds.slice(-2).includes(m.id);$('single-view').classList.toggle('active',!state.compare);$('compare-view').classList.toggle('active',state.compare);renderLibrary();syncFields();rebuildScenes(true);updateMetrics();toast(`${added}개 도안을 불러왔습니다. 회전축·허브 중심·직경을 확인해 주세요.`);}
  $('files').value='';
}

function openDatabase(){return new Promise(resolve=>{try{const req=indexedDB.open('rotor-lab-files',1);req.onupgradeneeded=()=>req.result.createObjectStore('models',{keyPath:'id'});req.onsuccess=()=>{database=req.result;resolve();};req.onerror=()=>resolve();}catch{resolve();}});}
function dbPut(model){return new Promise(resolve=>{if(!database)return resolve();try{const {source,...record}=model;const tx=database.transaction('models','readwrite');tx.objectStore('models').put(record);tx.oncomplete=()=>resolve();tx.onerror=()=>resolve();}catch{resolve();}});}
function dbDelete(id){if(!database)return;database.transaction('models','readwrite').objectStore('models').delete(id);}
async function restoreFiles(){await openDatabase();if(!database)return;const records=await new Promise(resolve=>{const req=database.transaction('models').objectStore('models').getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>resolve([]);});for(const m of records){try{m.source=decodeFile(m.buffer,m.format).source;m.selected=false;state.models.push(m);}catch{dbDelete(m.id);}}if(records.length){renderLibrary();updateMetrics();}}

function bind(){
  const browse=()=>$('files').click();$('import-top').addEventListener('click',browse);$('browse').addEventListener('click',e=>{e.stopPropagation();browse();});$('dropzone').addEventListener('click',e=>{if(!e.target.closest('button'))browse();});$('dropzone').addEventListener('keydown',e=>{if(e.target===$('dropzone')&&(e.key==='Enter'||e.key===' ')){e.preventDefault();browse();}});
  $('files').addEventListener('change',e=>importFiles(e.target.files));for(const event of ['dragenter','dragover'])$('dropzone').addEventListener(event,e=>{e.preventDefault();$('dropzone').classList.add('drag');});for(const event of ['dragleave','drop'])$('dropzone').addEventListener(event,e=>{e.preventDefault();$('dropzone').classList.remove('drag');});$('dropzone').addEventListener('drop',e=>importFiles(e.dataTransfer.files));window.addEventListener('dragover',e=>e.preventDefault());window.addEventListener('drop',e=>e.preventDefault());
  $('rpm').addEventListener('input',e=>setRpm(e.target.value));$('rpm-range').addEventListener('input',e=>setRpm(e.target.value));
  $('play').addEventListener('click',()=>{state.running=!state.running;updateTransport();});$('step').addEventListener('click',()=>{state.angle=nextAngle(state.angle,1,60/36,1,state.direction);});
  $('playback').addEventListener('change',e=>{state.playback=Number(e.target.value);$('playback-note').textContent=state.playback===1?'실제 설정 RPM으로 재생합니다. 화면 주사율 때문에 날개가 멈추거나 반대로 도는 것처럼 보일 수 있습니다.':`형상을 볼 수 있도록 회전 장면을 ${number(1/state.playback)}배 느리게 재생합니다. 아래 수치는 설정한 실제 RPM 기준입니다.`;});
  $('direction').addEventListener('change',e=>{state.direction=Number(e.target.value);acoustic.update();});
  for(const [id,key,min,max] of [['diameter','diameter',20,2000],['blades','blades',1,12]])$(id).addEventListener('change',e=>{const m=activeModel();m[key]=clamp(Number(e.target.value)||min,min,max);if(key==='blades')m[key]=Math.round(m[key]);e.target.value=m[key];renderLibrary();updateMetrics();if(key==='diameter')rebuildScenes(true);if(m.type==='upload')dbPut(m);});
  $('axis').addEventListener('change',e=>{const m=activeModel();m.axis=e.target.value;acoustic.update();rebuildScenes(true);if(m.type==='upload')dbPut(m);});$('wireframe').addEventListener('change',e=>{state.wireframe=e.target.checked;rebuildScenes();});
  for(const [id,key,min,max] of [['temperature','temperature',0,40],['pressure','pressure',80000,110000]])$(id).addEventListener('change',e=>{state[key]=clamp(Number(e.target.value)||min,min,max);e.target.value=state[key];updateMetrics();});
  $('single-view').addEventListener('click',()=>{state.compare=false;$('single-view').classList.add('active');$('compare-view').classList.remove('active');rebuildScenes(true);});$('compare-view').addEventListener('click',()=>{state.compare=true;if(state.models.filter(m=>m.selected).length<2)toast('도안 목록에서 비교할 두 도안을 선택해 주세요.');$('single-view').classList.remove('active');$('compare-view').classList.add('active');rebuildScenes(true);});
  const setView=view=>{state.view=view;$('view-top').classList.toggle('active',view==='top');$('view-perspective').classList.toggle('active',view==='perspective');rebuildScenes(true);};$('view-top').addEventListener('click',()=>setView('top'));$('view-perspective').addEventListener('click',()=>setView('perspective'));$('reset-camera').addEventListener('click',()=>rebuildScenes(true));
  $('reset-settings').addEventListener('click',()=>{setRpm(3000);state.playback=.02;state.direction=1;state.temperature=20;state.pressure=101325;state.wireframe=false;$('wireframe').checked=false;$('playback').value='.02';$('playback').value='0.02';$('direction').value='1';$('temperature').value=20;$('pressure').value=101325;$('playback').dispatchEvent(new Event('change'));const m=activeModel();if(m.type==='demo'){m.diameter=254;m.blades=2;m.axis='Y';}else{m.axis=modelDimensions(m.source).axis;dbPut(m);}syncFields();renderLibrary();rebuildScenes(true);updateMetrics();toast('실험 조건을 초기화했습니다.');});
  $('export-csv').addEventListener('click',()=>{const rows=[['도안','분류','직경_mm','주기당날개통과수','설정_RPM','끝속도_m_s','BPF_Hz','외부풍속_m_s','온도_C','기압_Pa','추력_N','축동력_W','두께소음_3개톤_dBSPL','상태','두께3성분_dBA','A가중최강성분_Hz','직접음_dBSPL','반사효과_dB',...acoustic.room.headers,'회전방향']];for(const m of state.models){const k=metrics(state.rpm,m.diameter,m.blades,state.temperature,state.pressure);rows.push([m.name,m.type==='demo'?'예시 형상':'사용자 도안',m.diameter,m.blades,state.rpm,k.tipSpeed.toFixed(4),k.bpf.toFixed(3),0,state.temperature,state.pressure,'','',acoustic.results.get(m.id)?.total>0?level(acoustic.results.get(m.id).total).toFixed(2):'',acoustic.results.has(m.id)?(state.rpm?'두께 소음만 예측':'음원 정지'):'예측 결과 없음',acoustic.results.get(m.id)?.dba?.toFixed(2)??'',acoustic.results.get(m.id)?.frequency??'',acoustic.results.get(m.id)?.direct>0?level(acoustic.results.get(m.id).direct).toFixed(2):'',acoustic.results.get(m.id)?.delta?.toFixed(2)??'',...acoustic.room.values(),state.direction===1?'CCW':'CW']);}const blob=new Blob(['\uFEFF'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='RotorLab_도안비교.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);toast('현재 조건의 비교표를 저장했습니다.');});
}

const acoustic=soundLab(state);
addDemoModels();bind();renderLibrary();syncFields();rebuildScenes(true);updateMetrics();updateTransport();requestAnimationFrame(animate);restoreFiles();
