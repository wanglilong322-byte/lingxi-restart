import {updateCity} from './urban-ui.js';
import {traffic} from './transit.js';
import {ripples,ferries} from './river.js';
import * as T from './lib/three.module.js';
import {makeWorld} from './world.js';
import {masonry} from './masonry.js';
import {roads,pins,centres,metre,numFor} from './district.js';
import {cameraRig} from './director.js';
export function cityStage(canvas){
 let first=true;
 const stamp=name=>{if(first){performance.clearMarks("sh."+name);performance.mark("sh."+name)}};
 stamp('begin');const w=makeWorld(canvas,false,2),{cam,U}=w;
 stamp('world');const count=masonry(w);stamp('mesh');
 const r=roads(),lake=ripples(w),boats=ferries(w);
 const rig=cameraRig(w),lanes=traffic(w,r);stamp('routes');
 cam.near=.085;cam.far=175;cam.fov=40;
 function resize(p=1){w.size(canvas.clientWidth||innerWidth,canvas.clientHeight||innerHeight,p)}
 function render({t=1}={}){U.t.value=t;boats(t);stamp('frame');lake.render();stamp('river');w.draw();stamp('draw');first=false}
 function tick(o){
  const stat=rig.tick(o);
  // Optional passive local telemetry for the design study. Camera only; no user content or commands.
  if(canvas.hasAttribute('data-camera-readout')){
   const d=cam.getWorldDirection(new T.Vector3());
   canvas.dispatchEvent(new CustomEvent('lingxdive:pose',{detail:{
    stamp:performance.now(),mode:stat.mode,point:stat.point,flight:stat.flight,bank:stat.angle,clock:stat.clock,
    eye:cam.position.toArray().map(v=>v/metre),target:stat.target.map(v=>v/metre),
    pitch:Math.asin(Math.min(1,Math.max(-1,-d.y)))*180/Math.PI,fov:stat.fov,speed:stat.rush
   }}))
  }
  const cur=o.index>=0?o.index:Math.max(0,o.list.findIndex(v=>v.id===o.s.focusId));
  const q=o.list[cur];
  const sites=lanes.update(q?numFor(q,cur):1,q?.events?.length||0,!o.s.queue.length,stat);
  updateCity(o,stat,cam,sites);
  return stat
 }
 const release=w.dispose;w.dispose=()=>{rig.dispose();lake.dispose();release()};
 return {w,skin:w.skin,render,resize,map:{tick,move:rig.move,state:rig.state,hover(){},configure(){},selectLink(){}},status:()=>({half:w.half,...count,junctions:r.junctions})}
}
export {streetVeil} from './quay.js'
