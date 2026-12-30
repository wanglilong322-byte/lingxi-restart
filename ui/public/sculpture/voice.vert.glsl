uniform float moment,clockSec,viewH,aspect,focus,approach,reach,volume,mode,exposure,finish;
uniform vec3 aim;
uniform vec4 rings[4],cues[3],hand;
uniform sampler2D score;
uniform float head,live,density,quiver,winner;
attribute vec3 classify;
attribute vec4 drift;
varying vec3 tint;
varying float lens;
const float TAU=6.2831853;
float sq(float v){return v*v;}
mat2 rot(float a){float s=sin(a),c=cos(a);return mat2(c,s,-s,c);}
// @pressure
uniform vec3 diameters,ages;
void main(){
  // Standing mode. Every grain keeps its own coordinate for its lifetime.
  // Amplitude and spacing oscillate around a rest position with a spatial delay.
  float beat=(moment-24.69)*1.89;
  float rootDist=abs(position.x)*1.2;
  float delay=rootDist*.89+.18*sin(position.y*2.+position.x);
  float inhale=sin(beat-delay+.37);
  float rest=sin(beat*.34-.5);
  float t=12.02+.56*inhale+.41*rest;
  float ts=position.z*TAU,seed=classify.x,mass=classify.y;
  float u=position.x+.060*sin(position.y*2.+position.x*4.1-.6*t)*(1.-sq(position.x));
  float phi=position.y+t*.36+.9*sin(3.2*u-t*.57)+2.2*u;
  float a=cos(phi),b=sin(phi);
  float grain=drift.w*.57;
  float r=max(0.,1.-sq(u));
  float lat=abs(u+.09*a);
  vec4 tone=texture2D(score,vec2(fract((head+.5-max(0.,48.*lat+2.45*b-.68))/192.),.075+.83*abs(sin(.5*phi+u*.87))));
  tone+=vec4(volume);
  float bass=tone.g,mid=tone.b,air=tone.a,tuned=tone.r;
  float lift=.12*sin(5.2*u-t*.54+.5)+.17*cos(8.41*u+t*.72)-.07*sin(2.*phi-2.4*u);
  float swell=.89+.065*sin(phi*3.+t*.73+u*4.5)+.12*cos(phi*2.-t*.9-4.1*u)+.064*sin(10.0*u-.93*t+phi)+.02*cos(20.*u-t*1.5+phi*2.);
  swell+=.18*bass+.09*mid*sin(phi*3.+u*14.-t*3.)+.12*tuned;
  float flow=pow(r,.81)*swell;
  float twist=2.79*u+.61*sin(t*.64-4.1*u)+.61+.67*cos(t*.82);
  vec2 c=vec2(.74*a+.73*sin(phi*2.+u*5.1-.8*t),2.72*b)*flow;
  c=rot(twist)*c;
  float line=pow(r,.78)*(.90*sin(u*5.1+t*.66+.6)+.30*cos(u*7.05-t*.62+.86)+.12*sin(14.8*u+t*.82));
  vec3 p=vec3(u*6.36+1.38*b*r+.40*a*r,c.x+line+lift*r,c.y+.73*sin(u*4.+t*.62));
  p.y+=.54*u-.025;
  p.x+=.20*a+.38*sin(phi*2.+3.3*u+t)*r;
  p.y=4.0*tanh(p.y*.264);
  float fade=smoothstep(.0,.19,r);
  float energy=(.44*bass+.56*mid+.67*tuned);
  vec3 sway=vec3(sin(ts+beat*1.13+u*5.),cos(ts+beat*.94),sin(ts*2.2+.84*beat));
  float tremor=sin(beat*3.+ts+u*2.);
  float inOut=inhale*.097+rest*.045;
  float undertone=sin(beat*1.98-.9+position.x*3.1);
  p*=vec3(1.-inOut*.68,1.-inOut*1.03,1.-inOut*1.19);
  p.y+=r*.12*undertone+.086*inhale*sin(4.*phi);
  p+=drift.xyz*grain*(.24*undertone-.54*inhale);
  p+=sway*(.025+.025*seed+.035*grain);
  p.x+=.071*u*tremor;
  float noise=grain*(1.+.58*abs(u))+.018*sq(sin(phi*2.+t+4.2*u))+.006;
  p+=noise*(1.38*drift.xyz+.43*sway);
  p.x+=u*(.56*bass+.16*mid);
  p.y+=r*(.48*mid*sin(20.*u+phi-1.4*t)+.43*bass*cos(u*8.+t)+.34*tuned*a);
  p.y*=1.+.18*bass;
  p.y+=mid*r*.31;
  p.z+=bass*b*r*.30;
  p.z+=.35*sin(18.*u+t*2.)*energy;
  float airBorn=.15+.85*smoothstep(.63,1.,seed);
  p+=air*airBorn*(.09+.33*seed*seed)*drift.xyz+energy*grain*sway*1.03;
  p.y+=air*airBorn*(.11+.79*seed*seed)*(.62+abs(drift.z)*.38);
  float loud=min(1.,bass+mid+.61*air+.4*tuned);
  p.y=mix(p.y,4.51*tanh(.25*p.y),loud*.81);
  // Intersecting pressure planes in a dust volume, seen at different depths.
  // A sheet can disperse into a cloud and re-form in a different neighbourhood.
  // Each particle keeps its own address; no cuts and no cross-fade between skies.
  float wide=1.-smoothstep(.025,.946,focus);
  float sec=(moment-24.69)*1.5625;
  float id=floor(4.*classify.z);
  float part=id*1.5708;
  float gx=position.x,gy=drift.y,gz=drift.z;
  float inc=sec*.319+part+.44;
  float n0=sin(part-1.22+2.91*gx+.239*sec);
  float n1=cos(3.84*gx+part*1.53-.417*sec-.28);
  float n2=sin(.189*sec+1.4*position.x+part*2.7);
  float gather=smoothstep(-.86,.9,.60*n1+.48*n2+.44*n0);
  float curl=1.51*n0+1.19*n1+1.07*sin(.157*sec+part*1.34)+.39*sin(4.4*gx-.275*sec+part);
  float flutter=.087*sin(beat-1.5*gx+part*1.3);
  float w=(1.12-1.02*gather)*(1.+flutter);
  float x0=7.86*gx+.86*n2+.582*n1+.63*drift.x*(.51+.44*w)+.89*sin(4.53*gx-.215*sec+part);
  float y0=curl+gy*w+(.16+.32*(1.-gather))*sin(ts+part)+.32*n2;
  float z0=-.25+(.76+.52*(1.-gather))*gz+1.47*sin(inc+gx*3.1)+.62*cos(2.2*gx+.26*sec+part);
  vec2 dz=vec2(y0,z0);
  dz=rot((.416+.56*gx)*sin(.25*sec+part+gx*1.77)+.44*gx)*dz;
  dz.x+=.144*sin(1.72*x0+dz.y*.71-.242*sec)*(.96+.26*gy)+.31*sin(.322*sec+gx-.46*dz.y+part);
  vec3 neb=vec3(x0,dz.x*.952,dz.y);
  neb.xy*=1.+.045*inhale;
  neb.xy+=.068*sway.xy+.054*drift.xy*sin(beat-delay+part);
  neb.y+=.62*mid*sin(8.1*gx+part+ts*.17-.84*beat)+.58*bass*cos(5.*gx+part-.661*beat);
  neb.x+=.65*gx*bass+.32*air*sway.x;
  neb.z+=mid*b*.7+energy*drift.z*.62;
  p=mix(p,neb,wide);
  float flash=0.;
  for(int i=0;i<4;i++){
    vec4 q=rings[i];float age=clockSec-q.z;
    if(age>=0.&&age<2.8&&q.w>.0){
      vec3 v=p-vec3(q.xy,.55);
      float radius=length(v*vec3(1.,1.,.54));
      float d=radius-5.1*age;
      float osc=exp(-1.64*sq(d))*(1.-smoothstep(.0,2.8,age))*q.w;
      p+=osc*(v*.47/(.12+radius)+vec3(.035,.12*a,.91))+.16*osc*sway;
      flash+=osc;
    }
  }
  for(int i=0;i<3;i++){
    vec3 v=p-cues[i].xyz;float weight=cues[i].w*exp(-.93*dot(v,v));
    p+=weight*(.13*vec3(-v.y,v.x,.18)-.066*v);flash+=weight*.124;
  }
  float d=length(p-aim);
  p+=.18*focus*sway*exp(-d*d*.26)*(.2+seed);
  if(hand.z>.001){
    vec4 e=projectionMatrix*modelViewMatrix*vec4(p,1.);
    vec2 look=e.xy/max(.42,e.w)-hand.xy;
    look.x*=aspect;
    float near=exp(-dot(look,look)*53.)*hand.z;
    p+=near*(vec3(-look.y,look.x,.08)*1.88-.35*vec3(look,0.)+sway*.1);
    flash+=near*.62;
  }
  vec4 v=modelViewMatrix*vec4(p,1.);
  gl_Position=projectionMatrix*v;
  float passing=0.;
  if(quiver>.0){
    for(int i=0;i<3;i++){
      if(abs(winner-float(i))>.5)continue;
      vec4 anchor=projectionMatrix*modelViewMatrix*vec4(cues[i].xyz,1.);
      vec2 uv=gl_Position.xy/max(.4,gl_Position.w)-anchor.xy/max(.4,anchor.w);
      vec2 dp=uv*vec2(aspect,1.)*viewH/(density*lane(diameters,i));
      if(dot(dp,dp)>7.)continue;
      vec2 loc=along(dp,float(i));
      vec3 swell=pressure(loc,lane(ages,i)+.04*cos(ts+part)+.042*sin(2.3*p.z));
      vec2 wave=loc/max(.04,length(loc))*swell.y*.108;wave.y+=sin(5.*loc.x+.56*p.z)*swell.x*.051;
      passing+=swell.x*1.62;
      vec2 offset0=rot(.238+.095*(float(i)-1.))*wave;
      gl_Position.xy+=offset0*gl_Position.w*vec2(1./aspect,1.)*density*lane(diameters,i)/viewH;
    }
  }
  float depth=max(.14,-v.z);
  float st=seed*seed;
  float beam=smoothstep(.972,1.,seed),glint=smoothstep(.998,1.,seed);
  float pulse=.5+.5*sin(beat*3.-rootDist*4.7+ts*.23);
  float glimmer=(.88+.12*sin(ts*3.+moment*(1.1+2.*mass)+4.*u))*(.86+.14*inhale+.07*undertone+.08*pulse);
  float f=pow(max(.20,14.25/depth),.61);
  float defocus=smoothstep(1.6,4.1,abs(depth-reach))*(.14+focus*.4);
  float px=viewH/1000.;
  float radius=px*((1.18+1.13*st+1.28*beam+1.22*glint+.23*flash)*f);
  float aperture=clamp(radius+defocus*px*3.3,1.23,17.);
  gl_PointSize=aperture;
  float grade=.38+.35*sin(phi+.9+u*1.4)+.19*sin(4.*u+.87*t)+.34*(classify.z-.5)+.13*u;
  vec3 ice=vec3(.112,.71,1.0),veil=vec3(.455,.32,.98),silk=vec3(1.,.345,.65),peach=vec3(.90,.59,1.);
  if(finish>.5&&finish<1.5){veil=vec3(.20,.53,.95);silk=vec3(.1,.99,.72);peach=vec3(.76,.96,.80);}
  if(finish>1.5){ice=vec3(1.,.51,.29);veil=vec3(.90,.26,.29);silk=vec3(1.,.59,.39);peach=vec3(1.,.91,.58);}
  vec3 dye=mix(ice,veil,smoothstep(.14,.56,grade));
  dye=mix(dye,silk,smoothstep(.50,.82,grade));
  dye=mix(dye,peach,smoothstep(.76,1.11,grade+.24*energy+.06*flash));
  dye=mix(dye,vec3(.93,.9,1.),.25*beam+.18*max(0.,(mass-.3))+.08*flash);
  dye=mix(dye,vec3(.34,.68,1.),.20*bass);
  dye=mix(dye,vec3(1.,.62,.79),.28*mid*r+.19*air*beam);
  float power=(.19+.41*mass*mass+.44*st+1.39*beam+3.4*glint)*glimmer;
  power*= (.32+.68*fade)*(.77+.38*r)*smoothstep(0.,.22,1.-abs(u))*(1.+1.2*flash+.69*energy+air*(.28+.89*beam));
  power*=.46+.81*sq(cos(phi*2.-u*3.7+.42*t))+.24*cos(phi*6.-u*5.1+.67*t);
  power*=mix(.77,1.2,smoothstep(.6,2.24,f))*smoothstep(.39,1.9,depth)*sq(radius/aperture);
  float fold=.5+.5*cos(3.*gx+part+.44*sec+1.22*n2);
  float ca=.44+.49*gather+.24*n2+.35*fold;
  power*=mix(1.,(.79+.20*beam+.248*gather)*ca,wide);
  vec3 polar=mix(vec3(.184,.643,1.),vec3(.84,.395,.886),smoothstep(-5.2,5.,p.x+dz.y+.96*n0+.82*p.y));
  dye=mix(dye,polar,wide*.48);
  tint=power*dye*(1.+passing)*1.68*exposure/(1.+.098*loud+.16*max(.0,air+mid-.72));
  lens=defocus;
}