// Transient descriptors, never a PCM buffer in the renderer history. One spectral
// snapshot is written per 1/60 s. Distance from the centre is the propagation delay.
const clamp=x=>Math.max(0,Math.min(1,x));
const ease=(a,b,dt,att=.026,rel=.142)=>b+(a-b)*Math.exp(-dt/(b>a?att:rel));
const bands=()=>new Float32Array(32);
export const empty=()=>({low:0,mid:0,air:0,level:0,onset:0,bands:bands()});
function analyse(analyser,rate){
 analyser.fftSize=2048;analyser.smoothingTimeConstant=.26;analyser.minDecibels=-110;
 const wave=new Float32Array(analyser.fftSize),hz=new Float32Array(analyser.frequencyBinCount);
 const result=empty();
 const win=rate/analyser.fftSize;
 const bins=Array.from({length:32},(_,i)=>{
  let lo=62*Math.pow(174,i/32),hi=62*Math.pow(174,(i+1)/32);
  return [Math.max(2,Math.round(lo/win)),Math.max(3,Math.round(hi/win)),.5*(lo+hi)]
 });
 let noise=-72,slow=0;
 return function read(dt){
  analyser.getFloatTimeDomainData(wave);analyser.getFloatFrequencyData(hz);
  let rms=0;for(let v of wave)rms+=v*v;
  let db=10*Math.log10(Math.max(1e-11,rms/wave.length));
  noise=ease(noise,Math.min(-48,Math.max(-77,db)),dt,3.8,.12);
  const gate=clamp((db-Math.max(-68,noise+4))/12);
  const loud=gate*clamp((db+69)/47);
  let L=0,M=0,H=0;
  for(let i=0;i<32;i++){
    const [j,k,c]=bins[i];let value=-120;
    for(let b=j;b<Math.max(j+1,k)&&b<hz.length;b++)value=Math.max(value,hz[b]);
    const tilt=c<280?0:c<2400?4:9;
    const norm=gate*clamp((value+74+tilt)/51);
    result.bands[i]=ease(result.bands[i],norm,dt,.023,.13);
    if(c<280)L=Math.max(L,norm);else if(c<2400)M=Math.max(M,norm);else H=Math.max(H,norm)
  }
  result.low=ease(result.low,L,dt,.041,.215);
  result.mid=ease(result.mid,M,dt,.022,.143);
  result.air=ease(result.air,H,dt,.011,.084);
  result.level=ease(result.level,loud,dt,.015,.154);
  slow=ease(slow,result.level,dt,.18,.25);
  result.onset=clamp((result.level-slow)*2.7);
  return result
 }
}
export function localSound(change){
 let ctx=null,stream=null,reader=null,token=0,waiting=false;
 function stop(){
  token++;waiting=false;
  if(stream)for(const track of stream.getTracks()){track.onended=null;track.stop()}
  if(ctx)ctx.close().catch(()=>{});ctx=stream=reader=null;change(false)
 }
 async function start(){
  if(waiting||stream)return;
  const id=++token;waiting=true;change(false);
  try{
   if(!navigator.mediaDevices?.getUserMedia)throw Error('unavailable');
   // The desktop process arms only this window for the next audio request.
   if(window.lxShell&&!(await window.lxShell.allowMic()))throw Error('mic disabled');if(id!==token)return;
   const input=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,autoGainControl:false,noiseSuppression:true},video:false});
   if(id!==token){for(const track of input.getTracks())track.stop();return}
   stream=input;
   const audio=ctx=new AudioContext({latencyHint:'interactive'});await audio.resume();if(id!==token)return;
   const analyser=ctx.createAnalyser();ctx.createMediaStreamSource(input).connect(analyser);
   reader=analyse(analyser,ctx.sampleRate);
   const ended=()=>{if(token===id){stop();change(false,'麦克风已断开。可按住空格继续体验。')}};
   stream.getAudioTracks()[0].onended=ended;
   if(!stream.active){ended();return}
   waiting=false;change(true)
  }catch(e){if(token===id){stop();change(false,'未能使用麦克风。可以按住空格体验，或检查 Windows 的输入权限。')}}
 }
 return {start,stop,read:dt=>reader?reader(dt):null,get pending(){return waiting},get active(){return !!reader}}
}
// R carries the local frequency, GBA carry body, voice and breath.
export function soundTrail(){
 const data=new Uint8Array(192*32*4),z=empty(),o={data,level:0,head:0,dirty:true,low:0,mid:0,air:0};
 let ticks=0,tail=0,preview=0,n=0,count=0;
 function tick(dt,sample,space=0){
  dt=Math.max(0,Math.min(.12,dt));n+=dt;
  const signal=sample||z;
  preview=ease(preview,space,dt,.045,.16);
  const amp=preview*(.83+.17*Math.cos(n*5.6));
  o.level=Math.max(signal.level,amp);
  o.low=Math.max(signal.low,amp*(.8+.18*Math.sin(7*n)));
  o.mid=Math.max(signal.mid,amp*(.65+.21*Math.cos(4.2*n)));
  o.air=Math.max(signal.air,amp*(.19+.14*Math.cos(9.1*n)));
  if(o.level>.001||o.low+o.mid+o.air>.001)tail=193;
  else if(!tail)return;
  ticks+=dt*60;
  while(ticks>.999999){
   ticks-=1;tail=Math.max(0,tail-1);o.head=++count%192;
   for(let j=0;j<32;j++){
    let i=(o.head+192*j)*4;
    const fake=amp*(.53+.43*Math.sin(n*4.7+j*.62));
    data[i]=Math.round(255*Math.max(signal.bands[j],fake));
    data[i+1]=Math.round(255*o.low);data[i+2]=Math.round(255*o.mid);data[i+3]=Math.round(255*o.air)
   }
   o.dirty=true
  }
 }
 function reset(){data.fill(0);ticks=n=preview=tail=count=0;Object.assign(o,{level:0,low:0,mid:0,air:0,head:0,dirty:true})}
 return Object.assign(o,{tick,reset})
}