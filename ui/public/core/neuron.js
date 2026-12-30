import {filaments} from './filaments.js';
import * as T from './lib/three.module.js';
import {intro} from './world.js';
import {rng,mix,limit,sm,tau,pi} from './current.js';
const {sin,cos,exp,sqrt,abs,hypot}=Math;
const sq=x=>x*x;
const gau=x=>exp(-x*x);

// Star clusters continue into the folds of the nebula. Keep the original four selectable bearings.
export const junctions=[[-.561,.207,-.073],[.514,.45,.035],[.56,-.246,.052],[-.54,-.432,-.006]];
const setup=`
uniform float nearK,seedOffset,chosen;
uniform vec3 halfSize;
uniform float optical;
float focalScale(){return optical;}
vec4 located(vec3 p){
 vec3 f=vec3(p.xy*(1.-p.z),p.z)*halfSize*focalScale();
 return modelViewMatrix*vec4(f,1.);
}`;
const dustV=setup+`
 varying vec2 uvMap;
 void main(){
  uvMap=position.xy;
  gl_Position=projectionMatrix*located(vec3(position.xy,0.));
 }`;
const dustF=`
 varying vec2 uvMap;
 uniform float nearK,seedOffset;
 void main(){
  vec2 p=uvMap;float g=smoothstep(.01,.67,nearK);
  vec2 v=vec2(p.x*1.68,p.y);
  float radius=length(v),turn=atan(v.y,v.x+.00001);
  float angle=.265+sin(.19*t+seedOffset)*.019;
  vec2 f=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*v;
  float l=length(f*vec2(.95,1.72));
  float a=atan(f.y*1.72,f.x+.00001);
  float time=t*.016;
  float mist=clouds(f*2.76+vec2(1.4,-.35)+time);
  float n=clouds(f*5.+.77*mist+vec2(2.5,time*2.));
  float billow=clouds(vec2(f.x,f.y*2.)*10.1+n*1.51+vec2(-time,2.31));
  float haze=clouds(f*23.+billow*1.9+.51*mist);
  float phi=a+2.31*log((.34+l)/1.22)-.369+.52*(mist-.5)+.26*(n-.5)-time;
  float swirl=pow(.5+.5*cos(2.*phi+.36),2.45);
  float s=swirl*.72+.28*n;
  float x=gauss((f.y-.059*sin(4.08*f.x+1.71*n)+.106*(mist-.47))/.38);
  float envelop=gauss(l/1.45);
  float band=x*envelop;
  float strip=gauss((f.y+.105*sin(f.x*3.7+.61)+.1*mist-.05)/.21)*envelop;
  float density=.27+.73*(.28*mist+.84*n+.49*billow+.6*haze);
  vec3 pearl=mix(vec3(1.,.718,.364),hotC,.21);
  vec3 polar=mix(litC,vec3(.48,.74,1.),.69);
  vec3 sky=mix(deepC,beamC,.235);
  vec3 c=sky*(.083*x+.072*strip+.112*band*density+.036*envelop)*density;
  c+=mix(sky,polar,.22)*(.62*s+.23)*envelop*pow(billow,2.06)*1.12;
  c+=polar*(.21*billow+.12*haze)*s*gauss(l/.92);
  c+=mix(polar,pearl,.28)*(.11+.49*swirl)*gauss(l/.56)*(.36+n);
  float detail=clouds(49.*f+vec2(2.3,.7)*haze);
  float veils=.28+.29*density*detail+.31*pow(max(.0,n*.84+.89*billow),2.41);
  c*=.64*veils;
  c+=polar*(.098+.095*swirl)*gauss(radius/.33);
  c*=1.-.71*gauss(radius/.159);
  float bright=radius*(1.+.49*(haze-.49)+.16*(detail-.47));
  c+=pearl*(.364*gauss(l/.194)+.252*gauss(bright/.136)+.580*gauss(bright/.064));
  c+=polar*gauss(l/.419)*(.28*swirl+.11)*(detail+.125);
  c+=mix(sky,polar,.43)*.26*pow(swirl,2.38)*gauss((l-.731)/.42)*sq(detail+n*.48);
  c+=pearl*.035*gauss((radius-.182-.05*(detail-.5))/.15);
  c+=vec3(1.,.965,.835)*.39*gauss(radius/.032);
  c+=pearl*(.064*gauss(f.y/.014)*gauss(f.x/.29)+.042*gauss(f.y/.002)*gauss(f.x/.56));
  c*=.86+.175*haze+.044*sin(t*.94);
  c*=1.-smoothstep(1.61,2.23,length(p));
  c*=.79+.21*g;
  if(daylight>.5)c=vec3(dot(c,vec3(.333)))*mix(1.-litC,1.-beamC,.5)*.38;
  gl_FragColor=vec4(c*smoothstep(.005,.251,nearK),1.);
 }`;
