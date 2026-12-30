// Emissive drafting on a graphite ground. Units of vertex colours are linear exposure.
import * as T from './lib/three.module.js';
export const urbanSky=`
varying vec2 v;
uniform float dive, bank;
void main(){
 float yh=v.y-dive+bank*(v.x-.5)*aspect.x;
 // A continuous distant plane through the horizon for any pitch.
 float land=1.-smoothstep(-.115,.045,yh);
 float band=exp(-sq(yh*mix(4.6,7.7,land)));
 float haze=clouds(v*vec2(7.,18.)+67.);
 vec3 sky=mix(vec3(.005,.011,.022)*1.2,vec3(.016,.024,.041),land);
 sky+=vec3(.029,.045,.065)*band*(haze+.47)*(1.12-.41*land);
 gl_FragColor=vec4(sky,1.);
}`;
export const urbanMix=`
uniform sampler2D base,area,soft;
varying vec2 v;
void main(){
 vec3 c=texture2D(base,v).rgb;
 // Very short peripheral exposure on the live 3D image. The aim, glyphs
 // and the user interface stay sharp. At rest this takes no extra samples.
 if(hero>.001){
  vec2 q=v-vec2(.5,.512);
  float falloff=smoothstep(.07,.58,length(q));
  vec2 stepUV=hero*falloff*(.030*q+.0048*flare*vec2(-q.y,q.x));
  vec3 shutter=c*2.;
  for(int k=1;k<=5;k++){
   vec2 o=stepUV*(float(k)/5.);
   shutter+=texture2D(base,v+o*.38).rgb+texture2D(base,v-o).rgb;
  }
  c=mix(c,shutter/12.,.80*hero*falloff);
 }
 vec3 s=texture2D(area,v).rgb;
 vec3 f=texture2D(soft,v).rgb;
 vec2 st=2.*v-1.;
 float feather=dot(st,st*vec2(.40,.68));
 float vg=1.-.48*smoothstep(.14,1.03,feather);
 float grain=hash21(gl_FragCoord.xy)-.5;
 c=1.-exp(-(1.33*c+.49*s+.74*f+.30*max(vec3(0.),s-.24))*vg);
 c=pow(c,vec3(.95)) +vec3(.003,.006,.013)+grain*.017;
 gl_FragColor=vec4(c,1.);
}`;

const vhead=`
uniform float t, px, hero, phase;
attribute vec3 radiance;
varying vec3 col;
float sat(float v){return clamp(v,0.,1.);}
vec4 projectCity(out float z){
 vec4 p=modelViewMatrix*vec4(position,1.);
 z=-p.z;return projectionMatrix*p;
}
float fog(float z){float q=z*(.021-.006*phase);return exp(-q*q*1.23)*smoothstep(.45,2.2,z);}
`;
const frag=`varying vec3 col;
void main(){gl_FragColor=vec4(col,1.);}`;
const vertFace=vhead+`
void main(){
 float z;gl_Position=projectCity(z);
 col=mix(vec3(.019,.027,.044),radiance,fog(z));
}`;
const vertLine=vhead+`
void main(){
 float z;gl_Position=projectCity(z);
 gl_Position.z-=.000008*gl_Position.w;
 col=radiance*fog(z)*(1.-smoothstep(51.,78.,z))*min(1.1,px*1.15)*1.62;
}`;
const vertPoint=vhead+`
attribute vec2 lens;
varying float shine;
void main(){
 float z;gl_Position=projectCity(z);
 gl_Position.z-=.000014*gl_Position.w;
 float r=clamp(29./max(1.,z),.35,3.8);
 float a=r*.55+.45;
 float br=sin(t*(.46+fract(lens.y)*1.84)+lens.y);
 float s=lens.x*a*px*1.26;
 shine=smoothstep(2.9,5.,lens.x);
 gl_PointSize=clamp(s,1.38,98.*px);
 col=2.35*radiance*min(1.,.26+s*.54)*fog(z)*(.86+.17*br+shine*.17*br);
}`;
const pointFrag=`varying vec3 col; varying float shine;
void main(){
 vec2 d=gl_PointCoord*2.-1.;float l=dot(d,d);if(l>1.)discard;
 float c=mix(exp(-l*2.65),.19*exp(-l*3.)+.86*exp(-l*22.)+2.4*exp(-l*116.),shine);
 gl_FragColor=vec4(c*col,1.);
}`;
export function layer(w,units=1){
 const pos=[],lum=[],lp=[],lc=[],fp=[],fc=[],ls=[];
 function dot(x,y,z,c,size=1.68,k=1){
  pos.push(x*units,y*units,z*units);lum.push(c[0]*k,c[1]*k,c[2]*k);ls.push(size,x*73.14+y*39.55+z*44.3);
 }
 function line(a,b,c,k=1){lp.push(a[0]*units,a[1]*units,a[2]*units,b[0]*units,b[1]*units,b[2]*units);for(let i=0;i<2;i++)lc.push(c[0]*k,c[1]*k,c[2]*k)}
 function face(a,b,c,d,col,k=1){
  for(let q of [a,b,c,c,d,a])fp.push(q[0]*units,q[1]*units,q[2]*units);
  for(let i=0;i<6;i++)fc.push(col[0]*k,col[1]*k,col[2]*k)
 }
 function finish(parent=w.scene){
  function group(ctor,coord,colour,vs,fs,extra,order,behind=false){
   if(!coord.length)return;
   const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(coord,3));geo.setAttribute('radiance',new T.Float32BufferAttribute(colour,3));
   if(extra)geo.setAttribute('lens',new T.Float32BufferAttribute(extra,2));
   const write=ctor===T.Mesh;
   function install(dim){
    const mat=new T.ShaderMaterial({vertexShader:vs,fragmentShader:dim?fs.replace('vec4(c*col,','vec4(.137*c*col,').replace('vec4(col,','vec4(.124*col,'):fs,uniforms:w.U,side:T.DoubleSide,depthWrite:write,depthTest:true,depthFunc:dim?T.GreaterDepth:T.LessEqualDepth,transparent:!write,blending:write?T.NoBlending:T.AdditiveBlending});
    const mesh=new ctor(geo,mat);mesh.renderOrder=order+(dim?1:0);mesh.frustumCulled=false;parent.add(mesh);
   }
   install(false);if(behind)install(true)
  }
  group(T.Mesh,fp,fc,vertFace,frag,null,0);
  group(T.LineSegments,lp,lc,vertLine,frag,null,2,true);
  group(T.Points,pos,lum,vertPoint,pointFrag,ls,4,true);
  return {points:pos.length/3,lines:lp.length/6,faces:fp.length/18}
 }
 return {dot,line,face,finish}
}
