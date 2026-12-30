import * as T from './lib/three.module.js';
// Every mote has a continuous coordinate on one resonating surface, thermal
// scatter in local coordinates and its own steady phase. No frame-wise respawns.
export function cloud(n=272000){
 let seed=1362819;
 function random(){seed=Math.imul(seed^seed>>>16,0x7feb352d);seed=Math.imul(seed^seed>>>15,0x846ca68b);return ((seed^=seed>>>16)>>>0)/4294967296}
 const tau=Math.PI*2;
 const gauss=()=>Math.sqrt(-2*Math.log(Math.max(.00002,random())))*Math.sin(tau*random());
 const g=new T.BufferGeometry();
 const loc=new Float32Array(n*3),field=new Float32Array(n*4),kind=new Float32Array(n*3);
 for(let i=0;i<n;i++){
  const band=random(),phi=random()*tau,s=random()*2-1;
  loc[3*i]=s;loc[i*3+1]=phi;loc[i*3+2]=random();
  const blur=band<.034?.94:band<.14?.54:band<.32?.191:band<.78?.041:.009;
  field[i*4]=gauss();field[i*4+1]=gauss();field[i*4+2]=gauss();field[i*4+3]=blur;
  kind[i*3]=random();kind[i*3+1]=random();kind[i*3+2]=random();
 }
 g.setAttribute('position',new T.BufferAttribute(loc,3));g.setAttribute('drift',new T.BufferAttribute(field,4));g.setAttribute('classify',new T.BufferAttribute(kind,3));
 return g
}