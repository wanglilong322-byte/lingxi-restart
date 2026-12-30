import * as T from './lib/three.module.js';
import {oceanBackdrop,waterFinish} from './water.js';
import {urbanSky,urbanMix} from './lights.js';
import {skins} from './skins.js';

export const intro=`
uniform float t, life, hero, phase, px, flare, skin, daylight, alphaState, resting, miniature;
uniform vec2 screenPx, pointer, aspect;
uniform vec3 darkC, fogC, deepC, beamC, litC, hotC;
float sat(float a){return clamp(a,0.,1.);}
float sq(float x){return x*x;}
float hash21(vec2 p){vec3 p3=fract(vec3(p.xyx)*vec3(0.1031,.103,.0973));p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
float noise(vec2 x){vec2 p=floor(x),uv=fract(x);uv=uv*uv*(3.-2.*uv);
 return mix(mix(hash21(p),hash21(p+vec2(1,0)),uv.x),mix(hash21(p+vec2(0,1)),hash21(p+vec2(1,1)),uv.x),uv.y);}
float clouds(vec2 a){
 mat2 R=mat2(.82,-.57,.57,.82);
 float v=noise(a)*.5;a=2.07*R*a+4.62;v+=.25*noise(a);a=2.19*R*a-8.17;
 return v+.125*noise(a)+.0625*noise(4.23*R*a);
}
float gauss(float u){return exp(-u*u);}
vec3 pigment(float v,float heat){
 vec3 d=mix(deepC,beamC,sat(v*1.35));d=mix(d,litC,smoothstep(.58,1.35,v));
 d=mix(d,mix(hotC,vec3(1.,.92,.82),.64*smoothstep(1.7,2.5,v)),sat(heat));
 return mix(d,vec3(.99,.94,.94)-d*.83,daylight);
}
`;

