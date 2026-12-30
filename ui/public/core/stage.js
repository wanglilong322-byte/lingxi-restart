import {makeWorld} from './world.js';
import {mind} from './cortex.js';
import {dolphin} from './dolphin.js';
import {crest} from './crest.js';
import * as T from './lib/three.module.js';
export function createStage(canvas,mini=false){
 const w=makeWorld(canvas,mini), u=w.U;const sizes=mini?[]:mind(w);if(!mini)sizes.push(dolphin(w));let dpr=1;
 const marks=new Map();
 function skin(id){
  w.skin(id);if(!mini)return;
  const target=crest;
  if(!marks.has(target)){
   const scene=new T.Group();w.scene.add(scene);
   const info=target({...w,scene});
   marks.set(target,{scene,info})
  }
  for(const [key,v] of marks)v.scene.visible=key===target;
  sizes[0]=marks.get(target).info;
 }
 function resize(p=1){dpr=p;w.size(canvas.clientWidth||innerWidth,canvas.clientHeight||innerHeight,p)}
 function render(o={}){
  const {t=1.7,life=0,yaw=0,x=0,y=0,flare=0,phase=0,resting=1}=o;
  const set={t,life:mini?1:life,hero:yaw,flare,phase,resting};
  for(let k in set)u[k].value=set[k];u.pointer.value.set(x,y);
  w.draw();
 }
 return {w,render,resize,skin,status:()=>({half:w.half,sizes,count:w.r.info.render.calls,w:canvas.width,h:canvas.height})}
}