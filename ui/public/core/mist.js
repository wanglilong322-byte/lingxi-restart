import * as T from './lib/three.module.js';
import {makeWorld,intro,plane} from './world.js';
import {rng} from './current.js';

// Particles and curtains under the drawer glass. Position, palette and light are live.
const nebula=`
varying vec2 v;
void main(){
 vec2 uv=v-.5;
 vec2 q=uv*aspect+pointer*vec2(.021,.014);
 float a=t*.028;
 vec2 f=vec2(q.x,q.y-.255*q.x-.076*sin(5.71*q.x+.1+a)-.014);
 float base=clouds(vec2(2.13*f.x,3.85*f.y)+vec2(5.+a,7.3));
 float fog=clouds(vec2(4.8*f.x,10.7*f.y)+base*2.4-vec2(a,5.5));
 float wisp=clouds(vec2(f.x*11.,f.y*18.4)+fog*1.71-vec2(3.,a*.5));
 float w=f.y-.116*(base-.49)-.112*(fog-.5);
 float body=gauss(w/.184),wings=gauss((w-.072)/.12);
 float lace=gauss((w+.026-abs(f.x)*.028)/.061)*pow(.42+.92*fog+1.21*wisp,2.);
 float side=.21+.79*smoothstep(.04,.43,abs(q.x));
 float ray=gauss((q.y+.14-.31*q.x-.031*sin(q.x*8.+a))/.26);
 float hit=gauss(distance(uv,pointer*.5)/.31)*flare;
 vec3 ice=mix(beamC,litC,.29);
 float depth=(.32*base+.72*fog+.56*wisp);
 vec3 c=fogC*(.35+.26*base);
 c+=deepC*(body*(depth*.44+pow(wisp,2.)*.72)+.076*ray+.07*base+.03)*(.3+.7*side);
 c+=mix(deepC,beamC,.51)*(.23*wings*depth*depth+.04*base)*side;
 c+=mix(ice,deepC,.46)*lace*.151*side;
 c+=mix(beamC,litC,.55)*gauss((w+.012)/.017)*wisp*wisp*.83*side;
 c+=mix(beamC,litC,.32)*gauss((fog-.47)/.029)*body*.035*side;
 c+=beamC*.086*(.35+base)*gauss((q.y-.415)/.20);
 c+=ice*hit*.096;
 c*=.75+.25*body;
 if(daylight>.5)c*=.78;
 gl_FragColor=vec4(c,1.);
}`;
const seedV=`
 attribute vec4 stats;
 varying vec3 hue;
 varying float flake;
 void main(){
  vec3 p=position;
  float u=stats.x,z=p.z;
  float k=stats.y;
  float s=stats.w;
  p.xy+=vec2(.008*sin(.41*t+z*8.+s*3.),.008*cos(t*.36+u*6.+z*2.2));
  p.xy+=pointer*vec2(.016,.012)*(z-1.);
  float current=gauss((fract(s*.41+t*.148-p.x*.71)-.34)/.06);
  float hit=gauss(distance(p.xy/aspect,pointer*.5)/.21)*flare;
  float b=stats.z*(.63+.37*sin(t*(.43+1.34*z)+47.*u)+.67*current+.57*hit);
  hue=mix(mix(deepC,beamC,.44+.56*u),litC,smoothstep(.49,.93,s)+current*.22)*b;
  flake=k;
  gl_Position=vec4(p.xy*2./aspect,0.,1.);
  gl_PointSize=clamp(k*(screenPx.y/540.)*(.87+.19*sin(u*71.+t)+.34*hit),.87,70.);
 }`;
const seedF=`
 varying vec3 hue;
 varying float flake;
 void main(){
  vec2 q=gl_PointCoord*2.-1.;
  float d=dot(q,q);
  if(d>1.)discard;
  float a=exp(-d*3.6);
  if(flake>6.)a=.085*exp(-d*3.4)+.34*exp(-d*32.)+1.45*exp(-d*175.)
     +.25*exp(-abs(q.x)*51.-abs(q.y)*6.8)+.20*exp(-abs(q.x)*4.6-abs(q.y)*92.);
  gl_FragColor=vec4(hue*a,1.);
 }`;
export function veil(canvas){
 const w=makeWorld(canvas,true),U=w.U,r=rng(212021);
 const source=(vert,frag,extra)=>new T.ShaderMaterial({uniforms:U,vertexShader:intro+vert,fragmentShader:intro+frag,
  depthTest:false,depthWrite:false,...extra});
 const bg=new T.Mesh(new T.PlaneGeometry(2,2),source(plane,nebula));
 bg.frustumCulled=false;w.scene.add(bg);
 const pos=[],traits=[];
 for(let i=0;i<15400;i++){
  const star=i<2600,spark=i%597===0;const x=(r()-.5)*1.74,z=r();
  const width=(.017+.14*r()**2)*(.48+.9*r());
  const y=star?r()-.5:.255*x+.076*Math.sin(5.71*x+.1)+.014+(r()+r()+r()-1.5)*width+.015*Math.sin(x*24.+z*4.);
  const s=r(),radius=spark?12+34*r():(.71+2.26*r()**5);
  let gain=(star?.77:.45)*(.32+.68*Math.min(1,Math.abs(x)*2.26))*(.21+.79*r());
  if(spark)gain=.61+1.14*r();
  pos.push(x,y,z);traits.push(r(),radius,gain,s)
 }
 const geo=new T.BufferGeometry();
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));geo.setAttribute('stats',new T.Float32BufferAttribute(traits,4));
 const ff=new T.Points(geo,source(seedV,seedF,{transparent:true,blending:T.AdditiveBlending}));ff.frustumCulled=false;
 w.scene.add(ff);
 return {dispose:w.dispose,skin:w.skin,resize:()=>w.size(canvas.clientWidth||470,canvas.clientHeight||362,1.6),draw(t,x=0,y=0,a=0){
  U.t.value=t;U.pointer.value.set(x,y);U.flare.value=a;w.draw()
 }}
}