const vertex=setup+`
 attribute vec4 beam;
 attribute vec4 rail;
 varying vec3 tint;
 varying float size,form,ring;
 void main(){
  float k=nearK;
  float u=beam.w;
  float r=beam.x,heat=beam.z;
  float d=rail.x,speed=rail.y,route=rail.z;
  form=rail.w;
  vec3 p=position;
  float district=1.-step(.3,abs(chosen-route));
  float nearStar=1.-step(.5,form);
  float vapour=1.-step(.5,abs(form-2.));
  float motion=nearStar+vapour;
  float lengthXY=length(p.xy);
  float light=.5+.5*sin(t*(.63+u*.61)+u*63.);
  float phase=t*.009+seedOffset*.09;
  float ang=(.021*sin(phase*7.+u*1.7)+.026*sin(t*.185+u))*(1.-smoothstep(.31,1.41,lengthXY));
  p.xy+=motion*vec2(-p.y,p.x)*ang;
  p.xy+=motion*(pointer*vec2(.12,.138)*p.z+vec2(.0036*cos(t*.5+u*17.),.0061*sin(u*9.+t*.37)))*smoothstep(.05,.56,lengthXY);
  vec4 mv=located(p);
  float dist=max(.17,-mv.z);
  gl_Position=projectionMatrix*mv;
  float scale=halfSize.z/dist;
  float f=fract(d-speed*t+seedOffset*.47)-.5;
  float head=gauss(f/.0071);
  float tail=gauss((f+sign(speed)*.011)/.018);
  float wave=gauss((f+sign(speed)*.045)/.057);
  float pulse=(1.22*head+.49*tail+.16*wave)*step(.0001,abs(speed));
  float aperture=smoothstep(.0,.96,k);
  float activity=abs(speed)>.00001?pulse:0.;
  float shade=clamp(.55+.23*light+.25*u+.26*activity,0.,1.);
  float halo=1.-smoothstep(.16,.64,abs(p.z));
  float focus=smoothstep(.0,.88,k);
  float visibility=smoothstep(.18,.68,dist)*(1.-smoothstep(1.38,1.73,max(abs(p.x),abs(p.y))));
  float readiness=smoothstep(.042,.51,k);
  float arrival=mix(readiness,smoothstep(.001,.195,k),step(6.5,form));
  float gain=beam.y*visibility*arrival;
  if(form>6.5)gain*=.62+.38*smoothstep(.21,.96,k);
  vec3 cold=mix(deepC,mix(beamC,litC,.48),shade);
  cold=mix(cold,litC,.37*light+.185*activity);
  vec3 warm=mix(hotC,vec3(1.,.897,.717),.27+.54*u);
  vec3 c=mix(cold,warm,heat);
  if(daylight>.5)c=1.-mix(beamC,hotC,heat);
  #ifdef WIRE
    // Only nearby path segments brighten as a signal passes.
    c=mix(mix(deepC,beamC,.44+.32*u),litC,.12+.25*activity);
    c=mix(c,warm,heat);
    if(daylight>.5)c=1.-mix(beamC,hotC,heat);
    float pick=.94+.33*light+.91*activity+district*.68;
    tint=c*gain*pick*min(1.32,px)*smoothstep(.13,.86,k);
    gl_PointSize=1.;size=1.;ring=0.;
  #else
    ring=fract(.398*t+.61*u+seedOffset*.4);
    float sz=r*px*clamp(scale,.13,2.1);
    float power=(.74+.39*light+.43*activity)*halo;
    if(form<.5){
      sz*=.92+.16*light;
      power*=.74+.26*focus;
    }else if(form<1.5||form>6.5){
      power=.78+.25*light+.71*activity+.4*district;
    }else if(form<2.5){
      if(daylight<.5)c=mix(mix(deepC,beamC,.14+.19*u),warm,heat);
      power=.82+.18*light;
    }else if(form<3.5){
      power=head+.32*tail+.028*wave;
      if(power<.003)gl_Position=vec4(2.,2.,2.,1.);
      if(daylight<.5)c=mix(mix(beamC,litC,.83),warm,heat);
    }else if(form<4.5){
      power=sin(3.14159*ring)*(1.-ring)*(.42+.68*district);
      sz*=.19+.81*ring;
    }else if(form<5.5){
      power=.63+.34*light;
    }else{
      power=.54+.32*light+.6*activity;
    }
    if(daylight>.5)power*=.73;
    gl_PointSize=clamp(sz,.91,320.);
    tint=c*gain*power;
    size=gl_PointSize;
  #endif
 }`;
