// Bilinear A-weighting cascade, normalized to unity at 1 kHz.
export function weighting(fs){
  const poles=[20.599,20.599,107.653,737.862,12194.2,12194.2].map(f=>(fs-Math.PI*f)/(fs+Math.PI*f));
  const sections=[];
  let gain=1;
  const angle=2*Math.PI*1000/fs;
  for(let i=0;i<6;i+=2){
    const p=poles[i],q=poles[i+1],z=i===4?-1:1;
    const magnitude=v=>Math.hypot(1-v*Math.cos(angle),v*Math.sin(angle));
    gain*=magnitude(p)*magnitude(q)/magnitude(z)**2;
    sections.push({b:-2*z,a:-(p+q),c:p*q,u:0,v:0});
  }
  return x=>{
    x*=gain;
    for(const s of sections){
      const y=x+s.u;
      s.u=s.b*x-s.a*y+s.v;s.v=x-s.c*y;x=y;
    }
    return x;
  };
}
function fft(re,im){
  const n=re.length;
  for(let i=1,j=0;i<n;i++){
    let bit=n>>1;
    while(j&bit){j^=bit;bit>>=1;} j^=bit;
    if(i<j)[re[i],re[j]]=[re[j],re[i]];
  }
  for(let len=2;len<=n;len*=2){
    const a=-2*Math.PI/len,cr=Math.cos(a),ci=Math.sin(a);
    for(let k=0;k<n;k+=len){
      let r=1,v=0;
      for(let j=0;j<len/2;j++){
        const i=k+j,h=i+len/2,tr=r*re[h]-v*im[h],ti=v*re[h]+r*im[h];
        re[h]=re[i]-tr;im[h]=im[i]-ti;re[i]+=tr;im[i]+=ti;
        const next=r*cr-v*ci;v=r*ci+v*cr;r=next;
      }
    }
  }
}
export function analyze(x,fs,start,duration){
  const lo=Math.round(start*fs),hi=lo+Math.round(duration*fs),n=4096;
  if(!(lo>=0&&hi<=x.length&&hi-lo>=n))throw Error('구간이 파일 길이를 초과하거나 FFT 창보다 짧습니다.');
  const filter=weighting(fs),step=-Math.expm1(-1/(fs*.125));
  let energy=0,fast=0,peak=0,clipped=false;
  for(let i=Math.max(0,lo-fs*3);i<hi;i++){
    const y=filter(x[i]),p=y*y;fast+=step*(p-fast);
    if(i>=lo){energy+=p;peak=Math.max(peak,fast);clipped||=Math.abs(x[i])>=.9999;}
  }
  const window=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/n));
  const norm=window.reduce((s,w)=>s+w*w,0)*fs;
  const psd=new Float64Array(n/2+1),re=new Float64Array(n),im=new Float64Array(n);
  let frames=0;
  for(let k=lo;k+n<=hi;k+=n/2){
    for(let j=0;j<n;j++)re[j]=x[k+j]*window[j];im.fill(0);fft(re,im);
    for(let j=0;j<psd.length;j++)psd[j]+=(re[j]**2+im[j]**2)*(j===0||j===n/2?1:2)/norm;
    frames++;
  }
  return {eq:10*Math.log10(energy/(hi-lo)),max:10*Math.log10(peak),clipped,df:fs/n,psd:psd.map(p=>10*Math.log10(p/frames))};
}
export function toneWave(tones,seconds=20,fs=48000){
  const n=seconds*fs,b=new ArrayBuffer(44+n*2),v=new DataView(b);
  const tag=(i,s)=>[...s].forEach((c,j)=>v.setUint8(i+j,c.charCodeAt(0)));
  tag(0,'RIFF');v.setUint32(4,b.byteLength-8,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,fs,true);v.setUint32(28,fs*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,2*n,true);
  const peakBound=tones.reduce((sum,t)=>sum+Math.SQRT2*t.rms,0);
  const paPerFS=Math.max(.1,peakBound*1.05);
  for(let i=0;i<n;i++){
    let p=0;for(const t of tones)p+=Math.SQRT2*t.rms*Math.sin(2*Math.PI*t.hz*i/fs);
    v.setInt16(44+2*i,Math.round(32767*p/paPerFS),true);
  }
  return {buffer:b,offset:20*Math.log10(paPerFS/20e-6)};
}

