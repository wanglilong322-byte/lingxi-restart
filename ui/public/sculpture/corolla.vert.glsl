// Material coordinates of the same four wrapping folds at every distance.
// Longitudinal u stays attached to each filament. Only the bend angle, twist
// and local strain vary. The saddle lifts then opens toward the viewer.
uniform float stamp,beatTime,bloom,flex,aperture,lightScale,density,aspectFit,head;
uniform sampler2D score;
uniform vec3 origin;
attribute vec4 fibre;
varying vec4 radiation;
varying float haze;
const float PI=3.14159265;
mat2 spin(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float bell(float x,float r){return exp(-x*x/(r*r));}
void main(){
  float u=position.x, v=clamp(position.y,-.9999,.9999),z=position.z;
  float hair=step(3.5,fibre.x);
  float layer=fibre.x-4.*hair,i=fibre.y,s=fibre.z,h=fibre.w;
  float outer=1.-step(.5,layer),middle=step(.5,layer)*(1.-step(1.5,layer)),inner=step(1.5,layer);
  float t=stamp*1.5625;
  float meridian=(i<.5?2.646:i<1.5?.50:i<2.5?3.644:5.81);
  float at=beatTime-.063*v-.13*u-.199*bloom*u;
  float doublet=bell(at-.43,.179)+.63*bell(at-.83,.183);
  float release0=.72*bell(at-.666,.221)+.53*bell(at-1.145,.394);
  vec4 audio=texture2D(score,vec2(fract((head+.5-17.*u-3.*layer)/192.),.13+.69*u));
  float note=dot(audio,vec4(.24,.61,.29,.17));
  float respiratory=.55*sin(1.25*t-1.34*u)+.45*sin(.94*t+.18*i+.73);
  float tension=.65*sin(.57*t+.7*i+2.*u)+.35*sin(.88*t+.35*layer-.84*u);
  float f=smoothstep(.04,.95,flex);
  float carpel=.08*layer+.018*i-.027*v;
  float opening=smoothstep(.05+carpel,.925+.037*middle+.053*inner,bloom);
  float loosen=smoothstep(.02,.84,bloom);
  float arc=sin(PI*opening);
  float squeeze=1.+.039*respiratory-.076*doublet+.061*release0+.044*note;
  float seam=pow(max(.00001,sin(PI*u)),.66);
  float petal=pow(max(.0001,sin(PI*u)),.62)*(1.17-.39*u);
  float fold=.5+.5*cos(7.46*v+1.54*u+.66*layer+1.32*tension);
  float fin=.45+.29*sin(12.*v+2.3*u+tension)+.26*cos(17.*v-3.4*u-.54*tension);
  float lip=pow(abs(v),1.76);
  // Four overlapping meridians form a bud. The inner folds are lighter and
  // turn at a different rate. The top has a little air around the seam.
  float phi=meridian+middle*.85-inner*.53+2.03*(u-.48)+.255*sin(2.89*u+.41*i);
  phi+=v*(.865+.22*seam)+.56*sin(.312*t)+.198*tension+.17*respiratory+.56*f*u;
  float radius=(.21*(1.-u)+1.27*petal+.153*u)*(.99-.242*layer);
  radius*=1.+.062*fold-.14*lip+.078*fin+.039*tension;
  radius+=.051*seam*sin(4.65*v-1.73*u+.774*i+.872*tension);
  radius*=squeeze*(1.+f*(.071+.148*u));
  float lat=3.46*(u-.48)+.12*seam*sin(2.*phi-1.52*u)+.114*v*seam+.071*tension-.29*lip*u;
  lat*=squeeze*(1.-.172*layer);
  lat+=u*(.17*f-.04*i-.25*f*lip);
  vec3 closed=vec3(cos(phi)*radius,sin(phi)*radius,lat);
  float leanX=.15*sin(3.16*u)+.14*(u-.52)+.21*pow(u,3.)-.12+.084*respiratory;
  closed.z+=.08*radius*sin(phi+.7*tension);
  vec2 lean0=vec2(leanX+.047*z*seam,-.045*z*seam);
  closed.xy=spin(.245*arc-.095*doublet)*closed.xy;
  // A second curvature, perpendicular to the vein, curls the tips inward.
  // The central folds are shorter. Section centres sit in the troughs at
  // u=.69 of the principal leaves, not on isolated orbit paths.
  float length0=3.83*outer+2.85*middle+1.769*inner;
  float theta=meridian+.225*(1.-u)+.897*(u-.77)*(.837+.225*sin(t*.5+i))+.096*sin(6.73*u+1.65*i+.12*t);
  theta+=.912*middle-.508*inner+.057*tension+.027*sin(.62*t+.64*layer)+.09*(u-.76)*note;
  float r=(.09+.955*pow(u,.94))*length0;
  r*=.992+.021*respiratory-.016*doublet+.015*release0+.021*note-.072*lip;
  float width0=(1.018-.139*layer)*v*seam*(1.+.08*fin+.136*tension);
  width0+=.122*seam*sin(3.15*u+.81*i+.572*tension);
  vec2 face=spin(theta)*vec2(r,width0);
  face.x*=aspectFit;face.y*=mix(.852,.958,outer);
  float curl=(.57+.126*tension)*cos(5.15*u+1.28)+.52*lip*seam-.154*seam;
  float depth=.095+curl+.106*fin+.096*sin(5.05*u+.33*t)+.145*respiratory+.19*layer;
  depth+=.19*seam*v*sin(1.41*i+.55*t)+.067*doublet;
  vec3 expanded=vec3(face,depth);
  // Co-rotating deprojection. The same points peel away from the centre
  // along a curved arc rather than collapsing across it during an opening.
  float r0=length(closed.xy),r1=length(expanded.xy);
  float ta=phi+.245*arc-.095*doublet;
  float tb=theta+atan(width0,r);
  tb+=atan(-sin(tb)*face.x+cos(tb)*face.y,cos(tb)*face.x+sin(tb)*face.y);
  float turn=mix(ta,tb,opening)+.278*arc;
  float span=mix(r0,r1,opening)+(.31+.43*u)*arc*seam;
  vec3 p=vec3(vec2(cos(turn),sin(turn))*span,mix(closed.z,depth,opening)+.46*arc*(1.-u));
  p.xy+=lean0*(1.-opening);
  p.yz=spin(-1.512+1.51*smoothstep(.0,.96,bloom)+.121*(1.-loosen)*tension-.18*f*(1.-loosen))*p.yz;
  p.xy=spin((-.198+.054*respiratory-.074*f)*(1.-loosen))*p.xy;
  float spread=mix(.007+.022*pow(s,6.)+.091*step(.838,h),.004+.006*pow(s,4.),hair)*(1.+opening*.72);
  p+=spread*vec3(z,sin(19.*z+8.*h),sin(5.37*h+z*3.57));
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p+origin,1.);
  float strand=.5+.5*cos(v*38.+6.03*u+.94*tension+layer);
  float glint=pow(s,.69)+1.86*pow(s,10.)+3.89*step(.987,s);
  float fleck=(.41+.43*fold+.57*pow(strand,6.)+.7*pow(fold,7.));
  float ridge=.093+.23*lip+.73*pow(lip,6.)+1.17*pow(1.-abs(v),18.);
  float roll=.84+.13*cos(8.16*u-.6*t+.73*i)+.15*sin(5.6*u-2.7*v+.8*t);
  float veil=mix(.28+.72*smoothstep(.01,.19,seam),smoothstep(.002,.496,u)*(1.-smoothstep(.88,1.,u)*.79),opening);
  float thread=.5+.5*cos(39.*v+2.38*tension+2.68*sin(4.2*u-.44*i+.512*tension)+8.*v*v+.662*layer);
  float stroke=pow(thread,12.)*(.85+.49*cos(9.*v+.869*i+1.19*tension));
  ridge+=stroke+.37*pow(.5+.5*cos(11.36*v+6.15*u+.598*tension),6.);
  float glow=(outer+.678*middle+.58*inner)*fleck*(.27+glint)*ridge*roll*veil;
  glow*=.92+.264*doublet+.105*release0+.224*note+.144*f+.116*arc;
  float catching=.5+.5*cos(5.4*v+8.6*u-1.53*t+2.7*i+.53*layer);
  glow*=mix(.66,.34+1.35*pow(catching,3.)+.91*pow(lip,6.),hair);
  float sz=(.94+.47*s*s+.56*step(.979,h)+.24*step(.987,s))*density*(1.+.078*opening);
  float blur=step(.966,h);
  float d=clamp(sz*(1.+1.86*blur),1.22,13.);
  gl_PointSize=d;
  float energy=aperture*lightScale*sz*sz/(d*d);
  radiation=vec4(glow*(1.72+3.85*opening),(.293+.28*lip)*veil,0.,0.)*energy;
  haze=blur;
}