import {filaments} from './filaments.js';
import * as T from './lib/three.module.js';
import {intro} from './world.js';
import {V,pi,tau,add,rng,limit,norm,len,mix,mixV,sm,swimming} from './current.js';
import {dolphinSample} from './dolphin.js';
const {sin,cos,abs,sqrt,pow,exp}=Math;
const particleV=`
attribute vec4 traits;
attribute vec2 flow;
attribute vec3 home;
varying vec3 hue;
varying float lens, kind;
uniform float layer;
`+swimming+`
void main(){
 float seed=traits.w;kind=flow.y;
 vec3 p=position;
 float nearB=step(1.5,layer);
 float nervous=1.-smoothstep(.5,1.,abs(layer-1.));
 float cold=daylight;
 float w=life;float changing=4.*w*(1.-w);
 float fade=1.;
 float turn=.13*sin(.208*t)+pointer.x*.185;
 if(nervous>.5){
   float radius=length(p.xz);
   float ang=.165+.144*sin(t*.063)+.098*sin(.22*t)+pointer.x*(.014+.168*w)+.14*sin(.23*t+.64*radius);
   float elev=.415+.066*sin(t*.18)+pointer.y*(.014+.182*w);
   p.xz=mat2(cos(ang),-sin(ang),sin(ang),cos(ang))*p.xz;
   p.yz=mat2(cos(elev),sin(elev),-sin(elev),cos(elev))*p.yz;
   float rot=.22+.047*sin(t*.21)+pointer.x*(.006+.039*w);
   p.xy=mat2(cos(rot),sin(rot),-sin(rot),cos(rot))*p.xy;
   p.y+=.195+.025*sin(t*.38);
   p*=1.036+.016*sin(.98*t);
   p.x*=mix(1.+.15*smoothstep(1.1,2.7,radius),1.,w);
   if(flow.y>.5){
    vec3 dest=swimmer(home);
    float m=smoothstep(.018+.19*seed,.75+seed*.25,w);
    float spin=sin(3.14159265*m)*(1.82+seed);
    p.xz=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*p.xz;
    p=mix(p,dest,m)+changing*vec3(.081*sin(seed*31.+t*1.7),.65*sin(seed*53.+t*.84),.51*cos(seed*47.+t*.86));
    fade=mix(1.,.54,w);
   }else{
    p.x*=1.+.72*w;p.y*=1.+.92*w;p.z-=2.7*w;
    fade=mix(1.,.113,w);
   }
 }else if(layer>1.5){
   vec2 shift=vec2(sin(.37*t+seed*161.3),cos(.273*t+seed*29.));
   p.xy+=.09*shift+pointer*vec2(.17,.12)*p.z;
   p.y+=.08*sin(t*(.41+.2*seed))*p.z;
   if(skin==5.)p.y+=.28*sin(t*1.3+seed*180.);
   if(skin==6.)p.x+=.28*sin(.9*t+seed*3.);
 }else{
   p.x*=max(1.15,aspect.x)/1.7778;
   p.y+=.054*sin(t*.53+p.x*.87+0.21*p.z)+.036*sin(t*.72+p.y*1.2);
   p.x+=.035*cos(t*.4+p.y*.97+p.z*.6);
   p.xy+=pointer*vec2(.031,.021)*p.z;
   p.z+=.057*sin(p.y*1.81+t*.56);
 }
 float angle=atan(p.y,p.x);
 float chain=fract(flow.x-(t*.19+t*.046*seed+phase*.0001));
 float spark=exp(-sq((chain-.65)*49.))+.18*exp(-sq((chain-.61)*11.));
 float wave=1.6*t-dot(p,vec3(1.34,.7,-1.1));
 float field=pow(.5+.5*sin(wave+sin(.5*t)),3.);
 float beat=pow(.5+.5*sin(t*2.6+seed*36.),5.);
 float touch=gauss(length(p.xy-pointer*vec2(5.4,3.55))/.93)*flare;
 float rim=smoothstep(-1.44,1.35,p.z);
 float mv=mix(.81+.08*sin(t+seed*62.)+.13*field,.4+.56*rim,nervous);
 float spec=.78+.24*field+.11*beat;
 float sig=(nervous>.5?.72:.43)*spark*(1.-nearB);
 float power=traits.y*mv*(spec+sig*1.5+touch*.84+.42*flare);
 float hot=traits.z;
 hot=mix(hot,1.,min(1.,sig*.74*step(.71,seed)));
 vec4 mvP=modelViewMatrix*vec4(p,1.);
 float zD=min(3.85,11./max(.2,-mvP.z));
 fade*=smoothstep(.24,1.88,-mvP.z);
 float area=traits.x;
 float focus=1.-smoothstep(1.3,3.5,abs(p.z-.2));
 float circle=1.+(1.-focus)*2.3*nearB;
 float sz=area*zD*circle*px;
 float factor=1.;
 if(layer<.5){fade*=1.-.54*w*(1.-smoothstep(1.84,3.24,length(p.xy*vec2(.95,1.5))));factor=.42+.58*focus;factor*=1.-.4*smoothstep(3.,6.,abs(p.y));}
 if(layer>1.5){factor=.36+.64*beat;factor/=sqrt(circle);}
 vec3 tone=pigment(.48+min(1.,area*.06)+.58*field+.24*beat+sig,hot);
 #ifdef SEG
  tone=pigment(.23+.37*field+sig*.98+.18*seed+area*.18,hot);
  sz=1.;power*=max(.63,px*.96);
  if(layer<.5){
    float dt=fract(flow.x-flow.y*t)-.5;
    float peak=abs(flow.y)>.00001?gauss(dt/.045):0.;
    power*=1.36+peak*2.17;
    tone=pigment(.59+.47*field+peak,hot);
  }
 #endif
 if(nervous>.5&&kind>.5&&w<1.){tone=mix(tone,mix(deepC,beamC,.23+field*.52),.32*(1.-cold));}
 if(kind < -1.5){
   float fi = fract(t*.207+seed*2.27);
   float radius=distance(p.xy,vec2(-.22,.1));
   float velocity=(kind+2.)*5.;
   float dt=fract(flow.x-velocity*t)-.5;
   float j=gauss(dt/.008);
   float a=gauss((dt+.018*sign(velocity))/.03);
   power*=1.41*j+.39*a;
   if(power<.001)fade=0.;
   tone=pigment(.24+j*1.34,traits.z);
   sz*=.48+.87*a;
 }
 float g=.7+.3*resting;
 hue=tone*power*factor*fade*g*alphaState*(layer<.5?.74:1.);
 gl_Position=projectionMatrix*mvP;
 gl_PointSize=clamp(sz*(1.+min(.35,sig*.65)+.12*beat),1.,240.);
 lens=area;
 if(gl_PointSize<1.55)hue*=.72;
}
`;
const particleF=`
varying vec3 hue;
varying float lens,kind;
void main(){
 #ifdef SEG
 gl_FragColor=vec4(hue,1.);
 #else
 vec2 p=(gl_PointCoord-.5)*2.;
 float d=dot(p,p);
 if(d>1.)discard;
 float e=exp(-d*3.8);
 if(lens>10.){
  if(kind<-.5){
   e=exp(-d*4.1)*.13+exp(-d*16.)*.28+exp(-d*80.)*.82+exp(-d*430.)*1.89;
   e+=.31*exp(-abs(p.x)*33.)*exp(-abs(p.y)*8.)+.34*exp(-abs(p.y)*150.-abs(p.x)*4.);
  }else e=exp(-d*4.3)*.54;
 }else {
  e+=.28*exp(-d*16.);if(lens<2.)e+=.14;
 }
 gl_FragColor=vec4(hue*e,1.);
 #endif
}
`;
class Cloud {
 constructor(){this.pos=[];this.home=[];this.traits=[];this.flow=[]}
 put(p,w,b,h,r,l=0,kind=0,q){
  this.pos.push(p.x,p.y,p.z);this.traits.push(w,b,h,r);this.flow.push(l,kind);
  if(q)this.home.push(q.x,q.y,q.z);else this.home.push(0,0,0);
 }
 seg(a,b,wide,strength,h,r,i,j){
  this.put(a,wide,strength,h,r,i);this.put(b,wide,strength,h,r,j);
 }
 attach(U,scene,layer,seg=false){
  const g=new T.BufferGeometry();
  for(const [key,d,n] of [['position',this.pos,3],['traits',this.traits,4],['flow',this.flow,2],['home',this.home,3]])g.setAttribute(key,new T.Float32BufferAttribute(d,n));
  const m=new T.ShaderMaterial({uniforms:{...U,layer:{value:layer}},vertexShader:intro+particleV,fragmentShader:particleF,transparent:true,depthWrite:false,depthTest:layer!==1,blending:T.AdditiveBlending,defines:seg?{SEG:1}:{}});
  const obj=seg?new T.LineSegments(g,m):new T.Points(g,m);
  obj.frustumCulled=false;obj.renderOrder=seg?1:2;scene.add(obj);
  return this.pos.length/3;
 }
}
// Fields in a tilted galactic plane. Rim signals connect to the same 3D particles that assemble the swimmer.
const sq=x=>x*x;
export function mind(world){
 const {U,scene}=world;
 let rnd=rng(47291);
 const r=(a,b)=>mix(a,b,rnd()),pick=a=>a[Math.floor(rnd()*a.length)],n=()=>rnd()+rnd()+rnd()-1.5;
 const pts=new Cloud(),wires=new Cloud(),outer=new Cloud(),cores=new Cloud(),dust=new Cloud();
 function scatter(p,d){return V(p.x+n()*d,p.y+n()*d,p.z+n()*d)}
 function flare(c,p,R,heat,energy,seed=rnd()){
  c.put(p,Math.max(11,R*1.6),energy*1.15,heat,seed,seed,-1);
  c.put(p,R*.28+.86,energy*1.7,heat*.82,seed,seed);
  c.put(p,Math.max(17,R*4.8),energy*.17,heat,seed,seed);
 }
 // A broad, dark field, with a few much nearer motes crossing the camera.
 for(let i=0;i<3150;i++){
   const p=V(r(-10,10),r(-5,5),r(-4.4,3.4)),f=rnd();
   dust.put(p,.62+pow(f,6)*3.,r(.075,1.08),rnd()<.24?1:0,rnd(),rnd());
   if(i%41===0) dust.put(p,6+pow(rnd(),2)*29,r(.028,.17),rnd()<.35?1:0,rnd(),rnd());
 }
 const arms=[[.06,1.99,1.0],[pi+.19,1.82,.91],[1.58,2.18,.52],[4.26,1.76,.51],[.67,2.12,.38],[3.69,2.67,.33]];
 function path(id,d,a=0,h=0,m=0){
   const [p,t]=arms[id];
   let phi=p+t*Math.log((d+.19)/3.05)+.19*sin(d*1.92+p)+.05*sin(d*4.45+p*1.7)+a;
   const epsilon=.046*d*sin(phi*2.8+d*.8);
   let rad=d*(1.+.026*cos(phi*2.08+d*1.9));
   return V(rad*cos(phi),epsilon+.05*sin(phi*3.2+d*2.2)*d+h,rad*sin(phi))
 }
 // Non-uniform, loosely woven light streams with offset, co-rotating debris.
 let catalogue=[];
 for(let i=0;i<92;i++){
   const id=i<54?i%2:2+i%4,j=arms[id][2],main=i<7;
   const off=(main?.098:.54)*n(),f=r(1.18,4.5),height=n()*.38;
   const pow0=(.047+.23*sq(rnd()))*j,seed=rnd();
   const start=main?.12:r(.16,2.54),end=main?r(3.25,5.45):r(start+.41,5.75);
   const hot=(i===0||i===3||rnd()<(id===0?.25:.21))?r(.66,1):r(0,.078);
   const tap=(d,a=0,v=0)=>path(id,d,off+.089*sin(d*f+seed*23)+.042*cos(f*1.5*d+seed*12)+a,
      height*sm(.1,1.6,d)+.119*sin(d*f+seed*7)+.083*cos(f*1.7*d+seed*29)+v);
   const steps=Math.ceil(45*(end-start));
   let runs=main?13:4;
   for(let b=0;b<runs;b++){
    const a=n()*.082,dh=n()*.118,z=rnd(),m=b===0?1:r(.068,.48);
    let last=null,lt=0;
    for(let k=0;k<=steps;k++){
     const s=k/steps,d=mix(start,end,s);
     const amp=sm(.0,.14,s)*sm(0,.14,1-s)*sm(6.1,2.75,d);
     const q=tap(d,a*(.67+.5*sin(f*d+2*z)),dh*(1+.73*cos(d*4.8+z*2)));
     const m1=amp*m*pow0*(.34+.42*sin(d*4.5+seed*41)+.68*sq(cos(d*2.+z*4.)));
     const g=seed-d*.29+.07*s;
     if(last)wires.seg(last,q,.64,Math.max(0,m1),hot,seed,lt,g);
     if(b===0&&k%3===1){
      pts.put(q,r(.7,2.64),amp*r(.28,.85),hot,seed,g);
      if(k%9===1&&rnd()<.54&&d>.8&&d<4.35)catalogue.push({p:q,d,hot,seed,g});
     }
     last=q;lt=g;
    }
   }
 }
 for(let i=0;i<68700;i++){
  let a=i%9,arm=a<6?i%2:2+i%4;
  const scale=arms[arm][2];
  const core=i%5===1;
  let d=core?.014+pow(rnd(),.74)*1.41:.028+pow(rnd(),.94)*r(3.22,5.42);
  let wide=core?.026+.56*rnd():.01+.35*sq(rnd()),seed=rnd();
  let loc=path(arm,d,n()*(wide+.008)+.11*sin(d*3.52+arm),n()*(.048+.18*d*.29+wide*.74));
  if(i%13===0)loc=scatter(loc,r(.18,1.9));
  let dest=i%3===0?dolphinSample(rnd):null;
  if(dest&&i%21===0)dest=scatter(dest,.115*rnd());
  let b=rnd(),brightness=(.09+.81*pow(b,2))*(core?.63:1.21)*scale*(.77+.41*sin(d*5.1+arm*3.1))*sm(5.61,3.07,d);
  const heat=rnd()<(.61*exp(-d*.77)+.076)||cos(d*7.6+arm*1.4)>.92?r(.68,1.):0;
  pts.put(loc,r(.66,1.42)+1.31*pow(b,7),brightness,heat,seed,.29*d+.031*n()+arm*.2,dest?1:0,dest);
  if(i%17===0)pts.put(loc,r(4.7,29),brightness*r(.052,.19),heat,seed,.19*d+.09*n());
  if(i%984===0&&d>.63)flare(pts,loc,r(3.2,13.),heat,r(.36,.92));
 }
 // Finer network of linked stars at varying depth. Conduction follows each curve.
 for(let i=0;i<catalogue.length;i++){
  const {p,d,hot,seed,g}=catalogue[i];
  let nearest=[];
  for(let j=0;j<catalogue.length;j++){
   const q=catalogue[j].p,l=len(p,q);
   if(l<.91&&l>.16)nearest.push({j,q,l});
  }
  nearest.sort((a,b)=>a.l-b.l);
  if(rnd()<.134)flare(pts,p,r(4.35,17.2),hot,r(.41,1.33),seed);
  else pts.put(p,r(1.31,3.7),r(.27,1.11),hot,seed,seed);
  for(let {q,j,l} of nearest.slice(0,3)){
   if(j<i)continue;
   let last=p;const amp=r(.031,.122),arrow=V(r(-.18,.18),r(-.18,.16),r(-.05,.06));
   for(let k=1;k<=13;k++){
    const f=k/13,v=add(mixV(p,q,f),arrow,sin(f*pi)*l);
    wires.seg(last,v,.7,amp,hot,seed,g+.3*(f-1/13),g+.3*f);
    if(k%5===0)pts.put(v,1.62,amp*1.69,hot,seed,g+.3*f);
    last=v
   }
  }
 }
 // The nucleus is permeable, with no sphere or surface.
 for(let k=0;k<790;k++){
  const p=scatter(V(0,0,0),.02+.72*pow(rnd(),1.36));
  pts.put(p,r(1.48,3.24),r(.19,.94),r(.46,.98),rnd(),rnd());
 }
 for(let k=0;k<6;k++)flare(pts,scatter(V(0,0,0),.18),r(13.6,36.),.84,r(.69,1.41));
 pts.put(V(0,0,0),184,.72,.93,.4,.4);
 pts.put(V(0,0,0),382,.3,.78,.2,.48);
 // Large-scale parallax uses the same language as the close view.
 const worldPoint=p=>V(p[0]*6.525*(1-p[2]),p[1]*3.68*(1-p[2]),11.*p[2]);
 filaments(true,[],{
  spark(p,R,b,k,arm,w,s,seed){flare(cores,worldPoint(p),R*.71,k,b*.93,seed)},
  light(p,R,b,k,seed,u,s,arm){cores.put(worldPoint(p),R,b*1.29,k,seed,u)},
  trail(a,b,g0,g,h,seed,w,u,s,arm){
   outer.put(worldPoint(a),.6,g0,h,seed,w,s);
   outer.put(worldPoint(b),.6,g,h,seed,u,s);
  },
  fog(p,R,b,k,seed,arm){cores.put(worldPoint(p),R,b*.64,k,seed,seed)},
  run(p,g,k,seed,u,s,arm,i){
   cores.put(worldPoint(p),12,g*.63,k,seed,u,-2+.2*s);
   if(i%3===0)cores.put(worldPoint(p),35,g*.29,k,seed,u,-2+.2*s);
  }
 });
 // Distant star-forming regions at different inclinations. The fine debris carries
 // trails past the crop, while the sharpest points stay in the middle plane.
 const other=rng(258383),jitter=()=>other()+other()+other()-1.5;
 function reach(x,y,z,size,roll,flatten,heat,brightness,count,twist){
   const ctr=worldPoint([x,y,z]),axis=cos(roll),up=sin(roll);
   flare(cores,ctr,25*brightness,heat,brightness*.77);
   cores.put(ctr,184,brightness*.038,.117,.8,.2);
   const put=(dx,dy,dz)=>{
    let u=x+(axis*dx-up*dy)/1.78;
    let v=y+(axis*dy+up*dx);
    return worldPoint([u,v,z+dz])
   };
   for(let j=0;j<count;j++){
    const core=j%9===1;
    const f=core?other()**2*.33:other()**1.41;
    const angle=(j%2)*pi+twist*Math.log(.143+f*1.2)+.37+.228*sin(9*f)+jitter()*(.25+other()*.54);
    const dx=size*f*cos(angle),dy=size*f*sin(angle),loosen=.009+size*.11*f;
    const p=put(dx+jitter()*loosen,dy*flatten+loosen*jitter(),dy*.28+jitter()*.008);
    const era=other(),k=other();
    const warm=era<.17+.5*heat&&f<.57?heat:.015;
    const gain=brightness*(.095+.864*k**2)*(.31+.37*sin(21.47*f+2.53)+.21*other()+.21*core)*sm(1.15,.66,f);
    cores.put(p,.73+1.69*k**4,gain,warm,era,.19+f*.87);
    if(j%19===0)cores.put(p,7+other()*28,gain*.105,warm,era,.13+f*.87)
    if(j%163===0&&f>.34)flare(cores,p,4+other()*5,warm,gain*.78)
   }
 }
 reach(-.827,.548,-.064,.446,.436,.34,.43,.874,4060,1.56);
 reach(.834,-.556,-.103,.596,-.33,.243,.628,.875,4910,-1.89);
 reach(.153,.786,-.143,.145,.521,.40,.87,.536,1356,.69);
 reach(-.349,-.752,-.129,.219,-.71,.242,.127,.586,1235,-1.14);
 return [wires.attach(U,scene,1,true),pts.attach(U,scene,1),outer.attach(U,scene,0,true),cores.attach(U,scene,0),dust.attach(U,scene,2)];
}