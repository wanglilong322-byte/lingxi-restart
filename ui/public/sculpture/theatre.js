import * as T from './lib/three.module.js';
import {pulseAges} from './phrases.js';
import {cloud} from './dust.js';
import {resonanceRoom} from './room.js';
import {nuclei} from './nuclei.js';
import {optics} from './optics.js';
import {sites,clamp,mix,look,soft,geometry} from './lens.js';
import baseVertex from './voice.vert.glsl';
import pressure from './wave.glsl';
import frag from './voice.frag.glsl';
const vert=baseVertex.replace('// @pressure',pressure);
const V=T.Vector3,params=vals=>Object.fromEntries(Object.entries(vals).map(([k,v])=>[k,{value:v}]));
export function theatre(canvas){
 const renderer=new T.WebGLRenderer({canvas,powerPreference:'high-performance',alpha:false,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false});
 renderer.setClearColor(0,1);renderer.autoClear=false;
 const cam=new T.PerspectiveCamera(36,1,.09,165),scene=new T.Scene();
 const A=sites.slice(0,3).map(([x,y,z])=>new T.Vector4(x,y,z,0)),R=Array.from({length:4},()=>new T.Vector4(0,0,-20,0));
 const tex=new T.DataTexture(new Uint8Array(192*32*4),192,32,T.RGBAFormat,T.UnsignedByteType);
 tex.minFilter=tex.magFilter=T.LinearFilter;tex.wrapS=T.RepeatWrapping;tex.needsUpdate=true;
 const U=params({moment:1,clockSec:0,viewH:1,focus:0,aim:new V(),cues:A,rings:R,hand:new T.Vector4(30,30,0,0),mode:0,volume:0,reach:1,aspect:1,exposure:1,score:tex,head:0,live:0,finish:0,ages:new V(),density:1,diameters:new V(),quiver:1,winner:1});
 const room=resonanceRoom(scene,U);
 const array=cloud();
 const mat=new T.ShaderMaterial({uniforms:U,vertexShader:vert,fragmentShader:frag,transparent:true,depthWrite:false,depthTest:false,blending:T.AdditiveBlending});
 const piece=new T.Points(array,mat);piece.frustumCulled=false;scene.add(piece);
 const sources=nuclei(renderer,tex);
 const lens=optics(renderer,tex,sources.texture);let w=1,h=1,frame,ring=0;
 function resize(width,height,density){
  w=width;h=height;
  renderer.setSize(Math.floor(w*density),Math.floor(h*density),false);
  U.aspect.value=w/h;U.viewH.value=canvas.height;lens.resize(canvas.width,canvas.height);sources.resize(w,h,canvas.width,canvas.height)
 }
 function project(p){
  const a=new V(p.x,p.y,p.z).project(cam);
  return {x:(.5+.5*a.x)*w,y:(.5-.5*a.y)*h,depth:a.z}
 }
 function pulse(point,t,power=1){R[ring++%R.length].set(point.x,point.z,t,power)}
 function reset(){for(const x of R)x.set(0,0,-30,0)}
 const ray=new T.Raycaster(),mouse=new T.Vector2();
 function hit(mx,my){
  mouse.set(2*mx/w-1,1-2*my/h);ray.setFromCamera(mouse,cam);
  const {origin,direction:d}=ray.ray;
  const k=(.55-origin.z)/Math.min(-.15,d.z);
  return {x:origin.x+d.x*k,z:origin.y+d.y*k}
 }
 function draw(o){
  const {t,clock,focus,index,begin,gesture,near,volume,history}=o;
  U.moment.value=t;U.clockSec.value=clock;U.focus.value=focus;
  U.volume.value=volume||0;U.finish.value=o.finish||0;
  U.exposure.value=o.exposure??1;
  const ages=pulseAges(clock,o.reduced);U.density.value=canvas.height/h;
  U.quiver.value=(o.hush||o.reduced)?0:1;U.winner.value=1;
  U.live.value=history?.level||0;
  if(history&&history.dirty){tex.image.data=history.data;tex.needsUpdate=true;U.head.value=history.head;history.dirty=false}
  U.hand.value.set(gesture.x,gesture.z,gesture.a,0);
  const model=geometry(o,w/h),a=model.target[index];
  const anchor=U.aim.value.copy(a);
  if(o.weights){
    anchor.set(0,0,0);
    for(let j=0;j<o.weights.length;j++)anchor.addScaledVector(model.target[j],o.weights[j])
  }
  frame=look(cam,{...o,anchor,model,aspect:w/h});
  U.reach.value=frame.rad;room.frame(o,frame);
  const spots=model.target.map(a=>({...project(a),wy:a.y}));
  if(o.weights){
   const p=project(anchor);
   for(const [j,s] of spots.entries())if(o.weights[j]>.0||j===index){s.x=p.x;s.y=p.y}
  }
  const {fan,radii,bud}=sources.render(o,frame,spots,ages);
  const follow=soft(.02,.71,focus);
  const source=model.target[0].clone().lerp(anchor,follow);
  // Exactly one pressure origin in the big volume, even at rest. In the
  // microscope it follows the selected stamen without ghost side-pulses.
  A[0].set(0,0,0,0);A[2].set(0,0,0,0);A[1].set(source.x,source.y,source.z,near[focus>.4?index:0]||0);
  U.diameters.value.set(2,2*mix(bud,radii[index],follow),2);
  U.ages.value.set(4,mix(ages[0],ages[index],follow),4);
  lens.begin();renderer.render(scene,cam);lens.finish(frame.rush,o.slide,o.level??1,t,U.head.value,focus,frame.yaw,frame.pitch,frame.model.b);
  return {spots,fan,radii,bud,cam:frame,anchor,opening:frame.opening,base:array.attributes.position.count,count:array.attributes.position.count+room.count+sources.count,hdr:lens.hdr}
 }
 return {resize,draw,pulse,project,hit,reset,renderer,cam,base:array.attributes.position.count,count:array.attributes.position.count+room.count}
}