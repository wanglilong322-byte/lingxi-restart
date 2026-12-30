import * as T from './lib/three.module.js';
// Gather light at four physical widths, keeping subpixel flecks in the first pass.
// All accumulation (including bloom) stays linear until this display transform.
export function optics(r,score,hearts){
 const hdr=r.extensions.has('EXT_color_buffer_float');
 const mk=()=>new T.WebGLRenderTarget(32,32,{depthBuffer:false,type:hdr?T.HalfFloatType:T.UnsignedByteType});
 const full=mk(),mips=Array.from({length:5},mk),quad=new T.PlaneGeometry(2,2),camera=new T.Camera();
 const pass=(fs,values)=>{
  const uni=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,{value:v}]));
  const item=new T.Mesh(quad,new T.ShaderMaterial({depthWrite:false,depthTest:false,uniforms:uni,vertexShader:'varying vec2 uv0;void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:'varying vec2 uv0;'+fs}));item.frustumCulled=false;return item
 };
 const blur=pass(`
 uniform sampler2D incoming;uniform vec2 d;
 void main(){
  vec3 light=texture2D(incoming,uv0).rgb*4.;
  light+=texture2D(incoming,uv0+d.xy).rgb;
  light+=texture2D(incoming,uv0-d.xy).rgb;
  light+=texture2D(incoming,uv0+vec2(d.x,-d.y)).rgb;
  light+=texture2D(incoming,uv0+vec2(-d.x,d.y)).rgb;
  gl_FragColor=vec4(light*.125,1.);
 }`,{incoming:full.texture,d:new T.Vector2()});
 const cloud=new T.WebGLRenderTarget(32,32,{depthBuffer:false});
 const fall=pass(`
 uniform sampler2D grain,score;
 uniform float aspect,clockSec,head,xoff,turn,tilt,focus;
 float rand(vec2 p){vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));p3+=dot(p3,p3.yzx+31.32);return fract((p3.x+p3.y)*p3.z);}
 float dust(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(rand(i),rand(i+vec2(1,0)),f.x),mix(rand(i+vec2(0,1)),rand(i+vec2(1.,1.)),f.x),f.y);
 }
 float scatter(vec2 p){
  mat2 b=mat2(1.62,1.16,-1.16,1.62);float a=dust(p);p=b*p+5.2;
  a+=.52*dust(p);p=b*p+4.91;a+=.25*dust(p);p=b*p+3.4;
  return (a+.136*dust(p))*.52;
 }
 float sq(float a){return a*a;}
 void main(){
  float beat=1.89*(clockSec-24.69),s=sin(beat-.56);
  vec2 p=(uv0-.5)*vec2(1.78,1.)+vec2(.4*xoff+.095*turn,.092*tilt);
  float pressure=sin(beat-3.2*length(p));
  float haze=scatter(4.64*p+vec2(2.26+.018*s,-1.97));
  float gas=scatter(11.1*p+1.97*haze);
  float wy=p.y-.094*sin(p.x*4.7+.36)-.056*(haze-.5);
  float ceiling=exp(-sq((wy-.274+.078*cos(4.25*p.x)+.094*p.x)*5.8));
  float floorBand=exp(-sq((wy+.28-.037*cos(6.78*p.x)+.12*p.x)*6.55));
  float band=ceiling*.62+floorBand*.87;
  float body=exp(-sq(wy*2.67));
  float fleck=(.40+.88*haze*haze+.57*gas);
  float g=exp(-dot(p,p)*1.06);
  vec3 cold=vec3(.055,.228,.49),warm=vec3(.33,.123,.44);
  vec3 hue=mix(cold,warm,smoothstep(-.62,.9,p.x+.74*p.y+.13*(gas-.5)));
  // Read the same acoustic history as the grains, with a soft delay into the wings.
  float lag=clamp((length(p*vec2(.9,1.15))+.045*(haze-.53))*66.,0.,96.);
  vec4 arriving=texture2D(score,vec2(fract((head+.5-lag)/192.),clamp(.1+.83*gas,.02,.98)));
  float level=dot(arriving,vec4(.24,.55,.51,.21));
  vec3 c=vec3(.017,.028,.082)+hue*(.17+.29*body+.27*band+.165*g)*fleck*(.93+.12*pressure+.19*level);
  c+=vec3(.001,.045,.089)*ceiling;
  c+=vec3(.039,.01,.061)*floorBand;
  // Spectral spill sampled from this frame's actual grain radiance.
  vec3 radiance=vec3(0.);
  for(int i=0;i<12;i++){
    float a=float(i)*2.39996323;
    vec2 ray=vec2(cos(a)/aspect,sin(a))*sqrt((float(i)+.5)/12.);
    radiance+=texture2D(grain,uv0+.115*ray).rgb+texture2D(grain,uv0+.242*ray).rgb*.55;
  }
  c+=min(vec3(.22,.28,.31),pow(radiance/18.6,vec3(.68))*.52);
  gl_FragColor=vec4(c*(1.-.15*focus),1.);
 }`,{grain:mips[4].texture,score,aspect:1,clockSec:0,head:0,xoff:0,turn:0,tilt:0,focus:0});
 const out=pass(`
 uniform sampler2D source,g0,g1,g2,g3,g4,distanceLight,hearts;
 uniform float rush,center,aspect,level,clockSec,closeup,opening;
 vec3 blur4(sampler2D s,vec2 p){
   vec2 v=.65/vec2(textureSize(s,0));
   return (texture2D(s,p+v).rgb+texture2D(s,p-v).rgb+texture2D(s,p+vec2(-v.x,v.y)).rgb+texture2D(s,p+vec2(v.x,-v.y)).rgb)*.25;
 }
 void main(){
  vec2 q=uv0-.5;vec2 d=vec2((q.x+center*.5)*aspect,q.y);
  vec3 c=texture2D(source,uv0).rgb;
  if(rush>.01){
    vec2 v=d*vec2(1./aspect,1.)*(.008*rush);
    vec3 n=c;
    for(int i=1;i<=5;i++)n+=texture2D(source,uv0-v*float(i)).rgb;
    c=mix(c,n/6.,.74*rush*smoothstep(.05,.5,length(d)));
  }
  vec3 a=texture2D(g0,uv0).rgb,b=texture2D(g1,uv0).rgb;
  vec3 g=texture2D(g2,uv0).rgb,z=blur4(g3,uv0),v=blur4(g4,uv0);
  vec3 l=c+.22*a+.25*b+.28*g+.76*z+1.28*v;
  float depthLook=closeup*closeup*(3.-2.*closeup);
  float inside=1.-smoothstep(.12,.58,length(d));
  // Short focus: a calm focal plane so the user can still find the optical centre.
  l*=1.-depthLook*(.23+.41*inside);
  vec3 deep=texture2D(distanceLight,uv0).rgb*(1.-.24*depthLook*inside);
  vec3 col=1.-exp(-l*level);
  col=pow(max(col,vec3(0.)),vec3(.73));
  col+=deep*(1.-.97*col)*.64;
  col*=1.-.17*smoothstep(.42,.76,length(q));
  // Keep a dark adaptation zone around the subject. The bright band still
  // passes through it, softened at the same scale as the depth of the flower.
  vec2 axis=mix(mix(vec2(.34,.324),vec2(.827,.532),opening),vec2(.55,.59),depthLook);
  vec2 q0=(d-vec2(.0,.016))*vec2(1.,.986)/axis;
  float shield=exp(-1.9*pow(dot(q0,q0),1.48));
  vec3 depthColour=deep*.21+vec3(.006,.009,.039);
  col=mix(col,depthColour,sqrt(shield)*mix(.904,.88,depthLook));
  vec4 gem=texture2D(hearts,uv0);
  vec4 nearLobe=textureLod(hearts,uv0,2.1),veil=textureLod(hearts,uv0,4.2);
  if(gem.r+nearLobe.r+veil.g+gem.b+nearLobe.b>.0001){
    float matter=gem.r,edge=nearLobe.r,light=veil.r;
    float m=.68*gem.g+.79*nearLobe.g+.34*veil.g;
    float cover=.61*(1.-exp(-1.14*m));
    float pressure=1.-exp(-2.92*gem.b-.82*nearLobe.b-.53*veil.b);
    vec3 crest=mix(vec3(.24,.41,.69),vec3(.61,.871,.968),smoothstep(.09,.97,pressure));
    // Hold the shadow colour of this part of the sky instead of a white outline.
    col=mix(col,mix(col*.86,crest,.3),pressure*.51);
    col+=pressure*(1.-col)*vec3(.384,.557,.607);
    float strength=1.06*matter+.26*edge+.062*light;
    float radiance=pow(strength/(1.09+strength),.78);
    // Local chroma only. Light rises on compressed ridges, ambient dust
    // loosens beside them. No assigned colour or solid backing for a core.
    float peak=max(max(col.r,col.g),col.b);
    vec3 local=mix(col/max(peak,.055),vec3(1.),.22);
    local=mix(local,mix(vec3(.389,.793,1.),vec3(.874,.543,1.),smoothstep(-.52,.5,d.x+d.y*.31)),.21);
    float drape=1.-exp(-1.08*veil.g-.28*nearLobe.g);
    col*=1.-drape*(.305+.468*peak);
    col+=mix(local,vec3(1.),.19*radiance)*(1.-col)*(.935*pow(radiance,1.04)+.078*(1.-exp(-1.2*light)));
  }
  float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))-.5;
  gl_FragColor=vec4(col+noise*.009,1.);
 }`,{hearts,distanceLight:cloud.texture,source:full.texture,g0:mips[0].texture,g1:mips[1].texture,g2:mips[2].texture,g3:mips[3].texture,g4:mips[4].texture,rush:0,opening:0,closeup:0,level:1,center:0,aspect:1,clockSec:0});
 function resize(w,h){
  full.setSize(w,h);cloud.setSize(Math.ceil(w/4),Math.ceil(h/4));
  for(const k of mips){w=Math.ceil(w/2);h=Math.ceil(h/2);k.setSize(w,h)}
 }
 function finish(f,slide,level,time,head,focus,yaw,pitch,bloom){
  let prev=full;
  const u=blur.material.uniforms;
  for(const k of mips){
    u.incoming.value=prev.texture;u.d.value.set(.98/prev.width,.98/prev.height);
    r.setRenderTarget(k);r.render(blur,camera);prev=k;
  }
  const d=fall.material.uniforms;
  d.aspect.value=full.width/full.height;d.clockSec.value=time;d.xoff.value=slide;d.head.value=head;
  d.tilt.value=pitch;d.turn.value=yaw;d.focus.value=focus;
  r.setRenderTarget(cloud);r.render(fall,camera);
  let m=out.material.uniforms;
  m.rush.value=f;m.closeup.value=focus;m.opening.value=bloom;m.level.value=level;m.aspect.value=full.width/full.height;m.center.value=slide;m.clockSec.value=time;
  r.setRenderTarget(null);r.render(out,camera)
 }
 return {begin:()=>{r.setRenderTarget(full);r.clear()},resize,finish,hdr}
}