const fragment=`
 varying vec3 tint;
 varying float size,form,ring;
 void main(){
  #ifdef WIRE
   gl_FragColor=vec4(tint,1.);
  #else
   vec2 p=2.*gl_PointCoord-1.;
   float d=dot(p,p);
   if(d>=1.)discard;
   float f=exp(-d*4.56);
   if(form<.5)f+=.21*exp(-d*24.);
   else if(form<1.5||form>6.5){
    f=.1*exp(-3.9*d)+.24*exp(-18.*d)+.68*exp(-87.*d)+1.7*exp(-463.*d);
    if(size>18.)f+=.13*exp(-abs(p.x)*86.-abs(p.y)*7.6)+.22*exp(-abs(p.y)*176.-abs(p.x)*5.);
   }else if(form<2.5)f=exp(-d*4.4);
   else if(form<3.5)f=.09*exp(-d*4.)+.44*exp(-d*25.)+1.29*exp(-d*152.);
   else if(form<4.5)f=gauss((sqrt(d)-.81)/.027)+.34*gauss((sqrt(d)-.76)/.09);
   else if(form<5.5)f=exp(-d*5.)+.067*gauss((sqrt(d)-.65)/.22);
   else f=exp(-d*3.)+.22*exp(-d*31.);
   gl_FragColor=vec4(tint*f,1.);
  #endif
 }`;
