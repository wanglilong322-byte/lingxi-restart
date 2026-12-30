import * as T from './lib/three.module.js';
import {corolla} from './corolla.js';
import baseVertex from './nucleus.vert.glsl';
import pressure from './wave.glsl';
import frag from './nucleus.frag.glsl';
import kinetic from './kinetic.glsl';
import {ease,soft,mix} from './lens.js';

// The source has a closed material domain. No grain in its body ever changes
// population. The external medium has independent, fixed rest coordinates.
const vert=baseVertex.replace('// @pressure',pressure).replace('// @family',kinetic);
function build(seed,n){
 const leader=n===0;
 const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const noise=()=>rand()+rand()+rand()-1.5;
 const p=[],attributes=[];
 const add=(x,y,z,category,a,b,c)=>{p.push(x,y,z);attributes.push(category,a,b,c)};
 const N=leader?65600:31300;
 const tau=2*Math.PI;
 const normal=()=>Math.sqrt(-2*Math.log(.000001+.999999*rand()))*Math.cos(tau*rand());
 // Independent volume samples, no shell or fixed silhouette. Soft antinodes
 // move across them. The optical centre is a neighbourhood, never a point.
 for(let i=0;i<N;i++){
   const r=rand(),w=r<.79?.434:.635;
   const x=w*normal(),y=w*normal(),z=normal()*.397;
   add(x,y,z,0,r,rand(),rand())
 }
 {
   // A loose, twisted layer crossing the volume. Gaussian edges open to
   // the surrounding grains rather than closing around a geometric object.
   for(let i=0;i<(leader?72400:53200);i++){
     let x=normal()*.482,y=normal()*.406,z=normal()*.085;
     let a=rand(),m=rand(),b=rand();
     // Thin laminae for the close lens, with scattered free grains between.
     if(i%4===0){
       if(n===1)a=(.5+Math.round(a*56))/57;
       else if(n===4)a=(.5+Math.round(a*25))/26;
       else b=(.5+Math.round(b*22))/23;
     }
     add(x,y,z,1,a,m,b)
   }
   // Acoustic medium on each side. These grains remain local to their rest position.
   for(let i=0;i<(leader?46500:18400);i++){
     const sign=rand()<.5?1:-1;
     const y=rand()*3.52-1.76;
     add(sign*(.042+2.47*rand()),y,.64*noise(),2,rand(),rand(),rand())
   }
 }
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(p,3));
 g.setAttribute('life',new T.Float32BufferAttribute(attributes,4));
 return g
}
export function nuclei(renderer,score){
 const half=renderer.extensions.has('EXT_color_buffer_float');
 const image=new T.WebGLRenderTarget(1,1,{depthBuffer:false,type:half?T.HalfFloatType:T.UnsignedByteType});
 image.texture.generateMipmaps=true;image.texture.minFilter=T.LinearMipmapLinearFilter;
 const environment=new T.Scene(),petals=corolla(environment,score);
 const fields=Array.from({length:5},(_,i)=>{
   const uniforms={};
   const config={lean:0,offset:new T.Vector2(),screen:new T.Vector2(),stamp:0,action:0,strength:0,beatTime:0,head:0,score,rank:i,identity:0,arrival:0,angle:0,tilt:0,density:1,scale:1};
   for(const [k,v] of Object.entries(config))uniforms[k]={value:v};
   const material=new T.ShaderMaterial({uniforms,vertexShader:vert,fragmentShader:frag,transparent:true,depthTest:false,depthWrite:false,
    blending:T.CustomBlending,blendEquation:T.AddEquation,blendSrc:T.OneFactor,blendDst:T.OneFactor});
   const point=new T.Points(build(249423+i*14483,i),material);point.frustumCulled=false;environment.add(point);
   return {u:material.uniforms,point,total:point.geometry.attributes.position.count}
 });
 let width=1,height=1;
 function resize(w,h,px,py){
   width=w;height=h;
   image.setSize(px,py)
 }
 const count=fields.reduce((n,i)=>n+i.total,petals.count);
 function render(o,frame,spots,ages){
   const {focus,index,t,near,bloom}=o;
   const travel=soft(.03,.965,focus),radii=[];
   const wide=(14.25/frame.rad)*Math.min(1,width/height);
   const bud=height*mix(.175*wide,.155,frame.model.b);
   const d=image.height/height;
   petals.update(o,frame,ages,width,height,d);
   for(let n=0;n<5;n++){
     const {u,point}=fields[n],heart=n===0,weight=o.weights?.[n]??+(n===index),chosen=weight>0||n===index;
     const p=spots[n];
     const emerge=heart?soft(.267,.87,bloom):soft(.482+.026*n,.884+.023*n,bloom);
     let a=emerge*mix(1,weight,soft(.035,.445,focus));
     const depth=Math.min(1.6,Math.max(.78,10.15/frame.rad));
     const home=height*(heart?.115:.065)*depth*(.4+.6*emerge)*Math.min(1,width/height);
     const r=mix(home,Math.min(height*.285,width*.326)*Math.pow(4.21/frame.rad,.6),chosen?travel:0);
     radii.push(heart?mix(bud,r,soft(.04,.77,bloom)):r);
     point.visible=!o.hush&&a>.0001&&p.x>-r*5&&p.x<width+5*r&&p.y>-r*5&&p.y<height+r*5;
     if(!point.visible)continue;
     const k=heart?1:n%2?0:2;
     u.lean.value=mix(o.flex[n]||0,1,chosen?soft(.05,.79,focus):0);
     u.offset.value.set(2*p.x/width-1,1-2*p.y/height);
     u.screen.value.set(2/width,2/height);
     u.stamp.value=t-24.69;u.beatTime.value=ages[n];
     u.head.value=o.history?.head||0;
     u.action.value=near[n]||0;
     u.strength.value=a*mix(heart?.97:1.05,heart?1.28:2.07,chosen?travel:0);u.scale.value=r;
     u.identity.value=k;u.angle.value=frame.yaw;u.tilt.value=frame.pitch;
     u.density.value=d;u.arrival.value=chosen?travel:0;
   }
   renderer.setRenderTarget(image);renderer.setClearColor(0,0);renderer.clear();if(!o.hush)renderer.render(environment,frame.cam);renderer.setClearColor(0,1);
   return {fan:[],radii,bud}
 }
 return {resize,render,count,texture:image.texture}
}