import * as T from './lib/three.module.js';
import CameraControls from './lib/camera-controls/camera-controls.module.js';
import {metre,numFor} from './district.js';
CameraControls.install({THREE:T});
const V=T.Vector3,clamp=(a,l=0,h=1)=>Math.min(h,Math.max(l,a)),ease=t=>(t=clamp(t),t*t*(3-2*t)),mix=(a,b,t)=>a+(b-a)*t;
// Poses are in metres: eye xyz, aim xyz, vertical fov and optical bank (degrees).
// 0.6.0 low-angle oblique Huangpu River panorama. The same pose opens the workspace and ends every return.
export const HOME=[-2280,1190,-1390,-261,104,-154,40,0];
const TOUR_PEARL=[-980,255,-743,-308,231,-543,44,0];
export const LANDS=[
 [-735,235,-150,-308,255,-543,48,0],
 [-75,295,765,264,335,160,49,0],
 [-1060,79,-253,-1243,51,-179,37,0]
];
export const DIVE_TIME=1.82,REJOIN_TIME=1.49,TOUR_IN=.74,TOUR_LAND=TOUR_IN+DIVE_TIME;
export const TOUR=[
 [0,...HOME],
 [TOUR_IN,...HOME],
 [TOUR_LAND,...TOUR_PEARL],
 [TOUR_LAND+.064,...TOUR_PEARL],
 [4.75,-1046,221,-496,-290,210,-520,43,-.7],
 [6.25,-1074,212,-292,-210,184,-415,48,-1.3],
 [7.51,-1084,301,-343,-152,203,-379,50,2.44],
 [9.7,-867,219,-482,-325,207,-579,50,0.91],
 [11.6,-694,254,-696,-302,263,-563,43,0],
 [12,-694,254,-696,-302,263,-563,43,0],
 [13.5,-694,254,-696,-340,268,-342,43,0],
 [14.35,-655,248,-648,22,284,-12,46,-0.8],
 [16.07,-200,283,-294,257,294,154,51,-2],
 [18.34,4,362,338,281,381,148,52,2.72],
 [20.68,526,425,591,309,310,67,48,1.25],
 [22.92,1136,774,801,-44,209,12,45,0.3],
 [25,236,1155,1452,-120,112,-224,47,-2.71],
 [27.83,-1458,1365,753,-198,160,-157,45,-1.52],
 [30.5,-2228,1219,-907,-255,118,-150,40.5,0.23],
 [32,...HOME]
];
export const TOUR_LENGTH=TOUR.at(-1)[0];
const blend=(a,b,k)=>a.map((v,i)=>mix(v,b[i],k));
// A timestamped cubic, with equal values freezing an axis for a nodal pan.
// Limit tangents to avoid overshoot in a narrow street or at a pitch reversal.
export function shot(table,time){
 let i=0;while(i+2<table.length&&table[i+1][0]<time)i++;
 let a=table[i-1],b=table[i],c=table[i+1],d=table[i+2];
 const h=c[0]-b[0],t=clamp((time-b[0])/h),s=1-t;
 function slope(l,m,n,k){
   if(!l||!n)return 0;
   let p=(m[k]-l[k])/(m[0]-l[0]),q=(n[k]-m[k])/(n[0]-m[0]);
   return p*q<=0?0:2*p*q/(p+q)
 }
 const pos=[];
 for(let k=1;k<9;k++)pos.push(b[k]+(c[k]-b[k])*t*t*(1+2*s)+h*t*s*(s*slope(a,b,c,k)-t*slope(b,c,d,k)));
 return pos
}
// Horizontal aim, rotation, drop and refocus use different clocks. A polar path keeps
// the view upright even on the approach across the river to the opposite shore.
const gate=(a,b,t)=>clamp((t-a)/(b-a)),soft=t=>(t=clamp(t),t*t*t*(10+t*(-15+6*t)));
const turn=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
const bearing=p=>Math.atan2(p[2]-p[5],p[0]-p[3]);
const arm=p=>Math.hypot(p[2]-p[5],p[0]-p[3]);
function polar(a,b,k){
 const p=blend(a,b,k),theta=bearing(a)+turn(bearing(a),bearing(b))*k,r=mix(arm(a),arm(b),k);
 p[0]=p[3]+Math.cos(theta)*r;p[2]=p[5]+Math.sin(theta)*r;
 return p
}
// Integral of a skewed velocity envelope. Max vertical speed at 4/7, then a
// longer angular flare in the last quarter. Velocity and acceleration finish at zero.
const fall=t=>t**5*(56+t*(-140+t*(120-35*t)));
export function speedPulse(t){return ease(gate(.33,.674,t))*(1-ease(gate(.674,.91,t)))}
export function divePose(t,id,a=HOME,b=LANDS[id]){
 if(t<=0)return a.slice();if(t>=1)return b.slice();
 const h=fall(t),align=soft(t/.625),brake=soft(gate(.59,.985,t));
 const drift=turn(bearing(a),bearing(b)),swivel=soft(gate(.008,.82,t));
 const theta=bearing(a)+drift*swivel,sign=Math.sign(drift)||1;
 // Aim at the selected roof first. Tip the sightline up through the last
 // hundred metres so the camera meets the facade instead of piercing it.
 const X=mix(a[3],b[3],align),Z=mix(a[5],b[5],align);
 const y=mix(a[1],b[1],h),lead=[60,148,27][id],Y=mix(a[4],b[4]+lead*(1-brake),soft(t/.662));
 const bankIn=soft(gate(.04,.44,t))*(1-soft(gate(.44,.77,t)));
 const flare=soft(gate(.57,.787,t))*(1-soft(gate(.787,1,t)));
 const r=mix(arm(a),arm(b),h)+[52,57,116][id]*speedPulse(t);
 const breathing=soft(gate(.26,.565,t))*(1-soft(gate(.565,.944,t)));
 const fov=mix(a[6],b[6],brake)+7.45*breathing;
 const roll=a[7]*(1-align)+sign*(3.87*bankIn-1.38*flare);
 return [X+Math.cos(theta)*r,y,Z+Math.sin(theta)*r,X,Y,Z,fov,roll]
}
export function tourPose(t){
 if(t<=TOUR_LAND)return divePose((t-TOUR_IN)/DIVE_TIME,0,HOME,TOUR_PEARL);
 return shot(TOUR,t)
}
export function linkPose(a,b,t){
 // Lift over roofs only on a lateral hop, never when cancelling a dive.
 const p=polar(a,b,soft(t)),lift=Math.max(0,745-Math.max(a[1],b[1]));
 const hump=16*t*t*(1-t)*(1-t);
 p[1]+=hump*lift;p[6]+=6.34*hump;p[7]+=clamp((b[2]-a[2])*.004,-2.6,2.6)*hump;
 return p
}
function fit(a,aspect){
 const q=[...a],portrait=clamp((1.4-aspect)/.85),m=1+portrait*.51;
 for(let k=0;k<3;k++)q[k]=a[k+3]+(a[k]-a[k+3])*m;
 q[6]+=portrait*6;return q
}
export function cameraRig(w){
 const {cam,U}=w;
 const ctrl=new CameraControls(cam);
 let bound=null,driving=false,manualOrbit=false,home=[...HOME],cur=[...HOME],source=[...HOME],destination=[...HOME],old=-1,anchor=-1;
 let mode='rest',f=1,duration=0,side=0,touring=false,clock=0,halt=false,offset=0,reset=false,requestStart=false;
 // The view the visitor actually left may have been panned and zoomed.
 let fromAbove=home.slice(),customAbove=false,restoring=false;
 let portal=0,passage=0;
 const neutral=()=>{reset=true};
 const preventContext=(e)=>e.preventDefault();
 let allowManual=false;
 const onLensPointerDown=(e)=>{allowManual=e.button===0};
 const onLensWheel=()=>{allowManual=true};
 ctrl.mouseButtons.left=CameraControls.ACTION.ROTATE;
 ctrl.mouseButtons.right=CameraControls.ACTION.NONE;
 ctrl.mouseButtons.middle=CameraControls.ACTION.NONE;
 ctrl.mouseButtons.wheel=CameraControls.ACTION.DOLLY;
 ctrl.azimuthRotateSpeed=.42;ctrl.polarRotateSpeed=.36;ctrl.dollySpeed=.41;
 ctrl.smoothTime=.275;ctrl.draggingSmoothTime=.111;
 ctrl.addEventListener('controlstart',()=>{driving=true;if(allowManual)manualOrbit=true});
 ctrl.addEventListener('controlend',()=>{driving=false;allowManual=false});
 ctrl.addEventListener('control',()=>{if(allowManual)manualOrbit=true});
 const state=()=>({time:clock,halt,manualOrbit,touring});
 function move(cmd,arg){
  if(cmd==='arrive'){
   portal=1;passage=0;restoring=customAbove=manualOrbit=false;
   anchor=old=-1;mode='rest';f=1;cur=home.slice();source=cur.slice();
   side=0;halt=touring=requestStart=reset=false;
  }
  if(cmd==='dock'){portal=-1;passage=0}
  if(cmd==='reset')neutral();
  if(cmd==='tour'){clock=0;halt=false;requestStart=true}
  if(cmd==='pause')halt=!halt;
  if(cmd==='seek')clock=clamp(+arg,0,TOUR_LENGTH);
 }
 function tick({list,index,s,time,dt,manual,ratio,previewTurn,preview,still}){
  const id=index>=0?numFor(list[index],index):-1,isPreview=!!preview;
  const reel=s.life||Number.isFinite(preview?.tour);
  const fast=isPreview||still;
  const lens=document.querySelector('.cityLens');
  if(lens!==bound){
   if(bound){bound.removeEventListener('contextmenu',preventContext);bound.removeEventListener('pointerdown',onLensPointerDown,true);bound.removeEventListener('wheel',onLensWheel,true);ctrl.disconnect()}bound=lens;
   if(bound){bound.addEventListener('contextmenu',preventContext);bound.addEventListener('pointerdown',onLensPointerDown,true);bound.addEventListener('wheel',onLensWheel,true);ctrl.connect(bound)}
  }
  const coast=reel!==touring;
  if((coast&&reel)||requestStart){
   if(!requestStart){clock=0;halt=false}requestStart=false;touring=true;
   source=[...cur];anchor=-1;manualOrbit=false;f=1;mode='tour';reset=false;
  }
  if(!reel&&(id!==anchor||coast||reset)){
   const prevMode=mode,prevProgress=f,wasFree=manualOrbit;
   source=cur.slice();old=anchor;anchor=id;
   if(old<0&&id>=0){
    fromAbove=coast?home.slice():source.slice();
    customAbove=wasFree&&!coast;
   }
   const tripBack=old>=0&&id<0&&!reset&&!coast;
   restoring=tripBack&&customAbove;
   destination=id<0?(tripBack?fromAbove:home).slice():LANDS[id].slice();
   const same=source.every((v,k)=>Math.abs(v-destination[k])<1e-5);
   if(same){mode='rest';duration=0}
   else if(tripBack&&prevMode==='dive'){
    // Retrace only the distance already flown if Esc arrived mid-dive.
    mode='up';offset=prevProgress;duration=Math.max(.24,REJOIN_TIME*offset)
   }else if(id<0||reset){mode='reset';duration=wasFree||reset?0.95:REJOIN_TIME}
   else if(old<0&&!coast&&source[1]>LANDS[id][1]+325){mode='dive';duration=DIVE_TIME}
   else{mode='hop';duration=1.84}
   f=duration===0?1:0;manualOrbit=false;reset=false;touring=false;
  }
  let finished=false,rush=0,lock=-1;
  if(reel){
   if(isPreview)clock=preview.tour??0;
   else if(!halt&&!s.page&&!s.menu&&!s.composing)clock=Math.min(TOUR_LENGTH,clock+dt);
   cur=clock<TOUR_IN&&!isPreview?polar(source,home,soft(clock/TOUR_IN)):tourPose(clock);
   if(!halt)rush=speedPulse((clock-TOUR_IN)/DIVE_TIME);
   if(!isPreview&&clock>=TOUR_LENGTH&&!halt){finished=true;halt=true;cur=home.slice()}
   f=1;side=0
  }else if(preview){
   f=id>=0&&manual?clamp(ratio):1;
   cur=preview.pose?[...preview.pose,47,0].slice(0,8):id>=0?divePose(f,id):home.slice();
   if(id>=0&&!preview.pose){rush=speedPulse(f);lock=id}
   side=previewTurn??+(id>=0&&s.branch>=0)
  }else{
   if(f<1){
    f=fast?1:Math.min(1,f+dt/duration);
    if(mode==='dive'){cur=divePose(f,id,source);rush=speedPulse(f);lock=id}
    else if(mode==='up'){
     const q=offset*(1-f);cur=divePose(q,old,destination);rush=.67*speedPulse(q)
    }
    else if(mode==='hop')cur=linkPose(source,destination,f);
    else cur=polar(source,destination,soft(f));
    if(f===1)cur=destination.slice();
   }
   const sideTarget=+(s.branch>=0&&id>=0&&f>=.91);
   // One continuous position for both sheet and camera. Reversal starts at
   // the current frame. The shorter return ends exactly at the landmark.
   const sideSeconds=sideTarget?.328:.242;
   side=fast?sideTarget:side+clamp(sideTarget-side,-dt/sideSeconds,dt/sideSeconds);
  }
  if(f===1&&restoring){manualOrbit=true;restoring=false}
  if(portal)passage=fast?1:clamp(passage+dt/(portal===1?.53:.31));
  const gateMix=portal===1?1-soft(passage):portal===-1?soft(passage):0;
  const docked=portal===-1&&passage>=1;
  if(passage>=1)portal=0;
  const free=!isPreview&&!reel&&f===1&&s.branch<0&&!s.page&&!s.menu&&!s.composing&&!still&&!portal;
  ctrl.enabled=free;
  const aspect=cam.aspect,form=fit(cur,aspect),r=Math.max(0,Math.min(1,(aspect-.74)/.46));
  if(gateMix>0){
   // Real lens withdrawal in world space with a slight bank into the drawer.
   for(let k=0;k<3;k++)form[k]+=(form[k]-form[k+3])*.108*gateMix;
   form[6]+=gateMix*2.4;form[7]-=gateMix*1.14
  }
  const slide=ease(side);
  if(slide>0&&r>0){
    let dx=form[3]-form[0],dz=form[5]-form[2],len=Math.max(1,Math.hypot(dx,dz));
    const d=len*slide*r*.21;
    form[0]-=dz/len*d*.53;form[2]+=dx/len*d*.53;
    form[3]-=dz/len*d;form[5]+=dx/len*d;
  }
  if(!free||!manualOrbit){
   ctrl.minPolarAngle=0;ctrl.maxPolarAngle=Math.PI;ctrl.minDistance=.03;ctrl.maxDistance=175;
   ctrl.setLookAt(...form.slice(0,6).map(v=>v*metre),false);
   ctrl.update(0)
  }else{
   const close=id>=0,baseFov=close?LANDS[id][6]:HOME[6];
   const m=1+clamp((1.4-aspect)/.85)*.51;
   ctrl.minPolarAngle=close?.14:.19;ctrl.maxPolarAngle=close?1.54:1.475;
   ctrl.minDistance=close?1.8:10.5;ctrl.maxDistance=(close?42:76)*m;
   ctrl.update(Math.max(.00001,dt));
   const a=cam.position,b=ctrl.getTarget(new V());
   cur=[(b.x+(a.x-b.x)/m)/metre,(b.y+(a.y-b.y)/m)/metre,(b.z+(a.z-b.z)/m)/metre,b.x/metre,b.y/metre,b.z/metre,baseFov,0]
  }
  if(form[7])cam.rotateZ(form[7]*Math.PI/180);
  cam.fov=form[6];cam.updateProjectionMatrix();cam.updateMatrixWorld();
  const dir=cam.getWorldDirection(new V());
  U.phase.value=clamp((cam.position.length()-7)/33);
  U.dive.value=.5-dir.y/Math.max(.1,Math.hypot(dir.x,dir.z))*.5/Math.tan(cam.fov*Math.PI/360);
  U.bank.value=form[7]*Math.PI/180;
  U.hero.value=rush;
  U.flare.value=form[7]/4;
  const pct=id>=0?f:0;
  const returnSite=id<0&&old>=0&&f<1&&!reel?old:-1;
  return {lock,rush,mode,returnSite,portal,gateMix,docked,progress:pct,flight:f,slide,point:id,touring:reel,clock,halt,manualOrbit,ended:finished,camera:cam.position.toArray(),target:ctrl.getTarget(new V()).toArray(),fov:cam.fov,angle:form[7]}
 }
 return {tick,move,state,dispose(){if(bound){bound.removeEventListener('contextmenu',preventContext);bound.removeEventListener('pointerdown',onLensPointerDown,true);bound.removeEventListener('wheel',onLensWheel,true);bound=null}ctrl.dispose()}}
}
