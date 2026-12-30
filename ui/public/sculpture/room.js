import wave from './wave.glsl';
import * as T from './lib/three.module.js';
// Loose, off-axis bands are pressure maxima, not paths to follow. Neighbouring
// grains share a phase delay. Each occupies a different plane through the room.
export function resonanceRoom(scene,U){
 const count=201000,geo=new T.BufferGeometry();
 let seed=0x479158d;
 const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const gauss=()=>Math.sqrt(-2*Math.log(.00001+.99999*rand()))*Math.sin(6.2831853*rand());
 const coord=new Float32Array(count*3),grains=new Float32Array(count*4),params=new Float32Array(count*3);
 for(let i=0;i<count;i++){
   const q=rand(),a=rand(),s=rand()*2-1,m=gauss(),n=gauss(),seed0=rand();
   let x,y,z,alpha,c,d;
   if(q<.125){
    x=rand()*22-11;y=(rand()-.5)*13;z=rand()*16-11;
    alpha=.255;c=.46+.34*Math.sin(.30*x)+.28*(seed0-.5);d=0
   }else if(q<.322){
    x=gauss()*5.68;y=gauss()*2.55+.48*Math.sin(.74*x);z=gauss()*2.9-2.;
    alpha=.29;c=.47+.39*Math.sin(x*.39+z*.33)+.21*gauss();d=1
   }else if(q<.858){
    const side=rand()<.5?-1:1;
    x=s*10.9;
    const layer=Math.floor(rand()*4),shift=layer*.47;
    const xx=x*.84-.9;
    let lower=.52*Math.cos(x*.72+1.1)+.72*Math.sin(x*.55+1.83)+.25*Math.cos(x*.32-.5);
    let upper=.47*Math.sin(.84*x-.15)+.72*Math.cos(.474*x+.24);
    y=side>0?1.82+shift+upper+(x*.042):-2.27-shift+lower+.14*x;
    y+=(m*(.060+.53*a*a)+.067*n)+.21*Math.sin(x*1.04+.31*layer);
    z=-3.85+n*1.33+1.85*Math.sin(x*.54)+side*.73;
    c=.39+.31*Math.sin(x*.38+.45*side)+.19*gauss();
    alpha=(.38+.33*Math.min(1,Math.abs(x)*.28))*(.89+.5*Math.cos(x*.61+1.85*side))*(1.57-.23*layer);d=2
   }else{
    const side=rand()>.5?1:-1;
    y=s*6.62;x=side*(6.85-1.27*Math.cos(.85*y-.83*side)+m*(.41+1.22*a))+y*.51;
    z=n*2.+1.53*side*Math.cos(y*.63)-.42;
    c=.47+side*.36+.24*gauss();alpha=.37*(.72+.28*Math.cos(y*.91+side));d=3
   }
   z=Math.max(-14,Math.min(7.1,z));
   x*=1-z/14.25;y*=1-z/14.25;
   coord.set([x,y,z],3*i);grains.set([seed0,Math.max(0,Math.min(1,c)),alpha,d],4*i);
   params.set([rand(),rand(),rand()],3*i)
 }
 geo.setAttribute('position',new T.BufferAttribute(coord,3));
 geo.setAttribute('grains',new T.BufferAttribute(grains,4));geo.setAttribute('phase',new T.BufferAttribute(params,3));
 const uniforms={...U,spaceGain:{value:1}};
 const material=new T.ShaderMaterial({uniforms,transparent:true,depthTest:false,depthWrite:false,blending:T.AdditiveBlending,
 vertexShader:`
 uniform float moment,viewH,aspect,reach,focus,head,spaceGain;
 uniform sampler2D score;
 uniform vec4 hand,cues[3];
 uniform float quiver,winner,density;
 uniform vec3 ages,diameters;
 ${wave}
 attribute vec4 grains;attribute vec3 phase;
 varying vec3 light;varying float rim;
 void main(){
   vec3 p=position;
   float seed=grains.x,k=grains.y,salt=phase.x*6.2831853;
   float distance0=length(p.xy)/(1.-p.z/14.25);
   float beat=(moment-24.69)*1.89;
   float delay=.274*distance0+.21*p.z+phase.y*.51;
   float inhaling=sin(beat-delay+.37),ring=.5+.5*sin(beat*2.-delay*3.+phase.z*.54);
   vec4 tone=texture2D(score,vec2(fract((head+.5-min(114.,8.4*distance0+abs(p.z)*1.5))/192.),phase.x));
   float res=.36*tone.r+.63*tone.g+.38*tone.b+.28*tone.a;
   float acc=.51*inhaling+.40*ring;
   p.xy*=1.-.039*acc+.04*res;
   p+=vec3(sin(salt+beat*.69),cos(beat*.85-salt),sin(beat+salt*1.3))*(.034+phase.y*.066+.15*res);
   p.x*=max(1.,aspect/1.87);
   vec4 v=modelViewMatrix*vec4(p,1.);
   gl_Position=projectionMatrix*v;
   float excitation=0.;
   if(quiver>.0)for(int i=0;i<3;i++){
     if(abs(winner-float(i))>.5)continue;
     vec4 anchor=projectionMatrix*modelViewMatrix*vec4(cues[i].xyz,1.);
     vec2 xy=gl_Position.xy/max(.4,gl_Position.w)-anchor.xy/max(.4,anchor.w);
     vec2 local=xy*vec2(aspect,1.)*viewH/(density*lane(diameters,i));
     if(dot(local,local)>7.)continue;
     vec3 signal=pressure(along(local,float(i)),lane(ages,i)+.081*sin(position.z*.71+salt));
     float softDepth=.42+.52*exp(-.082*abs(position.z));
     excitation+=signal.x*softDepth;
     vec2 offset=local/max(.02,length(local))*.105*signal.y;
     gl_Position.xy+=offset*gl_Position.w*vec2(1./aspect,1.)*density*lane(diameters,i)*softDepth/viewH;
   }
   float depth=max(.093,-v.z);
   float f=min(2.3,14.25/depth);
   float st=seed*seed,bold=smoothstep(.972,.999,seed),lightest=smoothstep(.997,1.,seed);
   vec2 u=gl_Position.xy/max(.03,gl_Position.w);
   float border=smoothstep(.32,1.08,length(u));
   vec2 h=u-hand.xy;h.x*=aspect;
   float touched=hand.z*exp(-17.*dot(h,h));
   float d=viewH/1000.;
   float scatter=step(.931,phase.z)*(.42+.58*border);
   float size=(.83+.97*st+1.28*bold+2.36*lightest)*sqrt(f)*d;
   float fall=1.+.42*border+.12*inhaling+.28*res;
   float dia=size*fall;
   float fog=scatter*(.36+phase.x*phase.x);
   float bound=clamp(dia+fog*d*(5.+11.*phase.y),1.18,25.);
   gl_PointSize=bound;
   float iris=.47+.35*sin(salt+moment*(1.38+.73*phase.y))+.23*ring;
   float pressure=.88+.39*inhaling+.28*ring+1.04*res;
   float flux=(.127+.123*st+.23*phase.y+.44*bold+1.35*lightest)*iris;
   float amp=grains.z*mix(1.,2.05,step(1.9,grains.w)*(1.-step(2.4,grains.w)))*(.54+.98*border)*pressure*(1.+touched*1.35);
   amp*=pow(size/bound,1.72)*smoothstep(.15,2.5,depth)*(.78+.22*smoothstep(.2,1.,f));
   vec3 col=mix(vec3(.105,.47,1.),vec3(.41,.28,.95),smoothstep(.08,.61,k));
   col=mix(col,vec3(1.,.34,.68),smoothstep(.50,.98,k));
   col=mix(col,vec3(.85,.93,1.),.45*bold);
   light=col*amp*flux*spaceGain*(1.+2.1*excitation)*(1.-.29*focus)*(1.-.145*(1.-focus));
   rim=fog;
 }`,
 fragmentShader:`
 varying vec3 light; varying float rim;
 void main(){
  vec2 v=gl_PointCoord*2.-1.;float r=dot(v,v);
  float f=exp2(-5.8*r)+.13*exp2(-3.2*r);
  f=mix(f,.32*exp2(-2.6*r)*(1.-smoothstep(.8,1.,r)),smoothstep(.05,.74,rim));
  gl_FragColor=vec4(f*light,1.);
 }`});
 const pts=new T.Points(geo,material);pts.frustumCulled=false;scene.add(pts);
 return {count,frame(o){uniforms.spaceGain.value=o.spaceGain??1.58}}
}