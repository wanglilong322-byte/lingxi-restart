/* Lingxi AGI, MIT. The historical right-facing mark is used as a 3D profile.
   See lib/LICENSE-Lingxi-logo.txt. The old UI, code and user settings are not loaded. */
import * as T from './lib/three.module.js';
import {intro} from './world.js';
const designs=["M34 99 Q34 75 9 71 Q10 92 24 101 Q8 105 5 128 Q26 126 36 109 C59 74 93 92.5 120 95 Q115 104 96 114 Q122 116 138 95 Q161 94 173 83 L192 76 Q201 69 188 68 L175 66 Q171 34 117 27 Q101 9 76 12 Q88 20 86 32 Q51 38 34 99Z","","M72 77 Q93 65 112 77Z","M92 74 Q93 61 85 51 Q96 58 97 74Z","M86 53 Q80 46 67 57 Q70 44 85 49 Q79 41 71 41 Q82 36 88 47 Q92 36 102 39 Q95 41 91 48 Q103 42 108 54 Q99 49 91 52 Q101 56 98 64 Q94 56 87 54 Q78 57 77 65 Q74 57 86 53"];
function trace(svg){
 const data=svg.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g),s=new T.Shape(),num=()=>+data.shift();
 while(data.length){
  const k=data.shift();
  if(k==='M')s.moveTo(num(),num());
  else if(k==='Q')s.quadraticCurveTo(num(),num(),num(),num());
  else if(k==='C')s.bezierCurveTo(num(),num(),num(),num(),num(),num());
  else if(k==='L')s.lineTo(num(),num());
  else if(k==='Z')s.closePath();
  else throw Error(k)
 }
 return s
}
const drift=`
varying vec3 raw;
varying vec3 facing;
uniform float markLayer;
void main(){
 raw=position;
 vec3 v=vec3(position.x-100.,70.-position.y,position.z);
 float tail=1.-smoothstep(17.,77.,position.x);
 float tide=sin(1.24*t+position.x*.022);
 v.y+=.93*tide+tail*(4.3*sin(2.29*t+.2)-1.2);
 v.z+=3.37*sin(.82*t+.012*position.x)+.18*v.y;
 v.x+=.017*tail*(position.y-89.)*sin(2.29*t);
 if(markLayer==6.)v.x+=1.05*sin(t*.82)*clamp(v.y*.027,0.,1.);
 float turn=.145*sin(.86*t)+pointer.x*.224;
 v.xz=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*v.xz;
 float roll=-.026+.043*sin(t*1.03+.11)+pointer.y*.068;
 v.xy=mat2(cos(roll),sin(roll),-sin(roll),cos(roll))*v.xy;
 v.y+=2.31*sin(t*1.16);
 v*=min(.0455,.029*aspect.x);
 facing=normal;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(v,1.);
}`;
const colour=`
varying vec3 raw;
varying vec3 facing;
uniform float markLayer;
uniform float resp;
float jewel(vec2 pt,float band){
 vec2 c=floor(pt),r=fract(pt)-.5;
 float n=hash21(c+.1);
 r-=(vec2(hash21(c-1.63),hash21(c+12.7))-.5)*.58;
 float breath=.5+.5*cos(t*1.34-pt.x*.12+n*1.8);
 return step(band,n)*(.28+.53*breath+.28*resp)*gauss(length(r)/(.086+.085*n+.036*breath));
}
void main(){
 vec2 p=raw.xy;
 float a=p.x/200.,b=p.y/138.;
 float wipe=gauss((a-.43-.67*sin(t*.53)+.11*(b-.45))/.12);
 vec3 frost=mix(beamC,litC,.63);
 vec3 aqua=mix(beamC,deepC,.43);
 vec3 night=mix(deepC,litC,.21);
 vec3 x;
 if(markLayer==0.){
   float v=p.y-80.+7.*sin(4.32*a-.88)-cos(a*12.+t*.17);
   float fract=clouds(p*vec2(.021,.052)+vec2(.042*t,.23));
   float plume=clouds(p*.066+2.67*fract+vec2(1.,-.065*t));
   float ripple=gauss((v-.097*p.x+17.-21.*(plume-.5))/9.5);
   float edge=gauss((v+19.-19.*sin(a*3.+.31))/23.);
   float slope=gauss((b-.41+.19*sin(a*6.+.18))/ .036);
   vec3 body=mix(deepC,beamC,.16)*(.18+.33*fract+.16*plume);
   body+=aqua*(.31*edge+.15*wipe+.079*slope)+frost*(.128*ripple+.44*ripple*plume*plume);
   body+=frost*(jewel(p*.129,.73)*.81+jewel(p*.288,.8)*.55);
   body+=night*.13+gauss((v+5.)/7.)*.058*litC;
   x=mix(body,aqua*.54+frost*(.13+.3*plume+.29*wipe),smoothstep(2.,9.,v)*.8);
   x=mix(x,mix(aqua,litC,.4+.48*wipe),.8*(1.-abs(facing.z)));
   if(daylight>.5)x=mix(deepC,beamC,.68)*(.64+edge*.58+wipe*.64+slope*.29)+.18*ripple*litC;
 }else if(markLayer==1.)x=mix(aqua,litC,.49+.34*cos(6.1*a+8.52*b+.97*t)+.41*wipe);
 else if(markLayer==2.)x=mix(aqua,frost,.48+.23*wipe);
 else if(markLayer==4.)x=mix(aqua,litC,.21+.53*wipe+.29*cos(a*8.+t));
 else if(markLayer==5.)x=mix(beamC,litC,.78);
 else if(markLayer==6.)x=mix(aqua,litC,.5+.22*wipe);
 else x=frost*.8;
 // Pearl, blue and violet illumination change slowly across the original relief.
 float glaze=smoothstep(.03,.97,a+.086*sin(.75*t+3.*b));
 float w0=dot(x,vec3(.212,.655,.133));
 vec3 spectrum=mix(vec3(.024,.71,1.),vec3(.44,.31,1.),smoothstep(.18,.75,glaze));
 spectrum=mix(spectrum,vec3(1.,.38,.89),smoothstep(.53,1.,glaze));
 vec3 enamel=spectrum*(w0*1.17+.115)+w0*w0*vec3(.29,.38,.54);
 x=mix(x,enamel,markLayer==0.?.79:.54)+.047*resp;
 gl_FragColor=vec4(x,1.);
}`;
export function crest(w){
 const g=new T.Group();w.scene.add(g);
 let faces=0;
 const piece=(geometry,layer,order)=>{
  const material=new T.ShaderMaterial({uniforms:{...w.U,markLayer:{value:layer}},vertexShader:intro+drift,fragmentShader:intro+colour,side:T.DoubleSide,depthTest:false,depthWrite:false});
  const o=new T.Mesh(geometry,material);o.frustumCulled=false;o.renderOrder=order;g.add(o);
  faces+=geometry.index?geometry.index.count/3:geometry.attributes.position.count/3
 };
 const circle=(x,y,r,z,layer)=>piece(new T.CircleGeometry(r,40).translate(x,y,z),layer,layer*2);
 const profile=trace(designs[0]);
 function flat(path,layer){
  piece(new T.ShapeGeometry(trace(path),14).translate(0,0,3.+.22*layer),layer,layer*2);
 }
 function ridge(fig,rad,l,order){
  const axis=new T.CatmullRomCurve3(fig.getPoints(15).map(p=>new T.Vector3(p.x,p.y,3.1)));
  piece(new T.TubeGeometry(axis,154,rad,6,false),l,order)
 }
 piece(new T.ExtrudeGeometry(profile,{steps:1,depth:3,curveSegments:18,bevelEnabled:true,bevelSize:.74,bevelThickness:.6,bevelSegments:2}),0,0);
 flat(designs[2],2);

 ridge(trace('M34 102 Q57 74 105 80 Q153 86 182 73'),1.23,4,8);
 ridge(trace('M67 86 Q88 83 113 87'),.96,4,8);
 circle(155.7,62.8,2.53,3.94,5);
 flat(designs[3],6);flat(designs[4],6);

 ridge(profile,1.58,1,17);
 return {faces,rightFacing:true}
}
