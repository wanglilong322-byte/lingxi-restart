import * as T from './lib/three.module.js';
import {crest} from './crest.js';
// Keep the original right-facing silhouette's projection and light palette.
// The accent is a highlight in the lettering, not a tint over a picture.
export function liveMark(){
 const canvas=document.createElement('canvas');canvas.id='sign';canvas.setAttribute('aria-hidden','true');
 const r=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance',preserveDrawingBuffer:true});r.setClearColor(0,0);
 const scene=new T.Scene(),cam=new T.PerspectiveCamera(37,1,.1,70);cam.position.z=9.63;
 const U={aspect:{value:new T.Vector2(1,1)},t:{value:1.9},pointer:{value:new T.Vector2()},daylight:{value:0},resp:{value:0}};
 for(const [key,hex] of Object.entries({deepC:'0949ae',beamC:'24deef',litC:'d7ffff'})){
  U[key]={value:new T.Vector3(...hex.match(/../g).map(x=>parseInt(x,16)/255))}
 }
 const w={scene,U};crest(w);
 function resize(width,height){r.setSize(width,height,false);cam.aspect=width/height;w.U.aspect.value.set(width/height,1);cam.updateProjectionMatrix()}
 function draw(t=2,x=0,y=0,resp=0){U.resp.value=resp;w.U.t.value=t;w.U.pointer.value.set(x,y);r.render(scene,cam)}
 function mount(holder){holder.append(canvas);resize(Math.max(88,Math.round(holder.clientWidth*3.5)),Math.max(88,Math.round(holder.clientHeight*3.5)));draw()}
 function still(n=512,t=2+1/15,w=n){resize(w,n);draw(t);return canvas.toDataURL('image/png')}
 return {mount,draw,canvas,still}
}