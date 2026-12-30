import * as T from './lib/three.module.js';
export const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
export const mix=(a,b,k)=>a+(b-a)*k;
export const gate=(a,b,x)=>clamp((x-a)/(b-a));
export function ease(a,b,x){let t=gate(a,b,x);return t*t*(3-2*t)}
export function soft(a,b,x){let t=gate(a,b,x);return t*t*t*(10+t*(-15+6*t))}

// The camera follows a single specimen from the side to the inside.
// The four stamens and the optical projection use this same spatial model.
export const sites=[[0,.03,.12],[-2.425,1.265,.43],[2.35,1.36,.39],[-2.36,-1.29,.41],[2.45,-1.24,.46]];
const dir=[-.36,.62,-.57,.54,-.47],rise=[.54,.28,.43,-.26,-.31],roll=[.041,-.071,.072,.07,-.064];
export function geometry(o,d){
 const b=soft(.045,.962,o.bloom),a=soft(.22,.974,o.bloom);
 const sec=(o.t-24.69)/.64;
 const breathe=.57*Math.sin(sec*.98)+.43*Math.sin(sec*1.51+.42);
 const centre=new T.Vector3(.043*Math.sin(.472*sec)*(1.-b),.043*Math.sin(.711*sec+.5)*(1.-b),0);
 const stretch=clamp(d/1.59,.56,1.045);
 const target=sites.map(([x,y,z],i)=>{
   if(!i)return centre.clone().add(new T.Vector3(0,.03,.12+.37*b));
   const q=soft(.185+.018*i,.875+.025*i,o.bloom);
   const flutter=.029*Math.sin(sec*.69+1.572*i)+.022*breathe;
   const tilt=(1-q)*.84+.025*Math.cos(sec*.64+1.63*i);
   const X=x*stretch,Y=y;
   return centre.clone().add(new T.Vector3(
     (.065+.935*q)*(X*Math.cos(tilt)-Y*Math.sin(tilt))*(1+flutter*.59),
     (.062+.938*q)*(Y*Math.cos(tilt)+X*Math.sin(tilt))*(1+flutter*.81),
     mix(-.12,z+flutter*1.82,q)))
 });
 return {target,centre,stretch,b,a,breathe}
}
export function look(cam,o){
 const {aspect:d,focus:f,index:i,anchor,slide,t,offsetX,offsetY,zoom,begin,model}=o;
 const blended=axis=>o.weights?o.weights.reduce((q,v,j)=>q+v*axis[j],0):axis[i];
 const travel=soft(0,1,f),turn=soft(.07,.99,f),rush=ease(.075,.575,f)*(1-ease(.565,.934,f));
 const pull=soft(.006,.988,o.bloom);
 const push=Math.sin(Math.PI*pull),flyby=Math.sin(Math.PI*travel);
 const angle=mix(.044*Math.sin(t*.16)+offsetX*(1-.54*pull)+.09*pull+.246*push,blended(dir),turn)+.19*flyby*Math.sign(dir[i])+(o.orbitX||0)*turn;
 const pitch=mix(.034*Math.sin(.22*t)+offsetY*(1-.57*pull)+.092*pull+.264*push,blended(rise),turn)-.143*rush+.1*(1-begin)+(o.orbitY||0)*turn;
 const wideFit=Math.max(1,1.02/d),closeFit=Math.max(1,.97/d);
 const wide=(14.25+zoom*.73)*wideFit;
 const near=(10.15+clamp(zoom,-1.7,3.8)*.51)*Math.max(1,.93/d);
 const rad=mix(mix(wide,near,pull),(4.21+(o.macro||0))*closeFit,soft(.035,.948,f))+.86*(1-begin);
 const target=model.centre.clone().multiplyScalar(.3+.7*pull);
 target.z+=.235*pull;target.lerp(anchor,soft(.038,.902,f));
 target.y+=.246*flyby+.156*push;
 const a=rad*Math.cos(pitch);
 const eye=target.clone().add(new T.Vector3(a*Math.sin(angle),rad*Math.sin(pitch),a*Math.cos(angle)));
 cam.aspect=d;cam.fov=mix(36.2+2.3*push,37,travel)+rush*5.6;
 cam.position.copy(eye);cam.up.set(0,1,0);cam.lookAt(target);
 cam.rotateZ(roll[i]*rush-.035*(1-begin)-.084*push);
 cam.updateProjectionMatrix();cam.projectionMatrix.elements[8]=slide;
 cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();cam.updateMatrixWorld();
 return {rad,pitch,yaw:angle,rush:Math.max(rush,push*.38),eye,target,opening:soft(.55,.982,f),model,cam}
}