function pool(){
 const xyz=[],photons=[],signals=[];
 function put(p,r,lum,tone,seed,at,speed,arm,form=0){
  xyz.push(...p);photons.push(r,lum,tone,seed);signals.push(at,speed,arm,form)
 }
 function finish(){
  const g=new T.BufferGeometry();
  for(const [key,a,n] of [['position',xyz,3],['beam',photons,4],['rail',signals,4]])g.setAttribute(key,new T.Float32BufferAttribute(a,n));
  return g
 }
 return {put,finish}
}
const offset=(p,x,y,z)=>[p[0]+x,p[1]+y,p[2]+z];
export function loom(){
 const r=rng(210723),R=(a,b)=>mix(a,b,r()),n=()=>r()+r()+r()-1.5;
 const stars=pool(),roads=pool(),slots=pool(),dot=stars.put;
 const glint=(p,size,lum,warm,arm=6,start=r(),drive=0,seed=r())=>{
  dot(p,size,lum,warm,seed,start,drive,arm,1);
  dot(p,.17*size,lum*.97,warm,seed,start,drive,arm,1);
  dot(p,size*3.7,.126*lum,warm,seed,start,drive,arm,2);
 };
 const origin=[0,0,0];
 slots.put(origin,165,2.35,.56,.38,0,0,9,7);
 slots.put(origin,210,.54,.44,.67,0,0,9,2);
 slots.put(origin,340,.24,.05,.51,0,0,9,2);
 // Miniature swirling star-cluster for peripheral overview stars, calibrated for overview scale ≈ 0.236.
 {
  const sr=rng(88241),sR=(a,b)=>mix(a,b,sr()),sn=()=>sr()+sr()+sr()-1.5;
  const tilt=.26,ct=cos(tilt),st=sin(tilt);
  for(let i=0;i<90;i++){
   const side=(i%2)*pi;
   const d=.03+sr()**.85*.23;
   const phi=side-2.15*Math.log(.18+d*3.1)+.35+sn()*.32;
   const x=d*cos(phi),y=.62*d*sin(phi);
   const p=[x*ct-y*st,x*st+y*ct,sn()*.035];
   const warm=d<.09?sR(.45,.85):.04;
   slots.put(p,sR(8,22),sR(.75,1.95),warm,sr(),sr(),0,9,0);
  }
  for(let i=0;i<18;i++){
   const side=(i%2)*pi;
   const d=.04+sr()*.16;
   const phi=side-2.15*Math.log(.18+d*3.1)+.35+sn()*.32;
   const x=d*cos(phi),y=.62*d*sin(phi);
   const p=[x*ct-y*st,x*st+y*ct,sn()*.03];
   slots.put(p,sR(48,115),sR(.14,.30),d<.08?.35:.06,sr(),sr(),0,9,2);
  }
  for(let i=0;i<4;i++){
   const side=(i%2)*pi;
   const d=.07+sr()*.11;
   const phi=side-2.15*Math.log(.18+d*3.1)+.35+sn()*.28;
   const x=d*cos(phi),y=.62*d*sin(phi);
   const p=[x*ct-y*st,x*st+y*ct,sn()*.03];
   slots.put(p,sR(46,74),sR(1.0,1.45),d<.1?.55:.08,sr(),sr(),0,9,7);
  }
 }
 dot(origin,128,1.87,.82,.77,.3,0,5,7);
 dot(origin,294,.29,.86,.39,.3,0,5,7);
 // A tilted, breathing body of dust. Local contrast is concentrated around a warm, uncluttered light.
 for(let i=0;i<31500;i++){
  let k=r(),core=i<10900,side=(i%2)*pi;
  let d=core?.027+.41*r()**1.03:.128+1.39*r()**1.27;
  let wide=core?.39:.044+.62*r()**1.71;
  let phi=side-2.37*Math.log((.34+d)/1.22)+.36+n()*wide+.09*sin(d*7.+side);
  if(i%7===1)phi=R(0,tau);
  let X=d*cos(phi),Y=.54*d*sin(phi)+n()*(.024+.115*wide);
  const a=.257;
  const p=[(X*cos(a)-Y*sin(a))/1.68,X*sin(a)+Y*cos(a),.129*d*sin(phi)+n()*.127];
  const warm=r()<.053+.66*exp(-d*3.7)?R(.46,1.):0;
  let w=(.09+1.73*k**3)*(.44+.66*sq(sin(d*8.31+side+.3)))*sm(1.61,1.04,d)*(core?.56:1.18);
  const z=.85+2.4*k**5;
  dot(p,z,w,warm,r(),d*.71-.029*phi,.128,5,0);
  if(i%48===0)dot(p,13+47*r()**3,.074*w,warm,r(),0,0,5,2);
  if(i%305===0&&d>.17)glint(p,R(16,38),R(.41,1.34),warm)
 }
 for(let i=0;i<5951;i++){
  let fog=i<106,beam=i<618;
  let p=[R(-1.31,1.31),R(-1.28,1.28),R(-.36,.27)];
  if(beam){
   const u=R(-1.32,1.32),d=R(-.14,.14);p=[u,.4*u+.17*sin(u*3.3)+d,-.19];
  }
  dot(p,fog?R(32,230):.71+2.52*r()**7,fog?R(.007,.046):R(.039,.43),r()<.142?.74:0,r(),r(),0,7,fog?2:0);
  if(i%109===0)glint(p,R(7,27),R(.13,.65),r()<.14?.8:0);
 }
 // Local signal, mist and gas are samples from one volume.
 filaments(false,junctions,{
   spark:glint,
   light(p,R,b,k,seed,at,speed,arm){dot(p,R,b,k,seed,at,speed,arm,6)},
   trail(a,b,g0,g,k,seed,w,at,speed,arm){
     roads.put(a,1,g0,k,seed,w,speed,arm);
     roads.put(b,1,g,k,seed,at,speed,arm);
   },
   fog(p,R,b,k,seed,arm){dot(p,R,b,k,seed,0,0,arm,2)},
   run(p,g,k,seed,at,speed,arm,i){
     dot(p,19,g*.73,k,seed,at,speed,arm,3);
     if(i%3===0)dot(p,69,g*.133,k,seed,at,speed,arm,3)
   }
 });
 for(const [j,p] of junctions.entries()){
  const hue=j===1||j===3?.72:.04;
  glint(p,44,1.13,hue,j,.29+.31*j,.137);
  dot(p,87,.52,hue,j*.233,.52,0,j,4)
 }
 return [roads.finish(),stars.finish(),slots.finish()]
}
export function nodeCluster(w,idx,pool){
 const area=new T.Group(),basis={value:new T.Vector3()},follow={value:-1},focus={value:0},energy={value:0};
 const optical={value:1};
 const common={...w.U,optical,halfSize:basis,chosen:follow,nearK:focus,seedOffset:{value:idx*.31+.115}};
 const add=(g,wire,u)=>{
  const m=new T.ShaderMaterial({uniforms:u,vertexShader:intro+vertex,fragmentShader:intro+fragment,
    transparent:true,blending:T.AdditiveBlending,depthTest:false,depthWrite:false,defines:wire?{WIRE:1}:{}});
  const obj=wire?new T.LineSegments(g,m):new T.Points(g,m);
  obj.frustumCulled=false;obj.renderOrder=7;area.add(obj);return obj
 };
 const fine=add(pool[0],true,common),body=add(pool[1],false,common);
 const guide=add(pool[2],false,{...common,nearK:energy,optical:{value:1}});
 const cloud=new T.Mesh(new T.PlaneGeometry(4.52,4.52),new T.ShaderMaterial({
   uniforms:common,vertexShader:intro+dustV,fragmentShader:intro+dustF,
   transparent:true,blending:T.AdditiveBlending,depthTest:false,depthWrite:false
 }));
 cloud.frustumCulled=false;cloud.renderOrder=5;area.add(cloud);
 w.scene.add(area);area.visible=false;
 const set=(q,flux,diameter=1,isCore=false)=>{
  focus.value=q;optical.value=diameter;
  fine.visible=body.visible=cloud.visible=q>.0001;
  if(isCore){
   guide.visible=flux>.01&&q<.171;
   energy.value=flux*.24*(1.-sm(.01,.17,q));
  }else{
   guide.visible=q<.171;
   energy.value=(.68+flux*.32)*(1.-sm(.01,.17,q));
  }
 };
 const locate=i=>{
  const [x,y,z]=junctions[i],s=basis.value;
  const zoom=optical.value;
  return new T.Vector3(x*(1-z)*s.x,y*(1-z)*s.y,z*s.z).multiplyScalar(zoom).applyQuaternion(area.quaternion).add(area.position)
 };
 return {area,energy,focus,basis,locate,follow,idx,set}
}
