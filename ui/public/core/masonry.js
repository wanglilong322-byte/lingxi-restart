import * as T from './lib/three.module.js';
import {layer} from './lights.js';
import {monuments} from './landmarks.js';
import {data,metre,unpack,prng} from './district.js';
const {sin,cos,sqrt,hypot,ceil,abs,min,max,floor}=Math;
const ice=[.59,.767,1],pearl=[.928,.941,1],sand=[1,.716,.46],red=[1,.115,.025],coral=[1,.394,.132],navy=[.015,.023,.041];
// Yield between blocks in the small drawer. Build the same geometry immediately
// if the user enters first. No second scene, and no activity at the screen edge.
let parcel=null,scheduled=0,expiry=0;
function stop(){if(scheduled)cancelIdleCallback(scheduled);scheduled=0;clearTimeout(expiry)}
export function restStreet(drop=false){
 stop();
 if(drop)parcel=null;
 if(parcel)expiry=setTimeout(()=>{parcel=null},20000)
}
export function prepareStreet(){
 if(!window.requestIdleCallback||scheduled)return;
 clearTimeout(expiry);
 if(!parcel){
  const shell={scene:new T.Group(),U:{}};
  const it=assemble(shell);parcel={shell,it,step:null}
 }
 if(parcel.step?.done)return;
 function more(deadline){
   scheduled=0;
   if(!parcel)return;
   let start=performance.now();
   do{parcel.step=parcel.it.next()}
   while(!parcel.step.done&&deadline.timeRemaining()>3.5&&performance.now()-start<5.1);
   if(!parcel.step.done)scheduled=requestIdleCallback(more)
 }
 scheduled=requestIdleCallback(more)
}
export function masonry(w){
 if(parcel){
  stop();
  const part=parcel;parcel=null;
  while(!part.step?.done)part.step=part.it.next();
  for(const x of [...part.shell.scene.children]){x.material.uniforms=w.U;w.scene.add(x)}
  return part.step.value
 }
 const it=assemble(w);let next;
 do{next=it.next()}while(!next.done);
 return next.value
}
function* assemble(w){
 let batch=layer(w,metre);const random=prng(74286);
 let {line,dot,face}=batch;
 const glint=(p,c,k=1,size=7)=>{dot(...p,c,size,k);dot(...p,c,2,k*1.6)};
 function poly(p,y,col,k){
  const rings=p.map(([x,z])=>new T.Vector2(x,z));
  const tris=T.ShapeUtils.triangulateShape(rings,[]);
  const out=p.map(([x,z])=>[x,y,z]);
  for(let t of tris)face(out[t[0]],out[t[1]],out[t[2]],out[t[2]],col,k);
 }
 // The distant ground is evaluated with the horizon instead of a finite
 // 12.2 km square whose far corner used to rise through the skyline.
 const numbers={buildings:data.b.length,points:0,lines:0,faces:0};
 function upload(){
  let n=batch.finish();for(let a in n)numbers[a]+=n[a];
  batch=layer(w,metre);({line,dot,face}=batch)
 }
 // The street network and footprints are simplified in metres before upload.
 function extrude(a){
  const h=a[0],p=unpack(a,3),[x,z]=p[0],D=hypot(x+200,z+100);
  const near=D<1650,mid=D<2780,west=x< -1045&&x> -1570&&z> -1060&&z<700;
  const bright=near&&h>98;
  const warm=west||random()<.084;
  const color=warm?sand:random()<.45?pearl:ice;
  const exposure=(bright?1.:near?.819:mid?.756:.61)*(.72+.72*random());
  const tw=bright?3.72:near?4.08:mid?7.83:15.8;
  const rows=ceil(h/tw),branches=random()<.55,glazing=.12+random()*.37;
  if(mid)poly(p,h,navy,1.45);
  for(let i=0;i<p.length;i++){
   let [x,z]=p[i],[u,v]=p[(i+1)%p.length],dx=u-x,dz=v-z,len=hypot(dx,dz);
   const a=[x,0,z],b=[u,0,v],c=[u,h,v],d=[x,h,z],g=exposure*(.79-.36*dx/(len||1));
   face(a,b,c,d,navy,g*(warm?1.56:1.04));
   if(near||len>20){
    line(a,d,color,g*(bright?.148:near?.091:.063));
    line(c,d,west?sand:color,g*(west?.56:near?.205:.103))
   }
   if(bright&&i%2===1)line([x,0,z],[x,h,z],pearl,.097*exposure);
   if(bright&&random()<.17)glint(d,random()<.31?red:pearl,.56,5+random()*4);
   if(len<2.8||!mid&&len<13)continue;
   const cols=max(1,Math.round(len/(near?(bright?3.68:4.8):mid?7.98:14.5)));
   const keep=near?1:mid?.66:.54;
   for(let j=0;j<rows;j++){
    const f=(j+.53)/rows,y=h*f,k=g*(.67+.39*f),lit=random()<glazing;
    if(near&&((branches&&j%4===0)||j===rows-1))line([x,y,z],[u,y,v],lit?sand:color,k*(lit?.11:.046));
    if(west&&j===rows-1)line([x,y,z],[u,y,v],coral,k*.24);
    for(let l=0;l<cols;l++){
     if(random()>keep*(lit?.814:.482))continue;
     let r=(l+.27+random()*.26)/cols;
     const hot=random()<(lit?.46:.091);
     const tone=hot?(warm?sand:random()<.33?sand:pearl):color;
     dot(x+dx*r,y+(random()-.5)*(branches?.54:2.46),z+dz*r,tone,hot?1.84+random()*.631:1.25+random()*.61,k*(hot?.29+random()*.78:.055+.31*random()))
    }
   }
   if(near){
    for(let i=0;i<len;i+=3.18)dot(x+dx*i/len,h+.15,z+dz*i/len,west?sand:pearl,1.44+random()*.52,g*(west?.66:.41)*random());
    if(west&&len>7)for(let j=0;j<len;j+=8){
     const s=x+dx*j/len,t=z+dz*j/len;
     line([s,h*.07,t],[s,h*.85,t],sand,.25*g)
    }
   }
  }
 }
 monuments({dot,line,face,glint,random});yield;
 for(let j=0;j<data.b.length;j++){
  let a=data.b[j];if(!a[1])extrude(a);
  if(j===829||j===3655||j===8110)upload();if(j%64===0)yield;
 }
 upload();
 let street=0;
 for(let row of data.r){
  if(++street%180===0)yield;
  const points=unpack(row,2),main=row[0]<4,broad=row[0]<6;
  let color=main?sand:broad?pearl:ice,bri=main?.21:broad?.114:.064;
  const y=row[1]?6.4:1;
  for(let i=1;i<points.length;i++){
   let [x,z]=points[i-1],[u,v]=points[i],dx=u-x,dz=v-z,len=hypot(dx,dz);if(!len)continue;
   const near=hypot(x+350,z+101)<1680;
   const a=[x,y,z],b=[u,y,v];
   if(row[0]!==8||near)line(a,b,color,bri*(near?1.24:.88));
   if(broad&&len>3.2)for(let j of [-1,1]){
    const r=(main?7:4)*j/len;
    line([x-dz*r,y,z+dx*r],[u-dz*r,y,v+dx*r],j<0&&main?coral:ice,bri*.56);
    if(main&&near&&len>24&&random()<.63)glint([x-dz*r,y+3,z+dx*r],j>0?pearl:sand,.31,5.13)
   }
   for(let j=random()*4;j<len;j+=(main?4.4:broad?6.3:13)*(near?1:2.48)){
    const k=j/len,r=(random()-.5)*(main?13:6)/len;
    let px=x+dx*k-dz*r,pz=z+dz*k+dx*r;
    const warm=main&&(r<0||random()<.25);
    dot(px,y+1.34,pz,warm?random()<.6?sand:coral:color,main?1.8+random()*.52:1.57,(main?.33:broad?.195:.089)*(.32+random()));
   }
  }
 }

 for(const a of data.w){
  yield;
  let points=unpack(a),isRiver=points.length>210;
  poly(points,.14,[.002,.008,.017],1.);
  for(let i=0;i<points.length-1;i++){
   let [x,z]=points[i],[u,v]=points[i+1],dx=u-x,dz=v-z,len=hypot(dx,dz);
   if(len>1800||!len)continue;
   let near=hypot(x+525,z+332)<1670,hot=x< -993;
   const c=hot?sand:pearl;
   line([x,.36,z],[u,.36,v],c,near?.344:.156);
   if(!isRiver)continue;
   for(let j=0;j<len;j+=near?3.43:9){
    let px=x+dx*j/len,pz=z+dz*j/len;
    dot(px,2.4,pz,c,1.97,.37+.21*random());
    if(random()<.27)glint([px,3,pz],hot?coral:c,.314,4.9+random()*4.6);
    if(!near)continue;
    for(let t=0;t<20;t++){
     let d=155*random()**2,g=(1-d/155)**2;
     let X=px-dz/len*d,Z=pz+dx/len*d;
     line([X,.26,Z],[X+dx*random()*4/len,.26,Z+dz*random()*4/len],t%3?c:hot?coral:ice,g*random()*.177);
    }
   }
  }
 }
 upload();
 return numbers
}
