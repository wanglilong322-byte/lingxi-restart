import * as T from './lib/three.module.js';
import {intro} from './world.js';
import {V,pi,tau,add,rng,limit,norm,len,mix,mixV,sm,swimming} from './current.js';
const {sin,cos,abs,sqrt,pow,exp}=Math;
// The image is an open stream: no eyes, silhouettes, triangles or skin.
// The enclosing volume is only a sampling scaffold; individual particles follow different currents.
const positionV=`
attribute vec4 traits;
varying vec3 light;
varying float haze;
`+swimming+`
void main(){
 float k=traits.w;
 vec3 a=position;
 float w=smoothstep(.24+.3*k,.83+.16*k,life);
 float f=a.x*.89+k*31.;
 float near=miniature;
 float release=.3+.7*pow(.5+.5*sin(t*.92+1.13*a.x+2.*a.z),2.);
 a.y+=sin(t*1.1-f)*k*.067*release;
 a.z+=cos(t*.65-f)*k*.045;
 vec3 p=swimmer(a);
 if(near>.5){p=1.526*p+vec3(.20,.12,0.);}
 vec4 mv=modelViewMatrix*vec4(p,1.);
 float g=traits.y;
 float spark=gauss((fract(a.x*.182-.147*t+.16*a.z+.068*k)-.5)*13.);
 float pulse=.38+.61*pow(.5+.5*cos(1.69*t+k*119.),2.)+.67*spark;
 float focus=smoothstep(-1.4,1.27,p.z);
 float vivid=g*w*pulse*(.68+.32*focus);
 light=pigment(.36+.52*focus+.73*spark+.38*k,traits.z)*vivid;
 if(near>.5){
   if(daylight>.5)light=mix(beamC,litC,k)*g;
   else light=mix(light,mix(beamC,litC,k)*g,.61);
   light*=1.55;
 }
 haze=traits.x;
 gl_PointSize=clamp(traits.x*px*11./max(.18,-mv.z)*(1.+.28*spark),1.,142.);
 gl_Position=projectionMatrix*mv;
}
`;
const mistF=`
varying vec3 light;
varying float haze;
void main(){
 vec2 a=gl_PointCoord*2.-1.;float f=dot(a,a);if(f>1.)discard;
 float d=exp(-f*4.3);
 if(haze>13.)d*=.16+.39*exp(-f*14.)+.93*exp(-f*60.);
 gl_FragColor=vec4(light*d, max(light.r,max(light.g,light.b))*d);
}
`;
function strand(R,mini=false){
 const m=(a,b)=>mix(a,b,R()),n=()=>R()+R()+R()-1.5;
 const id=R(),head=id<.142,fin=id>=.142&&id<.20,keel=id>=.20&&id<.249,tail=id>=.249&&id<.323;
 const wide=mini?.52:1;
 let u=R(),q=R(),p=R(),x,y,z,spread=.17;
 if(head){
   x=m(-2.43,-1.49);y=.026+.044*sin(u*3.1);
   z=.018*n();spread=.075+.081*u;
 }else if(fin){
   x=m(-.35,.37)*(1-u)+.415*u+.109*sin(u*pi);
   y=.276+u*.77;z=.02*n();spread=.095+.071*(1.-u);
 }else if(keel){
   x=-.79+.58*u+q*.36*(1-u);
   y=-.10-.83*u-.099*sin(u*pi);
   z=(p<.5?1:-1)*(.28+.67*u);spread=.129;
 }else if(tail){
   x=1.81+.69*u+.24*q;
   z=(p<.5?1:-1)*(.911*u);
   y=-.18+.163*u+.07*cos(q*5.5);spread=.12+.09*u;
 }else{
   let off=q<.3?-.12:.13;
   x=-1.99+4.07*u;
   let s=Math.max(0,sin(pi*pow(u,.641)));
   let k=.31*sin(u*4.4+.21)+.15*sin(u*2.58+.43);
   let rp=s*(.33+.31*(1-u));
   let filament=sin(6.28*u+.16+Math.floor(p*7)*.783);
   y=.071-.181*u+rp*filament*.78+off*k;
   z=rp*cos(6.28*u+.16+Math.floor(p*7)*.783)*.74;
   spread=(.068+(.11+.25*R())*s);
 }
 const fuzzy=R()<.14?1.85:1;
 let d=spread*fuzzy*wide;
 return V(x+n()*d,y+n()*d,z+n()*d);
}
export function dolphinSample(rnd){
 // Independent layout randomness preserves the original field and its nerve network.
 const seed=rnd();rnd();rnd();rnd();
 return strand(rng(Math.floor(seed*4294967296)));
}
export function dolphin({scene,U}){
 const mini=U.miniature.value>0,r=rng(44329);
 const pos=[],traits=[];
 const addDot=(p,w,e,h,k)=>{pos.push(p.x,p.y,p.z);traits.push(w,e,h,k)};
 for(let i=0;i<(mini?4900:13800);i++){
  let p=strand(r,mini),k=r(),heat=r()<(.15+.31*exp(-((p.x+.76)**2)*1.4))?.76+.24*r():0;
  let b=r(),d=exp(-((p.x+1.5)**2)*.49),en=.67+.18*d+.22*k;
  if(!mini&&i%14===1){p.x+=.69*(r()-.48);p.y+=.71*(r()-.45);p.z+=.62*(r()-.5)}
  const strength=mini?(p.x<-1.66?.48:1.25)*r():(.22+.94*k)*en;
  addDot(p,mini?7+r()*15:.66+2.19*pow(b,4),strength,heat,k);
  if(i%47===1&&!mini)addDot(p,9.+29*r(),.36*en,heat,k);
  if(i%111===1&&!mini)addDot(p,1.33+r()*3.6,1.26,.8,k)
 }
 // Long plumes dissolve the tail into the rest of the galaxy.
 if(!mini)for(let k=0;k<23;k++){
  let ph=r()*tau,b=r()-.5;
  for(let j=0;j<185;j++){
   const u=r(),bloom=u*(.19+u*.59),noise=()=>r()+r()-1;
   const p=V(1.23+u*3.1+noise()*.11,-.12+.046*sin(ph+11*u)+u*.66+b*u+bloom*noise(),bloom*noise()+b*.46);
   addDot(p,.69+2.3*r(),.68*sm(0,.31,u)*sm(1,.38,u),k%5===0?.82:0,r())
  }
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('traits',new T.Float32BufferAttribute(traits,4));
 const m=new T.ShaderMaterial({uniforms:U,vertexShader:intro+positionV,fragmentShader:intro+mistF,premultipliedAlpha:true,transparent:true,depthWrite:false,depthTest:false,blending:T.AdditiveBlending});
 const obj=new T.Points(g,m);obj.frustumCulled=false;obj.renderOrder=3.5;scene.add(obj);
 return {sparks:pos.length/3,surfaces:0}
}