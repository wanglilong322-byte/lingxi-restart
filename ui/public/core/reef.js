// Cutaway through a living reef. The formations are in world space and the lens
// passes between them. Branches share a current at their root and yield at the tips.
import * as T from './lib/three.module.js';
import {rng} from './current.js';
import {intro} from './world.js';
const {sin,cos,PI,exp,abs,sqrt,pow,floor}=Math;
const tau=PI*2;
const V=`
attribute vec3 dye;
attribute vec2 frond;
uniform float separation,angle0;
uniform float dive,bank;
varying vec3 wp,shade,view;
varying float factor,fade;
void main(){
 vec3 p=position;
 p.x+=frond.x*(.018*sin(.89*t+6.55*p.x+angle0)+.008*sin(1.6*t+13.*p.y+angle0));
 p.z+=frond.x*(.017*cos(t+4.*p.z+angle0));
 vec4 eye=modelViewMatrix*vec4(p,1.);
 wp=p;shade=dye;view=eye.xyz;factor=frond.y;
 fade=(1.-smoothstep(.038,.574,dive))*(1.-smoothstep(.12,.45,abs(bank)))*smoothstep(1.,5.,-eye.z)*(1.-.57*life);
 gl_Position=projectionMatrix*eye;
}
`;
const F=`
uniform float separation,angle0;
varying vec3 wp,shade,view;
varying float factor,fade;
void main(){
 vec3 N=normalize(cross(dFdx(view),dFdy(view)));
 float diffuse=max(dot(N,vec3(-angle0*.48,.812,.22)),0.);
 vec2 p=(wp.xy+wp.z*.79)*114.;
 float pat=noise(p*.183+vec2(3.1,t*.19));
 float h=noise(p*1.29);
 float a=noise(p*3.87-.41);
 float surface=pow(sat(1.-abs(pat+.18*h-.66)*2.9),3.);
 float speck=hash21(floor(p*9.));
 float grain=(.9+.18*speck+.33*a+.57*h);
 float light=(.42+.49*diffuse+.23*surface)*(.41+.72*pat);
 float depth=smoothstep(-.58,-.155,wp.y);
 float floorL=.035+.9*depth;
 vec3 c=shade*light*grain;
 if(factor>.985){
    c=shade*(.52+.82*max(.04,diffuse)+.23*surface);
 }else if(factor>.48){
   c*=.58+.74*pow(.5+.5*sin((wp.y*317.+wp.z*80.+pat*6.7)),3.);
 }else{
   c+=vec3(.003,.012,.027)*sqrt(abs(N.y));
 }
 c*=floorL;
 c+=vec3(.0,.014,.031)*(.67+.56*depth);
 c=mix(c,vec3(.009,.105,.178),separation*(.49+.24*depth));
 gl_FragColor=vec4(c*fade,fade);
}
`;
function garden(w,side,D,layer,n){
 const r=rng(93821+n*274),swing=()=>2*r()-1;
 const p=[],color=[],f=[],id=[];
 function push(x,y,z,hue,k=1,a=0,b=0){
  p.push(side*x,y,z);color.push(hue[0]*k,hue[1]*k,hue[2]*k);f.push(a,b);
  return p.length/3-1
 }
 function blob(cx,cy,cz,rx,ry,rz,hue,ring,steps,power=.7,k=0){
  const seed=50*r(),phase=swing()*1.4,slant=swing()*.26,round=power<.22;
  for(let i=0;i<=ring;i++){
   const v=i/ring,rad=sin(v*PI),z=cos(v*PI);
   for(let j=0;j<=steps;j++){
    let a=tau*j/steps;
    const n=1.+power*rad*(.25*sin(3*a+seed)*sin(v*7.)+.12*sin(14*v+2*a)+.09*pow(cos(a*8.+phase),3)+.14*swing());
    const x=rx*n*cos(a)*rad;
    const y=ry*n*z+slant*x;
    const b=push(cx+x,cy+y,cz+rz*n*sin(a)*rad,hue,(.43+.93*pow(1.-v,1.17))*(.87+.24*r()),.0,k);
    if(i<ring&&j<steps)id.push(b,b+1,b+steps+1,b+1,b+steps+2,b+steps+1);
   }
  }
 }
 const sandstone=[[.043,.12,.165],[.039,.071,.143],[.042,.142,.157],[.028,.073,.111]];
 const coral=[[.409,.14,.104],[.352,.1,.092],[.061,.32,.311],[.21,.15,.185],[.277,.207,.114]];
 const center=side>0?.295:.372;
 const base=layer?.104:0.;
 const level=x=>Math.max(-.62, -.61+center*exp(-Math.max(0.,x)*5.8)+.016*sin(26*x+side)+base);
 // Blue silhouettes behind the shelf.
 for(let i=0;i<(layer?15:24);i++){
  let xx=r()*.478-.058;
  let ht=level(xx)-r()*.093-(layer?.085:0.);
  let rx=.025+r()*.105;
  blob(xx,ht-.11,-.13*r(),rx,.103+r()*.058,rx*.8,sandstone[floor(r()*4)],10,13,1.38);
 }
 // Tiered plate corals. Irregular rings, partly hidden by neighbouring outcrops.
 for(let i=0;i<(layer?4:16);i++){
  let x=r()*.33-.025,y=level(x)-.031-r()*.059,z=.01+r()*.046;
  const c=coral[floor(r()*coral.length)].map(v=>v*.54);
  let rad=.021+r()*.045;
  for(let j=0;j<5;j++){
   blob(x,y-j*.014,z+j*.011,rad,rad*.163,rad*.813,c,6,14,.66,.61);
   rad*=1.11;x+=r()*.018
  }
 }
 if(!layer){
  for(let i=0;i<62;i++){
   let x=r()*.349+.005,y=level(x)-.024-r()*.077,z=.068+r()*.056;
   let taille=.008+.023*r(),col=coral[floor(r()*coral.length)].map(v=>v*(.44+.36*r()));
   blob(x,y,z,taille,taille*(1.13+r()),taille,col,5,9,.43,.64)
  }
 }
 function shoot(x,y,z,len,a,dd,wid,c,lvl,total,rise,fan){
  const turn=swing()*.42+.022*side;
  let prev=0;
  const dx=sin(a)*len,dy=cos(a)*len,dz=len*dd;
  const endX=x+dx,endY=y+dy,endZ=z+dz;
  for(let n=0;n<4;n++){
   const k=n/3,curv=turn*len*sin(k*PI)*.36,jump=1+.05*sin(k*3.1);
   let ix=x+k*dx+curv*cos(a),iy=y+k*dy-curv*sin(a),iz=z+k*dz;
   const w=wid*(1.-k*(lvl?.39:.9));
   let b=0;
   for(let j=0;j<3;j++){
    let ang=j*2.094395,ox=w*cos(ang);
    b=push(ix+ox*cos(a),iy-ox*sin(a),iz+w*sin(ang),c,(.39+.52*(1.-lvl/total)+.15*k)*(.75+.49*r()),rise+k*.009,.99)
   }
   if(n>0)for(let m=0;m<3;m++){let e=b-m,d=b-(m+1)%3;id.push(e,d,e-3,d,d-3,e-3)}
   prev=b
  }
  if(!lvl){
   if(r()<.56&&!layer){
    const e=.00052+r()*.00119,place=push(endX+e,endY,endZ,c,1.61,rise+.009,1);
    push(endX-e,endY+e,endZ,c,1.25,rise+.009,1);push(endX-e,endY-e,endZ,c,.77,rise+.009,1);id.push(place,place+1,place+2)
   }
   return
  }
  const deviation=fan?.29:.45;
  for(let h=0;h<2;h++){
   let angle=a*.73+(h?1:-1)*(.08+deviation*r())+turn*.52+sin((endX-x)*17.)*.13;
   let variance=.64+r()*.21;
   if(lvl===total&&fan)angle+=h?.16:-.16;
   shoot(endX,endY,endZ,len*variance,angle,dd*.69+swing()*(fan?.16:.53),Math.max(.00032,wid*(.58+r()*.24)),c,lvl-1,total,rise+.009,fan)
  }
 }
 for(let cluster=0;cluster<(layer?3:10);cluster++){
  let x=cluster===0?.041:.008+r()*.196,y=level(x)-.024-r()*.043,z=.06+r()*.10;
  const main=cluster===0||cluster===4;
  const hue=(cluster===0?(side>0?coral[0]:coral[3]):coral[floor(r()*coral.length)]).map(k=>k*(main?.84:.72));
  const n=layer?3:(main?5:4),depth=layer?4:main?7:5;
  for(let q=0;q<n;q++){
   shoot(x+swing()*.01,y,z+r()*.01,(main?.055:.023)*(.63+.61*r()),-.65+q*1.63/n+r()*.19-.08,swing()*.31,main?.005:.003,hue,depth,depth,0,main)
  }
 }
 // Narrow blades with a different phase from the gorgonians.
 if(!layer)for(let i=0;i<89;i++){
  const x=r()*.31-.01,y=level(x)-.05-r()*.08,z=.067+r()*.15;
  const h=.027+r()*.16,delta=.17+swing()*.51,c=[.02+r()*.081,.152+.106*r(),.115+.124*r()];
  const phase=r()*5,w=.003+r()*.008;
  for(let j=0;j<13;j++){
   let u=j/12;
   let px=x+h*delta*u+.014*sin(5*u+phase)*u,py=y+h*u,pz=z+.017*u*cos(2.*u+phase);
   const wid=w*pow(sin(u*PI),.48);
   const b=push(px-wid,py,pz,c,.48+.58*u,u*u*.95,.53);push(px+wid,py,pz-.003,c,.28+.5*u,u*u,.53);
   if(j)id.push(b-2,b-1,b,b,b-1,b+1)
  }
 }
 const geo=new T.BufferGeometry();
 geo.setAttribute('position',new T.Float32BufferAttribute(p,3));
 geo.setAttribute('dye',new T.Float32BufferAttribute(color,3));
 geo.setAttribute('frond',new T.Float32BufferAttribute(f,2));
 geo.setIndex(id);
 const mat=new T.ShaderMaterial({vertexShader:intro+V,fragmentShader:intro+F,uniforms:{...w.U,separation:{value:layer?.31:0},angle0:{value:side}},side:T.DoubleSide,transparent:true,premultipliedAlpha:true,forceSinglePass:true,depthWrite:true,depthTest:true});
 const o=new T.Mesh(geo,mat);o.frustumCulled=false;
 const span=D*.66919;
 o.position.z=11-D;
 o.renderOrder=layer?-6:7;
 o.onBeforeRender=()=>{
  const asp=w.cam.aspect;
  const sm=Math.min(1,asp/.96);
  o.scale.setScalar(span*sm);
  o.position.x=-side*span*(.5*asp+(layer?.075:0.));
  o.position.y=-span*(.5*(1-sm)+(layer?.056:.006));
  o.updateMatrixWorld()
 };
 w.scene.add(o);
}
export function seabed(w){
 for(let i=0;i<4;i++)garden(w,i%2?1:-1,i<2?6.91:14.4,i>=2,i);
}
