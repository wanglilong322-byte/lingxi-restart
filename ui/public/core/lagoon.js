import * as T from './lib/three.module.js';
import {makeWorld} from './world.js';
import {moon} from './medusa.js';
import {dolphin} from './dolphin.js';
import {rng} from './current.js';
import {habitat} from './shoal.js';

const {sin,cos,PI,tan,max,min,abs}=Math;
const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const clip=x=>min(1,max(0,x)),mix=(a,b,k)=>a+(b-a)*k,soft=x=>x*x*(3-2*x);
const sstep=(a,b,x)=>soft(clip((x-a)/(b-a)));
const flow=x=>x*x*x*(x*(x*6-15)+10);
const wide=(count,q)=>{
 const z=Math.min(1,q/1.35);
 if(count===1)return [[.51,.389,.73,.211*z,0,-.245,-.12]];
 if(count===2)return [[.306,.47,.12,.181*z,2,.24,-.16],[.676,.328,.44,.174*z,0,-.32,-.28]];
 return [[.177,.575,-.76,.107*z,1,-.255,-.22],[.477,.398,.64,.196*z,0,.219,-.207],[.813,.382,-.33,.122*z,2,-.325,-.278]]
};
const narrow=(count,q)=>{
 const z=Math.min(1,q/.66);
 if(count===1)return [[.5,.427,.6,.192*z,0,.12,-.19]];
 if(count===2)return [[.27,.318,.1,.124*z,2,-.23,-.21],[.69,.574,.7,.133*z,0,.31,-.17]];
 return [[.223,.525,-.3,.08*z,1,-.28,-.13],[.54,.304,.55,.126*z,0,.27,-.19],[.7,.696,.21,.088*z,2,.15,-.28]]
};
export function tideStage(canvas,small=false){
 const w=makeWorld(canvas,false,true),U=w.U;
 w.U.drawer.value=small?1:0;
 const sea=habitat(w,small),r=rng(3481);
 const distant=Array.from({length:small?5:17},(_,i)=>{
   let x=r(),y=r();if(i>=8&&y<.15)y+=.285;
   let d=14.+r()*13.;
   let rad=.022+.052*r();
   if(i<8)[x,y,rad,d]=[
    [.058,.384,.067,18],[.123,.76,.036,22],[.334,.29,.045,21],[.34,.689,.046,17],[.66,.56,.054,19],
    [.684,.257,.037,18],[.945,.394,.033,21],[.913,.69,.052,18]
   ][i];
   if(i>=8&&!small){[x,y]=[[.342,.878],[.006,.636],[.961,.863],[.793,.865],[.683,.622],[.94,.515],[.584,.483],[.277,.829],[.594,.682]][i-8]}
   if(small)[x,y,rad,d]=[[.822,.39,.163,16],[.137,.539,.094,19],[.964,.746,.059,19],[.275,.79,.046,21],[.575,.186,.035,22]][i];
   const a={x,y,d,rad,q:r()*15,b:r()*.87-.49,s:rng(18*i+32)(),m:moon(w,10+i,small?[0,2,1,4,1][i]:[4,1,1,0,1,4,1,4,4,2,0][i%11],0)};
   a.m.group.children.forEach(n=>n.renderOrder-=14);return a
 });
 if(!small)dolphin(w);
 const fields=small?[]:[0,1,2].map((i)=>({m:moon(w,i,[1,0,2][i],i===1?2:1),p:v(),signal:0,hot:0,aim:0,where:[],visible:false}));
 const cam=w.cam;
 let time=0,zoom=0,last=-1,selected=-1,transition=1,start=[],weights=[0,0,0],key='',count=3,layout='',marks=-1;
 let offset=0,body=0,tilt=0,aurora=0,targetSet=[],portrait=false;let width=1,height=1;
 const view={yaw:0,pitch:0,panX:0,panY:0,zoom:1};
 const goalView={yaw:0,pitch:0,panX:0,panY:0,zoom:1};
 let dragging=false;
 function resetView(){
  goalView.yaw=0;goalView.pitch=0;goalView.panX=0;goalView.panY=0;goalView.zoom=1;
 }
 function hasCustomView(){
  return Math.abs(goalView.yaw)>.02||Math.abs(goalView.pitch)>.02||Math.abs(goalView.panX)>.05||Math.abs(goalView.panY)>.05||Math.abs(goalView.zoom-1)>.03;
 }
 function orbit(dx,dy){
  goalView.yaw=max(-.88,min(.88,goalView.yaw-dx*.0052));
  goalView.pitch=max(-.52,min(.62,goalView.pitch+dy*.0044));
 }
 function pan(dx,dy){
  const sc=11*goalView.zoom*.0014;
  goalView.panX=max(-4.2,min(4.2,goalView.panX-dx*cos(goalView.yaw)*sc));
  goalView.panY=max(-2.6,min(2.6,goalView.panY+dy*cos(goalView.pitch)*sc));
 }
 function zoomBy(deltaY){
  goalView.zoom=max(.62,min(1.48,goalView.zoom*Math.exp(max(-120,min(120,deltaY))*.0014)));
 }
 function setDragging(val){dragging=!!val}
 function configure(list,index,cut=false){
  let el=w.r.domElement;
  width=el.clientWidth||innerWidth;height=el.clientHeight||innerHeight;
  let grid=width+'x'+height+'-'+list.map(x=>x.id).join('|');
  if(key===grid+':'+index&&!cut)return;
  const reshape=layout!==grid;
  portrait=width/height<1||width<=744;
  count=list.length;
  const aspect=width/height;
  const chart=(portrait?narrow:wide)(count||3,aspect);
  key=grid+':'+index;layout=grid;
  fields.forEach((f,i)=>{
   const [x,y,z,rad,breed,k,b]=chart[i]||[.5,.4,0,.17,0,.2,-.17];
   f.visible=i<chart.length;
   if(!f.visible)return;
   f.where=chart[i];f.m.palette([0,1,2].includes(list[i]?.reef)?list[i].reef:breed);
   f.screenArm=n=>portrait?[[ -.172,.213],[.136,.272],[.185,-.175],[-.135,-.22]][n]:[[-.405,.185],[.382,.218],[.41,-.222],[-.382,-.245]][n];
  });
  start=weights.slice();last=selected;selected=index;
  transition=reshape||cut?1:0;
  targetSet=fields.map((f,i)=>+(i===index));
  if(index>=0)resetView();
  if(transition===1)weights=targetSet.slice();
  return true
 }
 function draw(t,dt,manual=false,ratio=-1){
  time=t;
  const W=width,H=height,F=tan(cam.fov*PI/360),aspect=W/H;
  if(manual&&ratio>=0)transition=clip(ratio);else transition=clip(transition+dt/(selected<0?1.24:1.58));
  const s=flow(transition);
  weights=targetSet.map((v,i)=>mix(start[i]||0,v,s));
  zoom=weights.reduce((a,b)=>a+b,0);
  let track=0,yaw=0,pitch=0,roll=0;
  const vk=(manual||dt>.25)?1:1-Math.exp(-dt*(dragging?18:7.5));
  view.yaw=mix(view.yaw,goalView.yaw,vk);
  view.pitch=mix(view.pitch,goalView.pitch,vk);
  view.panX=mix(view.panX,goalView.panX,vk);
  view.panY=mix(view.panY,goalView.panY,vk);
  view.zoom=mix(view.zoom,goalView.zoom,vk);
  const vr=11*view.zoom;
  const ovAim=v(view.panX,view.panY,0);
  const ovEye=v(ovAim.x+vr*cos(view.pitch)*sin(view.yaw),ovAim.y+vr*sin(view.pitch),ovAim.z+vr*cos(view.pitch)*cos(view.yaw));
  const eye=ovEye.multiplyScalar(1-zoom),aim=ovAim.clone().multiplyScalar(1-zoom);
  const swing=Math.sin(transition*PI);
  const fall=U.pointer.value;
  for(let i=0;i<fields.length;i++){
   const f=fields[i],q=weights[i];
   if(!f.visible){f.m.group.visible=false;continue}
   const [u,y,z,rad,breed,k,b]=f.where;
   const phase=i*1.83+.71;
   const flowIn=(1-.85*q)*(1-.6*f.hot);
   f.hot=mix(f.hot,f.signal,manual?1:clip(dt*6.2));
   const xx=u+.009*sin(t*.31+phase)*flowIn+.006*fall.x*(z+.92);
   const yy=y+.014*cos(t*.47+phase)*flowIn+.0036*sin(t*1.59+phase)-.006*fall.y*flowIn;
   const d=11-z;
   f.r=2*d*F*rad;
   f.p.set((xx-.5)*2*d*F*aspect,(.5-yy)*2*d*F,z+.058*cos(t*.4+phase));
   f.hold=[xx,yy];
   const sign=(u-.5)<0?-1:1;
   const route=count===1?1:i;
   track+=q*(portrait?.01:[.089,.063,.024][route]);
   const ty=[-.375,.062,.42][route],tx=[-.22,-.092,.265][route];
   let distance=f.r/((portrait?min(.36,.45*aspect):.402)*2*F);
   const focus=f.p.clone().add(v(distance*cos(tx)*sin(ty),distance*sin(tx),distance*cos(tx)*cos(ty)));
   eye.addScaledVector(focus,q);
   aim.addScaledVector(f.p,q);
   yaw+=ty*q;pitch+=tx*q;roll+=sign*q*[.054,.014,.096][route];
  }
  // One curved travelling shot. No background swaps at the high or low approach.
  const travelSign=selected<0?last:selected;
  // The first part is the pan to the right. The gaze then eases onto the
  // moving organ, with a different approach height for each animal.
  const incoming=selected>=0&&start.every(x=>x<.0001);
  const bankIn=incoming&&transition<.66?sstep(.018,.235,transition)*(1-sstep(.235,.66,transition)):0;
  const room=travelSign>=0?fields[travelSign]?.hold?.[0]||.47:.47;
  const glance=bankIn*Math.min(portrait?.053:.099,Math.max(.038,room*.27));
  if(transition<1){
   const a=travelSign===2?1:-1;
   eye.x+=a*.49*swing*swing;
   eye.y+=(travelSign===2?.82:.4)*swing*swing;
   roll+=a*swing*swing*.063;
   aim.y-=.1*swing*swing;
   eye.x+=glance*4.9;aim.x+=glance*9.8;
   roll-=glance*.315;eye.y+=glance*.96;
  }
  cam.position.copy(eye);cam.up.set(0,1,0);cam.lookAt(aim);cam.rotateZ(roll);cam.updateMatrixWorld();
  U.bank.value=yaw+glance*.93-view.yaw*.62*(1-zoom);U.dive.value=zoom;U.displace.value=eye.x*.054+view.panX*.06*(1-zoom);
  for(let i=0;i<fields.length;i++){
   const f=fields[i],q=weights[i];
   if(!f.visible)continue;
   const [xx,yy,z,rad,col,k,b]=f.where;
   const e=i*1.31+.21;
   const fade=1-sstep(.18,.85,zoom-q);
   let opacity=fade*mix(1.,i===1?.77:.70,q);
   const p=f.p;
   f.m.show(p.x,p.y,p.z,f.r*(1+.028*f.hot),
    b+.097*sin(.44*t+e)+(pitch*.59-.08)*q,
    .189*cos(.38*t+e)+yaw*.68,k*(1.-q*.45)+.081*cos(t*.373+e)+.077*q,
    opacity,q,f.hot);
   
  }
  let guide=null;
  if(transition<1&&fields[travelSign]?.visible&&
   ((selected>=0&&start.every(x=>x<.0001))||(selected<0&&start[travelSign]>.999))){
    const a=fields[travelSign].hold;
    const f=selected<0?1.-sstep(.08,.98,transition):sstep(0,.94,transition);
    guide={k:travelSign,x:mix(a[0],.50,f)-glance,y:mix(a[1],.503,f)-.044*swing*swing+.101*glance};
  }
  return {progress:transition,camera:eye.toArray(),focus:selected,aperture:zoom,guide,weights,track,glance,manualView:hasCustomView()}
 }
 function project(i,k){
   const f=fields[i];if(!f||!f.visible)return v(4,4,-1);
   let p=f.p.clone().project(cam);
   if(k!=null){let arm=f.screenArm(k);p.x+=arm[0]*cam.zoom;p.y+=arm[1]*cam.zoom}
   return p
 }
 function render({t=1.7,life=0,yaw=0,x=0,y=0,flare=0,phase=0}={}){
  U.t.value=t;U.pointer.value.set(x,y);
  U.flare.value=flare;U.hero.value=yaw;U.life.value=life;U.phase.value=phase;
  const F=tan(cam.fov*PI/360);
  for(let i=0;i<distant.length;i++){
   const {m,x:a,y:b,d,rad,q,s,b:lean}=distant[i];
   const D=2*d*F,region=d>20?.13:.24;
   const ox=.008*sin(t*.19+q)+.017*cos(.14*t+s*2.4)+.013*x;
   const oy=.036*cos(.256*t+q)+.005*sin(1.45*t+q)-.024*y;
   m.show((a+ox-.5)*D*cam.aspect,(.5-b-oy)*D,11-d,rad*D,-.185+.17*sin(t*.21+q),.092*cos(t*.4+q),lean+.091*sin(t*.45+q),small?(i===0?.48:.36):(region+.044*sin(q))*(i>=8?.5:1.)*(1.-.74*zoom)*(1.-.73*life));
  }
  for(let f of fields)if(f.visible){
   f.m.uniforms.presence.value*=(1.-sstep(0,.74,life))*(count>0?1:.79);
  }
  sea.update(t,zoom,x,y,fields,selected,life,flare);
  w.draw();
 }
 // A physical truck and a gentle yaw, keeping the selected animal in the clear
 // water on the left while the right sheet glides in. At each frame draw() rebuilds
 // the undisturbed pose, so repeated opens never accumulate a camera offset.
 function sidestep(strength,index){
   if(strength<=0||index<0)return;
   const b=fields[index],D=cam.position.distanceTo(b.p),F=tan(cam.fov*PI/360);
   const narrow=width<=744||width<height;
   const drawer=Math.min(457,Math.max(293,Math.min(width*.257,height*.445)));
   const area=narrow?.298:Math.min(.249,(drawer+width*.071)/(2*width));
   const q=strength;
   const bow=(narrow?.152:.106)*q;
   const truck=D*(1+bow)*2*area*F*cam.aspect*q;
   cam.translateZ(D*bow);
   cam.translateX(truck*.72);
   cam.rotateY(-Math.atan(truck*.28/(D*(1+bow))));
   cam.rotateZ(-.033*q);
   if(narrow)cam.translateY(-D*F*.29*q);
   cam.updateMatrixWorld();
   w.U.displace.value+=.336*q;
   w.U.bank.value-=.126*q
 }
 // The dots leave the central medusa and follow a fan over the curved bell.
 // All four are projected from the camera, including the lateral inspection shot.
 function signal(index,n,a,t){
   const f=fields[index],p=f.p.clone().project(cam);
   const widthOverHeight=cam.aspect;
   const polar=[-1.22,.45,1.19,-.503][n];
   const z=Math.max(.1,-f.p.clone().applyMatrix4(cam.matrixWorldInverse).z);
   const half=f.r*cam.zoom/(z*tan(cam.fov*Math.PI/360));
   const drift=.018*sin(t*.83+n*2.7);
   const bend=f.m.group.rotation.z*.44+.02;
   const spread=polar*(.65+.35*a)+bend+drift;
   const r=half*(.885+.018*cos(t*.93+n))*(portrait?.94:1);
   const fx=sin(spread)*r/widthOverHeight;
   const fy=(.774*cos(spread)-.043)*r;
   const phase=1.-(1.-a)**3;
   const fling=phase+.085*sin(Math.PI*a)*Math.sin(Math.PI*.87*a);
   const j=p.clone();j.x+=fx*fling;j.y+=mix(.19*half,fy,fling)+.12*half*sin(a*Math.PI);
   const xlim=1-74/width,ylim=1.-130/height;
   // Keep the hit zones on a visible portion of the bell in portrait mode.
   j.x=Math.min(xlim,Math.max(-xlim,j.x));j.y=Math.min(ylim,Math.max(-ylim,j.y));
   return j;
 }
 function core(i,t){return fields[i].m.core(t).clone().project(cam)}
 // Drag open water to move the observer in three dimensions. At depth the
 // near layer separates from the shoals. The bookmark is restored on exit.
 function explore(dx,dy){
    const z=(1-zoom)*(1-zoom);
    if(!z||(!dx&&!dy))return;
    const u=dx*z,v=dy*z;
    const h=22*tan(cam.fov*PI/360);
    cam.translateX(-u*h*cam.aspect*.91);cam.translateY(v*h*1.28);
    cam.rotateY(u*cam.aspect*.072);cam.rotateX(-v*.19);cam.rotateZ(u*.052);
    cam.updateMatrixWorld();
    U.displace.value-=u*.69;U.bank.value+=u*.31;
 }
 const map={configure,draw,project,core,explore,orbit,pan,zoomBy,resetView,setDragging,hasCustomView,fields,sidestep,signal,selectLink(n){marks=n},hover(i,n){if(fields[i])fields[i].signal=n},diameter(i){const f=fields[i];if(!f)return 0;const depth=max(1.5,-f.p.clone().applyMatrix4(cam.matrixWorldInverse).z);return (f.r||0)*height/(depth*tan(cam.fov*PI/360))}};
 function resize(k=1){
   w.size(canvas.clientWidth||innerWidth,canvas.clientHeight||innerHeight,k);
   if(small){cam.position.set(0,0,11);cam.lookAt(0,0,0);cam.updateMatrixWorld()}
 }
 return {w,map,skin:w.skin,resize,render,dispose:w.dispose,status:()=>({ocean:true,w:canvas.width,h:canvas.height,draws:w.r.info.render.calls})}
}
export function lagoonVeil(canvas){
 const a=tideStage(canvas,true);return {resize:()=>a.resize(1.55),skin:a.skin,draw:(t,x,y,flare)=>a.render({t,x,y,flare}),dispose:a.dispose}
}
