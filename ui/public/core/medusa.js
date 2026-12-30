// A living moon jelly. All surfaces share one contraction cycle; the skirt and strands
// are driven by progressively older phases so the wake continues after a contraction.
import * as T from './lib/three.module.js';
import {intro} from './world.js';
import {rng} from './current.js';
const pi=Math.PI;
const skin=`
uniform vec3 ivory,opal,heart;
uniform float presence,attention,origin,form,finish,floral,breath;
varying vec2 st;
varying vec3 at,view,part;
varying float ring,theta,beat;
const float TAU=6.28318530718;
const float PI=3.14159265359;
float cycle(float ph){return sin(ph-.47*sin(ph)+.14*sin(ph*2.));}
float pump(float delay){return cycle(t*(1.64+.106*sin(origin))+origin*2.3-delay);}
float rim(float a){return .037*cos(12.*a+.9)+.017*sin(24.*a+origin*.5)+.007*cos(36.*a+.4*sin(4.*a));}
float bend(float a){return .022*sin(4.*a+.3*origin)+.018*sin(7.*a-origin)+.016*sin(2.*a+t*.41);}
vec3 axis(float r,float a,float h){return vec3(r*cos(a),h,r*sin(a));}
vec3 bell(float u,float a){
 float k=pump(.225*u);
 float g=sin((1.571+.079+.079*k)*u);
 float opening=1.+.084*k+.025*finish;
 float d=.73*rim(a);
 float r=g*(opening-.024*cos(4.*a+origin)*g+.01*sin(8.*a+g*3.+t*.47)*g);
 r+=pow(u,5.)*(.34*d+bend(a));
 float h=(.749+form*.105-.043*k)*cos((1.60+.051*k)*u)+.051;
 h+=d*pow(u,3.)+bend(a)*u*u+.035*k;
 h+=.008*sin(12.*a+1.5*u)*u*u*u;
 return axis(r,a,h);
}
`;
const domeV=skin+`
void main(){
 st=uv;theta=uv.x*TAU;float u=uv.y;float a=theta;
 vec3 p=bell(u,a);
 // The exumbrella and the smaller, highly scalloped inner skirt.
 if(floral>.5){
  float g=sin(1.59*u);
  p.xz*=.906+.046*u*u;
  p.y*=.735;p.y-=.07;
  p.y+=pow(u,6.)*(.042*cos(24.*a+origin)-.019+.016*sin(48.*a));
 }
 at=p;
 vec4 wp=modelViewMatrix*vec4(p,1.);
 view=wp.xyz;
 gl_Position=projectionMatrix*wp;
}
`;
const domeF=skin+`
float stripe(float dz,float width,float fw){float a=width+fw;return exp(-dz*dz/(a*a))*width/a;}
float fold(float phase,float n){return abs(fract(phase*n+.5)-.5);}
void main(){
 vec3 norm=normalize(cross(dFdx(view),dFdy(view)));
 vec3 I=normalize(-view);
 float facing=clamp(abs(dot(norm,I)),0.,1.);
 float edge=1.-facing;
 float u=st.y,a=theta;
 float x=st.x;
 float m=sin(1.55*u);
 float aa=max(.00002,fwidth(u)*.64);
 float fx=min(.068,fwidth(x));
 float grass=noise(vec2(st.x*241.+.16*t,u*41.));
 float w=sin(a*12.+origin+sin(u*6.)*.25);
 float sinuate=sin(a*28.+u*11.+origin);
 float trough=.914+.018*w+.006*sinuate;
 float capillary=x+.004*sin(5.1*u+a*8.+origin)+.0027*sin(12.*u+a*4.+.52*t);
 float veins=stripe(fold(capillary,16.),.022,fx*17.)*smoothstep(.16,.84,u);
 float hairs=stripe(fold(capillary+.0013*sin(46.*u+a*24.+t*.67),56.),.016,fx*53.);
 float hair=smoothstep(.08,.6,u)*(.5+.5*grass)*hairs;
 float paper=noise(vec2(76.*x+u*2.,19.*u))*.48+noise(vec2(183.*x+u*3.,9.*u))*.52;
 float lobes=pow(.5+.5*cos(12.*a+1.25*cos(6.*u)),4.);
 float dust=hash21(floor(st*vec2(1050.,358.)));
 float flecks=pow(dust,28.)*.44;
 float pores=noise(vec2(430.*capillary,99.*u+1.6*sin(24.*a)));
 float dots=smoothstep(.85,.986,pores)*.39*(1.-smoothstep(.004,.018,fx));
 vec3 lace=mix(opal,ivory,.38+.37*cos(a*4.+u*3.27+t*.32));
 vec3 mineral=mix(opal,heart,.22+.22*sin(a*3.+u+t*.61));
 float rim1=stripe(u-.992,.0042,aa);
 float rim2=stripe(u-trough,.0056,aa);
 float rim3=stripe(u-.965-.012*sin(24.*a+origin),.0028,aa);
 float flex=pow(.51+.49*sin(16.*a+u*4.+t*.47),5.);
 float filigree=smoothstep(.80,.955,u)*(.27+flex*.83+paper*.49+grass*.31);
 float fr=pow(edge,2.55);
 float shine=pow(edge,10.);
 float hit=pow(max(0.,dot(reflect(-I,norm),normalize(vec3(-.33,.77,.53)))),36.);
 float sheet=.058+.113*fr+.014*paper+.035*w*w+.023*lobes;
 float lap=pow(.5+.5*sin(a*8.+u*21.+t*.87+origin),7.)*smoothstep(.47,.99,u)*.057;
 float aura=(1.-smoothstep(.0,.82,u))*.052;
 float rimLight=.83*rim1+.38*rim2+.112*rim3+filigree*.095;
 vec3 light;
 float opacity;
 if(floral<.5){
  light=opal*(sheet+.035*grass+.026*pores+.07*lap)+lace*(.147*fr+.135*veins+.145*hair+.075*flex*m+.068*grass*fr);
  light+=ivory*(.32*shine+.055*fr+.23*hit+.052*lobes*m+.22*flecks+dots*.81+rimLight*(.69+.3*paper));
  float veinEdge=stripe(fold(x+.0015*sin(a*12.+u*6.5+t*.63),12.),.014,fx*12.);
  float jewels=noise(vec2(st.x*349.,st.y*105.)+sin(vec2(322.*x,88.*u))*.1);
  float glimmer=pow(smoothstep(.68,.974,jewels),3.)*(.25+.98*pow(.5+.5*cos(a*7.+origin+t*.88),3.))*sat(1.-fx*81.)*smoothstep(.04,.23,u);
  light+=heart*(aura+.029*veins+.021*hair);
  light+=ivory*(glimmer*.46+veinEdge*.104*smoothstep(.18,.92,u));
  float groove=stripe(u-(.947+.013*cos(12.*a+sin(u*17.))),.013,aa);
  light+=opal*rim1*.318+(ivory*.34+opal*.66)*groove*.138;
  float glow=pow(smoothstep(.77,.973,u),1.7)*(.44+.56*pow(.5+.5*sin(a*24.-1.2*t),3.));
  light+=opal*glow*.22+ivory*.13*glow;
  float corona=pow(.51+.49*cos(92.*capillary*TAU),4.)*smoothstep(.13,1.,u);
  light+=ivory*corona*.064*smoothstep(.47,.87,grass);
  light=mix(light,light*vec3(1.16,.81,1.084),.55+.43*sin(4.*a+2.*u+t*.92));
  opacity=.074+.045*edge+.026*rim1;
 }else{
  light=mineral*(.032+.043*edge+.064*lobes+.071*veins+.15*hair);
  light+=lace*(.051*fr+rimLight*(.51+.64*flex)+.036*filigree+lap);
  opacity=.038;
 }
 light*=.92+.16*attention+.045*sin(t*1.59+origin);
 gl_FragColor=vec4(light*presence,opacity*presence);
}
`;
// Four gastrovascular rings arranged around a smaller translucent stomach.
const petalV=skin+`
void main(){
 st=uv;part=position;
 float rot=position.x*1.570796+origin*.326+sin(t*.36+origin)*.13;
 float a=TAU*uv.x;float b=TAU*uv.y;
 float z=.77+.078*pump(.33)+.115*cos(origin*2.3)+.052*sin(origin*11.+position.x*4.);
 float width=.037+.016*cos(a*3.+sin(t*.7+origin))+.006*sin(a*8.+.5*t);
 float irregular=.86+sin(7.*a+t*.32)*.035+.146*cos(a*3.+position.x+.13*t);
 float bud=.177+.128*cos(a)+cos(a)*width*cos(b)+.037*sin(2.*a);
 vec3 p=vec3(bud*z,.187+width*sin(b)+.041*cos(a+.67)+.018*cos(origin+t+a*2.),(.118+width*cos(b))*sin(a)*z*irregular);
 p.y+=.018*pump(.2)+.016*sin(7.*a+t);
 p.xz=mat2(cos(rot),sin(rot),-sin(rot),cos(rot))*p.xz;
 p.y+=(.205+.16*cos(origin))*p.z;
 vec4 q=modelViewMatrix*vec4(p,1.);view=q.xyz;gl_Position=projectionMatrix*q;
}
`;
const petalF=skin+`
void main(){
 vec3 N=normalize(cross(dFdx(view),dFdy(view)));
 float e=1.-abs(dot(N,normalize(view)));
 float l=.5+.5*cos(st.x*116.+.76*sin(st.y*TAU*2.));
 float fade=1.-smoothstep(.28,.49,abs(st.x-.5));
 float a=.56+.44*sin(origin*3.);
 float density=(.37+.63*pow(sin(st.x*PI),2.))*(.79+.21*cos(st.x*19.+origin+part.x));
 vec3 c=mix(heart,ivory,.07+.23*abs(N.y)+.11*pow(e,2.))*vec3(1.19,.98,.89);
 float lit=(.132+.104*l+.056*e+.08*e*e+.04*attention)*density;
 gl_FragColor=vec4(presence*c*lit*(.63+.59*a),.045*presence*density);
}
`;
// Local additive excitation, present only while observing a live hotspot.
// After the first bend of the dolly, the approved close-up shader is untouched.
const exciteF=skin+`
uniform float coreLight;
void main(){
 float density=(.37+.63*pow(sin(st.x*PI),2.))*(.79+.21*cos(st.x*19.+origin+part.x));
 float flicker=.5+.5*cos(st.x*116.+.76*sin(st.y*TAU*2.));
 float pulse=coreLight*(.91+.09*cos(t*2.67+origin));
 gl_FragColor=vec4(presence*mix(heart,ivory,.5)*pulse*(.049+.036*flicker)*density,0.);
}
`;
// A shared strip represents either a thin marginal tentacle or a ruffled oral arm.
const trainV=skin+`
attribute vec4 traits;
vec3 trace(float s,float a, float seed){
 float r=position.y;
 float q=origin;
 float l=traits.x;
 float outer=traits.w;
 float phase=1.12*t-6.12*s+q;
 float flap=pump(2.4*s*l+.52);
 float radius=outer>.5?.954*(1.+.084*flap):.104+.121*seed;
 

 float f=smoothstep(0.,.43,s);
 float a2=a+.19*sin(phase*.57+seed*5.)*s+.078*sin(13.*s+q)*f;
 radius*=(1.-s*(.35+.21*seed));
 if(outer<.5)radius+=.049*sin(phase+seed*6.3)+.093*sin(7.*s);
 float height=outer>.5?.047+rim(a)*.95+bend(a):.282;
 height-=l*s*(.98+.03*cos(seed*45.+s*5.+q)+.021*flap);
 vec3 p=axis(radius,a2,height);
 // Water drag bends the entire train first, and each thread separately after.
 p.x+=s*(.62*sin(.72*q+.28*t)+.54*cos(q*.38+2.5*s-t*.63)+.17*sin(phase)+.29*sin(2.6*q+.1*t));
 p.z+=s*(.41*cos(q+t*.31+s)+.13*sin(q+4.*s-t*.57));
 p.xz+=min(1.,s*6.)*(.021+.057*s)*vec2(sin(a*5.+s*13.-t+seed*2.),cos(a*4.-.73*t+s*9.+q));
 p.xz+=.011*vec2(cos(19.*s+seed*14.-t),sin(phase*1.42+a))*s;
 if(outer<.5){
  float fr=smoothstep(.0,.21,s)*(1.-smoothstep(.66,1.,s));
  float ang=a+s*6.4+phase*.24+.28*sin(19.*s+seed*13.+q);
  float rr=r*(.076+.032*sin(14.*s+q))*(.37+fr);
  float crinkle=.049*(.56+fr)*pow(abs(r),1.5)*sin(46.*s+seed*54.+q+.57*t+1.53*sin(81.*s)+r*.81);
  p+=axis(rr,ang,.21*crinkle)+axis(crinkle,ang+1.57,.06*r*(.22+fr));
 }
 return p;
}
void main(){
 st=uv;part=vec3(traits.y,traits.z,traits.w);
 float s=uv.x;float a=position.x;
 vec3 p=trace(s,a,traits.y);
 vec4 wd=modelViewMatrix*vec4(p,1.);
 view=wd.xyz;
 float strand=traits.z;
 if(traits.w>.5){
   vec3 q=trace(s+.006,a,traits.y);
   vec2 dir=normalize((mat3(modelViewMatrix)*(q-p)).xy+vec2(1.e-7));
   vec2 right=vec2(dir.y,-dir.x);
   float width=mix(.00265,.0061,strand)*(.96-.69*s);
   float scale=length(modelViewMatrix[0].xyz);
   float pixel=-wd.z/(screenPx.y*projectionMatrix[1].y*.5);
   float ray=scale*width;
   ring=min(1.,ray/max(pixel,.0001));
   wd.xy+=right*position.y*max(ray*1.75,pixel*1.22);
 }else ring=1.;
 gl_Position=projectionMatrix*wd;
}
`;
const trainF=skin+`
void main(){
 float s=st.x;
 float r=st.y;
 float seed=part.x;float hot=part.y;
 float a=sin(seed*34.13)*.5+.5;
 vec3 tint=mix(opal,heart,.22+.63*a);
 float strength=1.-smoothstep(.53,1.,s);
 vec3 col;
 if(part.z>.5){
  float line=exp(-r*r*3.55);
  float silk=.132+.141*hot+.039*sin(t*1.3+s*34.+13.*seed);
  float signal=pow(.5+.5*sin(12.*s-2.2*t+34.*seed),29.)*(.085+.23*attention);
  col=mix(tint,ivory,.35+.31*hot)*line*(silk+signal)*pow(max(.022,ring),.72);
  col*=1.-.37*s;
 }else{
  float fr=1.-abs(dot(normalize(cross(dFdx(view),dFdy(view))),normalize(view)));
  float picot=pow(abs(r),4.);
  float pattern=.59+.41*sin(s*97.+t*.45+seed*17.+r*.85);
  float braid=.5+.5*sin(r*28.+s*16.+seed*7.+cos(s*23.+t*.8));
  col=mix(tint,ivory,picot*.42)*(.024+.056*pow(fr,1.73)+.055*picot+.038*pattern*picot+.013*braid);
  col*=.84-.39*s;
 }
 gl_FragColor=vec4(col*presence*strength*(.96+.22*attention),.017*presence*strength);
}
`;

