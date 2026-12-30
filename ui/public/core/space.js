import * as T from './lib/three.module.js';
import {sm,mix,limit} from './current.js';
import {loom,nodeCluster,junctions} from './neuron.js';
const {sin,cos,pow}=Math;
function layout(n,portrait){
 if(portrait){
  if(n===1)return [[.4,.44,.6]];
  if(n===2)return [[.31,.34,.56],[.59,.59,.98]];
  return [[.32,.279,.56],[.595,.447,.98],[.32,.621,.63]];
 }
 if(n===1)return [[.5,.455,.94]];
 if(n===2)return [[.247,.565,.68],[.737,.32,1.52]];
 return [[.203,.628,1.14],[.50,.467,.17],[.80,.289,.91]]
}
const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const smooth=t=>t*t*(3-2*t);
function ease(t){return t<.5?4*t*t*t:1-pow(-2*t+2,3)/2}
export function starMap(w){
 const elements=loom();
 const fields=[0,1,2].map(i=>nodeCluster(w,i,elements));
 const cam=w.cam;
 const pose=()=>({eye:cam.position.clone(),aim:v(),roll:0,aperture:0,weights:[0,0,0]});
 let current=pose(),from=pose(),to=pose(),fromAt=0,duration=1.43,motion=1;
 let prev='',mapKey='',currentFocus=-1,lastIndex=-1,targets=[];
 const flux=[0,0,0];
 function point(pos,dir){
   const a=v(...pos),b=v(...dir);return a.add(b)
 }
 function configure(list,index,cut=false){
  const W=w.r.domElement.clientWidth||innerWidth,H=w.r.domElement.clientHeight||innerHeight;
  const shape=W/H,dist=11*Math.max(1,1.15/shape);
  const portrait=W<=744||shape<1.0;
  const changed=mapKey!==[W,H,list.map(x=>x.id)].join('/');
  const key=[W,H,list.map(x=>x.id),index].join('/');
  if(key===prev&&!cut)return;
  mapKey=[W,H,list.map(x=>x.id)].join('/');prev=key;
  const spots=layout(list.length,portrait);
  fields.forEach((b,i)=>{
    b.present=i<list.length;
    if(!b.present)return;
    const [x,y,z]=spots[i],radius=(dist-z)*Math.tan(cam.fov*Math.PI/360);
    b.position={x,y};b.area.position.set((x-.5)*2*radius*shape,(.5-y)*2*radius,z);
    b.path=y<.36?2:y>.5?1:0;
    const p=b.area.position,dir=p.x>0?1:-1;
    const yaw=[.096,.58*dir,.196*dir][b.path],pitch=[.063,.136,.63][b.path];
    const zoom=portrait?3.12/Math.min(1,shape*1.28):[2.69,2.61,2.54][b.path];
    b.eye=p.clone().add(v(zoom*cos(pitch)*sin(yaw),zoom*sin(pitch),zoom*cos(yaw)*cos(pitch)));
    b.roll=[.021,.078*dir,.132*dir][b.path];
    b.area.quaternion.setFromRotationMatrix(new T.Matrix4().lookAt(b.eye,p,v(0,1,0)));
    const spin=[0,-.095,.087][i]*Math.min(1,1.7/shape)*(portrait?.66:1);
    b.area.rotateZ(b.roll+spin);
    b.screenArm=k=>{
     let [x,y]=junctions[k];if(portrait){x*=.99;y*=1.14}
     return [x*cos(spin)-y*sin(spin)/shape,x*sin(spin)*shape+y*cos(spin)]
    };
    const half=zoom*Math.tan(cam.fov*Math.PI/360);
    b.basis.value.set(half*shape*(portrait?.99:1.),half*(portrait?1.14:1.),zoom);
  });
  lastIndex=currentFocus;currentFocus=index;
  let direct=index<0;
  from=current;to=pose();
  to.eye=v(0,0,dist);to.weights=fields.map((f,i)=>+(i===index));
  if(!direct&&fields[index]){
    const b=fields[index],p=b.area.position;to.aim=p.clone();to.eye=b.eye.clone();to.roll=b.roll;to.aperture=1;
  }
  motion=(cut||changed)?1:0;
  if(motion===1)current=to;
  duration=direct?1.45:lastIndex>=0?1.81:2.13;
  return true
 }
 function draw(t,dt,manual=false,ratio=-1){
  motion=manual&&ratio>=0?limit(ratio):Math.min(1,motion+dt/duration);
  const f=smooth(motion),yaw=ease(motion),u=mix(f,yaw,.38);
  const lift=Math.sin(f*Math.PI);
  let c=current;
  if(motion>=1)c=to;
  else{
   let i=currentFocus>=0?currentFocus:lastIndex;
   let path=fields[i]?.path??0;
   const side=(fields[i]?.area.position.x??0)<0?-1:1;
   const j=from.aperture>0&&to.aperture>0?.48:1;
   const deviation=[v(.62*side,.34,.21),v(.67*side,.49,.74),v(.39*side,1.29,.93)][path];
   let pos=from.eye.clone().lerp(to.eye,u).addScaledVector(deviation,lift*j);
   const aim=from.aim.clone().lerp(to.aim,smooth(1-pow(1-motion,1.23)));
   c={eye:pos,aim,roll:mix(from.roll,to.roll,f)+.091*lift*side,aperture:mix(from.aperture,to.aperture,f),
      weights:from.weights.map((z,i)=>mix(z,to.weights[i],u))};
   if(c.eye.distanceTo(c.aim)<2.42)c.eye.copy(c.aim.clone().add(c.eye.clone().sub(c.aim).setLength(2.42)));
  }
  current=c;
  cam.position.copy(c.eye);
  cam.up.set(0,1,0);cam.lookAt(c.aim);cam.rotateZ(c.roll);
  cam.updateMatrixWorld();
  w.U.alphaState.value=pow(1.-sm(.014,.817,c.aperture),1.82);
  for(let i=0;i<fields.length;i++){
    let b=fields[i],q=c.weights[i]||0;
    b.area.visible=!!b.present&&c.aperture-q<.94;
    if(!b.area.visible)continue;
    let sparkle=flux[i]||0;
    // Hold a monotone apparent diameter across the handoff from the wide field to the galaxy.
    // A star on the wide nucleus starts with its apparent size; a peripheral one starts as a speck.
    const depth=-b.area.position.clone().applyMatrix4(cam.matrixWorldInverse).z;
    const a=.031+.52*(1-sm(.03,.18,Math.abs(b.position.x-.5)));
    const diameter=mix(a,1,q)*Math.max(.08,depth)/b.basis.value.z;
    b.set(q,sparkle,limit(diameter,.15,2.94));
  }
  let guide=null;
  if(motion<1){
    const arriving=currentFocus>=0&&from.aperture===0;
    const leaving=currentFocus<0&&lastIndex>=0&&from.aperture===1&&from.weights[lastIndex]>.999;
    if(arriving||leaving){
     const k=arriving?currentFocus:lastIndex;
     const s=fields[k].position;
     const lock=sm(0,.703,arriving?motion:1.-motion);
     guide={k,x:mix(s.x,.5,lock),y:mix(s.y,.5,lock)-.008*lift*(1.-lock)};
    }
  }
  return {progress:motion,camera:cam.position.toArray(),focus:currentFocus,aperture:c.aperture,guide}
 }
 function hover(i,q){flux[i]=q}
 function selectLink(arm){fields.forEach(b=>b.follow.value=arm)}
 return {draw,configure,hover,fields,selectLink,project:(i,arm)=>arm!=null?fields[i].locate(arm).project(cam):fields[i].area.position.clone().project(cam)}
}
