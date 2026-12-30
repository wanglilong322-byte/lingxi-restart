// Interaction feedback only. Local bubble collapse, no media stream, music or audio file.
// The short impulse is free of clicks at either end and has its own gain cap.
let audio=null,armed=false,last=-1000;
const create=()=>{
 if(!audio&&typeof globalThis.AudioContext==='function')audio=new AudioContext({latencyHint:'interactive'});
 return audio;
};
export function droplet(scene='approach',angle=0,force=false){
 if(!armed||!audio||audio.state!=='running'||document.hidden||!document.hasFocus())return;
 const now=audio.currentTime;
 if(!force&&now-last<.31)return;
 last=now;
 let open=scene==='detail';
 const life=open?.184:.134;
 const n=Math.ceil(life*audio.sampleRate);
 const buffer=audio.createBuffer(1,n,audio.sampleRate),data=buffer.getChannelData(0);
 // A rapidly shrinking air pocket rises in pitch as its pressure equalises.
 for(let i=0;i<n;i++){
   const t=i/audio.sampleRate,u=t/life;
   const phase=(open?441:615)*(t-.0118*(1.-Math.exp(-34.*t)))+105*t*t;
   const env=(1-Math.exp(-t*340))*Math.exp(-t*(open?28:39))*(1.-u)**2;
   data[i]=.044*env*(Math.sin(6.2831853*phase)+.13*Math.cos(6.2831853*1.926*phase)*Math.exp(-45*t))
 }
 const src=audio.createBufferSource(),balance=audio.createStereoPanner();
 balance.pan.value=Math.max(-.3,Math.min(.3,angle*.28));
 src.buffer=buffer;src.connect(balance);balance.connect(audio.destination);
 src.addEventListener('ended',()=>{src.disconnect();balance.disconnect()},{once:true});src.start()
}
export function ear(on,play=false){
 armed=on;
 if(!on){if(audio?.state==='running')audio.suspend().catch(()=>{});return}
 try{
  const ctx=create();
  if(ctx&&ctx.state!=='running')ctx.resume().then(()=>{if(play)droplet('approach',0,true)}).catch(()=>{});
  else if(play)droplet('approach',0,true)
 }catch{} // visual feedback works independently
}