function makeSheet(m,n,count,write){
 const vertices=[],tex=[],Ix=[],meta=[];
 for(let i=0;i<count;i++){
  const push=write(i),j=vertices.length/3;
  for(let a=0;a<=m;a++)for(let b=0;b<=n;b++){
   const u=a/m,v=b/n;push(u,v,vertices,tex,meta);
   if(a===m||b===n)continue;
   const l=j+a*(n+1)+b;
   Ix.push(l,l+n+1,l+1,l+1,l+n+1,l+n+2);
  }
 }
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));g.setAttribute('uv',new T.Float32BufferAttribute(tex,2));
 if(meta.length)g.setAttribute('traits',new T.Float32BufferAttribute(meta,4));g.setIndex(Ix);return g;
}
function topology(detail,seed){
 const r=rng(5801+seed*227);
 const small=detail<1,rich=detail===2;
 const disk=makeSheet(rich?210:small?64:152,rich?52:small?15:36,1,()=>(u,v,p,s)=>{p.push(u,v,0);s.push(u,v)});
 const bloom=makeSheet(small?22:60,small?5:14,4,i=>(u,v,p,s)=>{p.push(i,0,0);s.push(u,v)});
 const N=small?18:rich?49:38;
 const thread=makeSheet(small?33:rich?100:74,1,N,i=>{
  const a=2*pi*(i+r()*.6)/N,L=1.07+r()*1.43+(i%6===1?.37:0),q=r(),h=r();
  return(u,v,p,s,g)=>{p.push(a,2*v-1,0);s.push(u,2*v-1);g.push(L,q,h,1)}
 });
 const plumes=makeSheet(small?45:132,small?3:11,4,i=>{
  const a=i*pi/2+.75,L=.96+r()*.74,q=r();
  return (u,v,p,s,g)=>{p.push(a,2*v-1,0);s.push(u,v*2-1);g.push(L,q,1,0)}
 });
 return {disk,bloom,thread,plumes};
}
export const breeds=[
 ['bfffff','1cbbfe','ff958c'],
 ['f5d2ff','9e4ada','ff9bce'],
 ['ffdfdb','ff458f','ffbf7e'],
 ['cdffef','39cdd4','ffd7b6'],
 ['e2deff','696cfd','ffa296'],
 ['ffdfc9','e67388','ffba7c']
];
function color(h){return new T.Vector3(...h.match(/../g).map(c=>parseInt(c,16)/255))}
export function moon(w,i,breed=0,detail=1){
 const {scene,U}=w,g=topology(detail,i),group=new T.Group();
 scene.add(group);
 const uniforms={...U,ivory:{value:new T.Vector3()},opal:{value:new T.Vector3()},heart:{value:new T.Vector3()},presence:{value:1},origin:{value:1.01+i*3.53},form:{value:Math.cos(i*7.715+1.3)},floral:{value:0},attention:{value:0},coreLight:{value:0},finish:{value:0}};
 function palette(which){
  const b=breeds[which%breeds.length];['ivory','opal','heart'].forEach((q,j)=>uniforms[q].value.copy(color(b[j])));
 }
 palette(breed);
 const layer=(geo,V,F,order,copy={})=>{
  const material=new T.ShaderMaterial({uniforms:{...uniforms,...copy},vertexShader:intro+V,fragmentShader:intro+F,depthWrite:false,depthTest:false,transparent:true,
   premultipliedAlpha:true,blending:T.NormalBlending,side:T.DoubleSide,forceSinglePass:true});
  material.forceSinglePass=true;
  const object=new T.Mesh(geo,material);object.frustumCulled=false;object.renderOrder=order;
  group.add(object);return object
 };
 layer(g.thread,trainV,trainF,1);layer(g.plumes,trainV,trainF,2);
 layer(g.bloom,petalV,petalF,3);
 const tracer=detail?layer(g.bloom,petalV,exciteF,3.5):null;
 if(tracer)tracer.visible=false;
 function lightCore(energy){
   if(tracer)tracer.visible=energy>.001;
   uniforms.coreLight.value=energy
 }
 layer(g.disk,domeV,domeF,4,{floral:{value:1}});
 layer(g.disk,domeV,domeF,5);
 // Track the same moving centre used by the four internal petals in petalV.
 // World-space anchor is shared by the hotspot, the tracer and the dolly.
 const localHeart=new T.Vector3();
 function core(seconds){
   const seed=uniforms.origin.value,phase=seconds*(1.64+.106*Math.sin(seed))+seed*2.3-.2;
   const beat=Math.sin(phase-.47*Math.sin(phase)+.14*Math.sin(2*phase));
   return localHeart.set(0,.187+.018*beat,0).multiply(group.scale).applyQuaternion(group.quaternion).add(group.position)
 }
 return {group,uniforms,palette,core,lightCore,show(x,y,z,r,a,b,k,opacity,focus=0,attn=0){
   group.visible=opacity>.002;if(!group.visible)return;
   group.position.set(x,y,z);group.scale.setScalar(r);group.rotation.set(a,b,k,'YXZ');
   uniforms.presence.value=opacity;uniforms.finish.value=focus;uniforms.attention.value=attn;
 }};
}
