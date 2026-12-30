import * as T from './lib/three.module.js';
import vert from './corolla.vert.glsl';
import frag from './nucleus.frag.glsl';
import {soft,mix} from './lens.js';
// Sample material space once. The open and resting poses are never two
// separate renderings of the plant, even while returning mid-flight.
export function corolla(root,score){
 let seed=409639;
 const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const count=360000;
 const P=new Float32Array(count*3),F=new Float32Array(count*4);
 for(let n=0;n<count;n++){
  const t=rand(),x=rand(),v=2*rand()-1;
  const w=t<.564?0:t<.847?1:2;
  const spine=rand()<.351;
  // Irregular fine fibrils converge into the cup and taper into free space.
  const path=spine?(rand()<.214?Math.sign(v)*(.972+.019*rand()):
    Math.sin(Math.round(v*8)*.1919))+(rand()+rand()-1)*.008:v;
  P.set([x,path,rand()+rand()+rand()-1.5],n*3);
  F.set([w+(spine?4:0),n%4,rand(),rand()],n*4);
 }
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.BufferAttribute(P,3));
 geometry.setAttribute('fibre',new T.BufferAttribute(F,4));
 const values={score,stamp:0,bloom:0,beatTime:0,flex:0,aperture:1,lightScale:1,density:1,aspectFit:1,head:0,origin:new T.Vector3()};
 const uniforms=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,{value:v}]));
 const mat=new T.ShaderMaterial({uniforms,vertexShader:vert,fragmentShader:frag,transparent:true,depthTest:false,depthWrite:false,
   blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:T.OneFactor,blendDst:T.OneFactor});
 const piece=new T.Points(geometry,mat);piece.frustumCulled=false;root.add(piece);
 function update(o,frame,ages,w,h,d){
  const u=uniforms;
  const a=1-soft(.105,.792,o.focus);
  piece.visible=!o.hush&&a>.001;
  if(!piece.visible)return;
  u.stamp.value=o.t-24.69;u.head.value=o.history.head;
  u.bloom.value=o.bloom;u.beatTime.value=ages[0];u.flex.value=o.flex[0]||0;
  u.aperture.value=a;u.density.value=d;u.aspectFit.value=frame.model.stretch;
  u.origin.value.copy(frame.model.centre);
  // Projected area changes with both distance and the unfolding of the veil.
  u.lightScale.value=.76*Math.pow((h/1040)*14.25/frame.rad,1.68);
 }
 return {count,update}
}