export const plane=`varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const field=`
varying vec2 v;
float star(vec2 st,float factor, float rad){
 st=st*factor;
 vec2 cell=floor(st);vec2 q=fract(st)-.5;float h=hash21(cell);
 q-=(vec2(hash21(cell+1.9),hash21(cell-1.9))-.5)*.78;
 float b=mix(.033,.0017,h)*rad, d=length(q);
 return (.18*gauss(d/(b*2.9))+gauss(d/b))*step(.63,h)*(.42+.58*sq(sin(h*112.+t*.46)));
}
void main(){
 vec2 q=(v-.5)*aspect;q.y-=.024;vec2 f=q+pointer*vec2(.013,.009);
 float d=length(q), a=t*.017;
 vec2 p=vec2(f.x*1.1,f.y*1.27);float y=f.y;
 float dist=length(f*vec2(.84,1.37));float core=exp(-3.*dist*dist);
 float mist=clouds(p*3.32+vec2(a*.6,7.2));float scatter=clouds(p*6.+mist*2.+vec2(15.,a));
 float threads=abs(scatter-.39);
 float spray=clouds(p*11.-scatter+vec2(-a*.2,7.));
 float band=.58*mist+.42*scatter;
 float lane=y-.128*sin(f.x*3.72+.9)-.16*(band-.5);
 vec3 c=darkC;
 c=mix(c,fogC,sat(core*(.15+.49*band)+gauss(lane/.22)*.08));
 float vapour=gauss((lane+.082)/.184)*pow(max(0.,scatter*1.26),2.6);
 float dust=gauss((lane+.065)/.174)*gauss(threads*.15/.012)*spray;
 vec3 tint=deepC;
 float high=0.,rim=0.,chroma=0.;
 float low=y+.50;
 if(skin<.5||abs(skin-7.)<.1){
  float wavefield=gauss((f.y-.21*f.x+.05*sin(f.x*6.+a))/.164);
  high=.014+.048*mist*wavefield+.022*gauss((f.y-.32)/.34);
  if(skin>6.5){high*=.36;tint=mix(deepC,vec3(.39,.28,.19),.45);}
 }else if(skin<1.5){
  float n=clouds(vec2(f.x-f.y*.38,f.y+f.x*.31)*4.+2.*band+a);
  float neb=gauss((f.y+.12-f.x*.32+.22*(n-.5))/.18);
  high=pow(max(n,.0),2.8)*neb*.85;
  tint=mix(deepC,vec3(.78,.14,.49),sat(n-.04+f.x*.65));chroma=gauss((n-.56)*9.)*neb*.09;
 }else if(skin<2.5){
  float r=length(f-vec2(.02,.012));
  float an=atan(f.y-.012,f.x-.02);float gran=noise(vec2(an*17.,t*.12));
  high=.35*gauss((r-.304)/.026)*(.4+gran)+.11*gauss((r-.31)/.11)+.51*gauss((r-.302)/.0017);
  rim=gauss((an-.78)/.37)*gauss((r-.302)/.013);
  high*=alphaState;rim*=alphaState;vapour*=.38;
 }else if(skin<3.5){
  float m=clouds(vec2(f.x*3.+.5*sin(y*4.+t*.23),t*.04))+sin(f.x*10.+a)*.15;
  float curv=f.y-.47*m+.1;
  high=(.08*gauss(curv/.24)+.24*gauss(curv/.059))*noise(vec2(f.x*89.-y*21.,a))+.06*gauss(curv/.13);
  tint=mix(beamC,vec3(.30,.46,.82),smoothstep(.05,.43,y));
 }else if(skin<4.5){
  high=.32*gauss((y-.27+f.x*.16)/.24)*band;
 }else if(skin<5.5){
  float smoke=clouds(vec2(f.x*7.,y*3.-t*.07)+mist);
  high=.17*gauss((y+.2)/.28)*smoke+gauss((y+.36)/.12)*.13*band;
  tint=mix(deepC,vec3(1.,.44,.1),sat(smoke-.1-y));chroma=gauss((smoke-.57)*9.)*gauss(lane/.13)*.075;
 }else{
  high=.15*gauss((d-.33)/.036)*scatter+.16*gauss((y-.55+f.x*.29)/.31)*mist;vapour*=.15;
 }
 if(daylight>.5){
  c=mix(c,vec3(.015),sat(.055+.09*mist+.28*y));
  c+=.068*vapour-vec3(.4,.18,.14)*high*.28+beamC*dust*.029;
 }else{
  c+=tint*(high+.175*vapour)+beamC*(.031*dust+.21*high*mist+.044*core*spray)+hotC*(.26*rim+chroma);
  c+=deepC*.045*gauss(d/.178);
 }
 float specks=star(f+1.,243.,1.6)*.45+star(f+.89,84.,1.45)*.58+star(f-7.,35.,.75)*.48;
 c+=mix(litC*.53,vec3(-.16),daylight)*specks;
 float vignette=smoothstep(.12,1.04,length(q*vec2(.96,1.4)));
 c=mix(c,darkC*.66,.71*vignette*(1.-daylight));
 c=mix(c,darkC,.56*smoothstep(.23,.55,-y));
 // Large nebular lobes set behind the moving geometry. Their crest and dust use the same
 // asymmetric paths as the constellations. The nucleus is not an endpoint of either passage.
 if(alphaState>.006 && miniature<.5){
   vec2 p2=(v-.5)*2.;
   p2+=pointer*.009;
   vec2 u=vec2(p2.x*1.72,p2.y);
   float a=clouds(vec2(u.x*1.15,u.y*2.7)+vec2(1.592,t*.006));
   float n=clouds(u*3.32+vec2(t*.008,4.27)+a*1.66);
   float h=clouds(u*9.73+vec2(18.7,3.04)-a*.84-n*2.05);
   float grain=noise(64.*u+vec2(h,n)*3.1);
   float grit=noise(178.*u+vec2(h,n)*4.29);
   float g=(n-.465)*.225+(h-.47)*.147+(a-.476)*.25;
   float ax=p2.x,ay=p2.y+g;
   float ribbon=.566+.105*sin(ax*7.26+.05)+.068*cos(ax*12.2+.9)-.139*ax;
   float outer=ay-ribbon;
   float ridge=ay+.641-.104*cos(ax*8.9+1.8)-.261*(ax-.392);
   float g1=.87*gauss(outer/.176)*gauss((ax+.744)/.525)+.59*gauss(ridge/.28)*gauss((ax-.762)/.465);
   float g2=.88*gauss((ay-.13-.372*ax-.126*cos(ax*3.92))/.319);
   float g3=gauss((ay+.307+.488*ax+.212*sin(ax*4.56+.34))/.118);
   float clusters=gauss(length((p2-vec2(-.793,.513))*vec2(4.1,3.3)))+gauss(length((p2-vec2(.862,-.587))*vec2(3.57,4.4)));
   float cracks=gauss((h-.426+.047*n)/.031)*(.34+.66*grain);
   float cloud=pow(max(.001,.704*a+.8*n+1.09*h+.26*grain),3.12);
   float flow=(.33*g1+.076*g2+.13*g3+.086*clusters)*(.28+.48*cloud);
   float starDust=(.75*g1+.38*g2+.43*g3)*(.12*pow(n,3.1)+.046*cracks+.43*pow(grit,7.1)*h);
   float edge=(1.-smoothstep(.797,1.21,abs(p2.y)))*(1.-.34*smoothstep(.73,1.119,abs(p2.x)));
   vec3 ion=mix(deepC,mix(beamC,litC,.16),.24);
   vec3 dust=mix(mix(litC,beamC,.44),hotC,smoothstep(.55,.84,a)*g1*.72);
   vec3 flowColour=ion*flow*.64+dust*starDust*.62+mix(hotC,ion,.64)*.047*clusters;
   float openSky=1.-.97*gauss(length(u)/.373);
   float screenLight=edge*openSky*alphaState*(1.-.64*life);
   if(daylight>.5){c+=screenLight*flowColour*.143;}
   else {c+=flowColour*screenLight*.466;}
 }
 c+=(hash21(gl_FragCoord.xy+1.4)-.5)*.012;
 gl_FragColor=vec4(c,1.);
}`;
const blur=`
uniform sampler2D src;
uniform vec2 off;
varying vec2 v;
void main(){
 vec3 x=texture2D(src,v).rgb*.19648255;
 x+=.29690696*(texture2D(src,v+off*1.4117647).rgb+texture2D(src,v-off*1.4117647).rgb);
 x+=.0944704*(texture2D(src,v+off*3.29411765).rgb+texture2D(src,v-off*3.29411765).rgb);
 x+=.01038136*(texture2D(src,v+off*5.17647).rgb+texture2D(src,v-off*5.17647).rgb);
 gl_FragColor=vec4(x,1.);
}`;
const mixWorld=`
uniform sampler2D base,area,soft;
varying vec2 v;
void main(){
 vec3 crisp=texture2D(base,v).rgb;
 vec3 near=texture2D(area,v).rgb;
 vec3 far=texture2D(soft,v).rgb;
 vec3 light=crisp+near*.37+far*.42;
 float value=max(light.r,max(light.g,light.b));
 vec3 outC=light/(1.+max(0.,value-.79)*.78);
 outC=mix(outC,vec3(.987,.996,1.),smoothstep(1.28,4.7,value)*.85);
 if(daylight>.5){vec3 tone=crisp+near*.09+far*.048;outC=vec3(1.)-tone/(1.+2.25*max(.0,max(tone.r,max(tone.g,tone.b))-.46));}
 gl_FragColor=vec4(outC,1.);
}`;
export function makeWorld(canvas,mini=false,wet=false){
 const r=new T.WebGLRenderer({canvas,alpha:mini,antialias:mini,stencil:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});
 r.setClearColor(0,0); r.autoClear=false;
 const scene=new T.Scene(), cam=new T.PerspectiveCamera(37,1,.1,70);cam.position.set(0,0,11);
 const U={};for(const k of 't life hero phase px flare skin daylight alphaState resting miniature dive bank displace drawer'.split(' '))U[k]={value:0};
 for(const k of ['screenPx','pointer','aspect'])U[k]={value:new T.Vector2()};
 for(const k of ['darkC','fogC','deepC','beamC','litC','hotC'])U[k]={value:new T.Vector3()};
 const skin=(id)=>{let p=skins[id];U.skin.value=id;U.daylight.value=+p.light;
 ['bg','fog','deep','beam','lit','hot'].forEach((a,i)=>{let v=p[a].match(/../g).map(x=>parseInt(x,16)/255);
 if(p.light&&i<2)v=v.map(x=>1-x);
 U[['darkC','fogC','deepC','beamC','litC','hotC'][i]].value.set(...v)});
 };
 skin(0);U.alphaState.value=1;U.miniature.value=+mini;
 const half=r.extensions.has('EXT_color_buffer_float')&&r.extensions.has('OES_texture_float_linear');
 const target=(depthBuffer=false)=>new T.WebGLRenderTarget(4,4,{depthBuffer,type:half?T.HalfFloatType:T.UnsignedByteType,format:T.RGBAFormat});
 const base=target(true),a=target(),b=target(),c=target(),d=target();
 const pCam=new T.Camera(),planeGeo=new T.PlaneGeometry(2,2);
 const quad=(fragmentShader,extra={})=>{
  const m=new T.Mesh(planeGeo,new T.ShaderMaterial({vertexShader:plane,fragmentShader:intro+fragmentShader,uniforms:{...U,...extra},depthTest:false,depthWrite:false,blending:T.NoBlending}));
  m.frustumCulled=false;return m};
 const sky=quad(wet===2?urbanSky:wet?oceanBackdrop:field),bl=quad(blur,{src:{value:null},off:{value:new T.Vector2()}}),mix=quad(wet===2?urbanMix:wet?waterFinish:mixWorld,{base:{value:base.texture},area:{value:b.texture},soft:{value:d.texture}});
 let prev='';function size(w,h,dpr=1,exact=false){
  if(w<=0||h<=0)return;if(prev===[w,h,dpr,exact].join())return;prev=[w,h,dpr,exact].join();
  const W=Math.floor(w*dpr),H=Math.floor(h*dpr);
  r.setSize(W,H,false);U.screenPx.value.set(W,H);U.px.value=H/900;U.aspect.value.set(w/h,1);
  cam.aspect=w/h;
  cam.position.z=mini?9.15:11*Math.max(1,1.15/(w/h));
  cam.updateProjectionMatrix();
  if(!mini){
   base.setSize(W,H);a.setSize(Math.ceil(W/2),Math.ceil(H/2));b.setSize(a.width,a.height);
   c.setSize(Math.ceil(W/5),Math.ceil(H/5));d.setSize(c.width,c.height);
  }
 }
 const blurPass=(input,dest,dx,dy)=>{const u=bl.material.uniforms;
  u.src.value=input.texture;u.off.value.set(dx/dest.width,dy/dest.height);
  r.setRenderTarget(dest);r.render(bl,pCam)};
 function draw(){
  if(mini){r.setRenderTarget(null);r.clear();r.render(scene,cam);return}
  r.setRenderTarget(base);r.clear();r.render(sky,pCam);r.render(scene,cam);
  blurPass(base,a,1,0);blurPass(a,b,0,1);
  blurPass(b,c,1.85,0);blurPass(c,d,0,1.85);
  r.setRenderTarget(null);r.render(mix,pCam);
 }
 function dispose(){for(const x of [base,a,b,c,d,planeGeo,sky.material,bl.material,mix.material])x.dispose();scene.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material)o.material.dispose()});r.dispose();r.forceContextLoss()}
 return {r,scene,cam,U,skin,size,draw,dispose,half};
}