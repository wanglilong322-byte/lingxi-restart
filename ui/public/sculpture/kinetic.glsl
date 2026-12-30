// The heart and four sites all use one material. A grain never respawns
// between poses and only the surrounding medium carries a travelling wave.
vec3 shape(vec3 rest,vec4 life0,float beat,float release0,float note,out float light,out float cover){
  float k=identity-1.,t=stamp*1.5625;
  float a=life0.y,b=life0.w,rib=life0.x,mass=life0.z;
  float u=2.*b-1.;
  float w=fract(a*2.),v=2.*w-1.,tap=1.-u*u;
  float dwell=smoothstep(.005,.98,lean),meet=sin(3.1415926*dwell);
  float catch0=exp(-pow(abs((lean-.245)/.14),2.));
  float hum=sin(t*1.47+.62*k+.77*u);
  float wave=.62*sin(.57*t+.49*k)+.38*sin(.89*t+.27*k);
  float press=beat+.74*catch0-.25*release0;
  float awake=1.+.052*hum-.128*press+.082*release0+.061*note;
  float drift=.62*t+.58*k;
  float groove=.5+.5*cos(13.28*v+2.27*u+.91*rest.z+wave);
  float fibre=.17+.32*groove+1.33*pow(groove,7.);
  // Close to the flower the knots are curled stamens, never miniature buds.
  // A living ridge winds inward, resting between the surrounding petal folds.
  float a0=6.2831853*a;
  float lobe=2.*b-1.;
  float edge=sqrt(max(.0,1.-lobe*lobe));
  float slow=.47*t+.7*rank+.278*beat;
  float ridge0=sin(3.*a0+4.23*b+.744*wave+.39*rank);
  float drift0=cos(2.*a0-4.82*b+.62*rank-.51*t);
  float twist0=3.73*b+.436*ridge0+.213*drift0+.138*sin(a0+slow);
  float phi0=a0+twist0+.237*t+.71*rank+.6*dwell;
  float fray=.62+.31*ridge0+.1*drift0+.027*sin(10.*a0+5.*b+slow);
  float r0=(.76+.17*ridge0+.09*drift0+.1*fray)*edge;
  float lat0=.87*lobe+.12*sin(a0+slow)+.146*drift0*edge+.079*ridge0;
  float seam=.5+.5*sin(5.*a0+8.3*b+.73*slow);
  float fold0=.5+.5*cos(2.*a0-6.1*b+.34*slow);
  vec3 bud=vec3(r0*cos(phi0),r0*sin(phi0),lat0);
  // The translucent mantle and its folded interior share the same pulse.
  bud*=.799+.222*rib+.087*rest.y+.041*rest.x;
  bud.xz=plane(.53+.391*wave+.44*rank)*bud.xz;
  bud.yz=plane(.46+.28*hum-.38*rank)*bud.yz;
  bud.xy=plane(.19*sin(.37*t)+.215*rank+.23*dwell)*bud.xy;
  bud+=.039*rest;
  // The selected fold rolls forward on hover. Its material coordinates open
  // into different acoustic modes when the second approach resolves.
  float open0=smoothstep(.0,1.,lean);
  float macro=arrival;
  float roll0=.52*dwell+.344*meet;
  bud.xy*=1.+.134*open0+.13*meet;
  bud.xz=plane(roll0)*bud.xz;
  bud.yz=plane(-.71*roll0)*bud.yz;
  bud.y+=.074*roll0*ridge0;
  float omega=a0+.36*sin(.57*t+1.05*rank);
  float bend=sin(3.*omega+.48*t+1.15*rank);
  float ribbing=.5+.5*cos(6.3*lobe+omega*2.+.43*t);
  float yarn=.5+.5*cos(32.*lobe+1.8*bend+rank+.63*slow);
  float height=sin(.52*t-.28*rank),voice=.24*note+.116*(beat-release0*.5);
  vec3 inside=vec3(0.);
  float tracing=1.;
  if(rank<.5){
    // The flower heart. Rolling lamellae surround a quiet, deep throat.
    float twist=omega+.99*lobe+.307*sin(3.12*lobe+2.*omega+.46*t);
    float ridge=.5+.5*cos(5.*omega+.56*t+2.78*lobe);
    float r=(.502+.379*lobe+.178*ridge+.064*height*edge+.065*bend+voice*.41);
    inside=vec3(r*cos(twist),r*sin(twist),.26*lobe+.158*bend+.14*ridge);
    inside.yz=plane(.37+.199*height)*inside.yz;
    inside.xy=plane(.3+.138*t)*inside.xy;
    tracing=.33+.58*ridge+.347*pow(ribbing,4.);
  }else if(rank<1.5){
    // Progress: one linked spiral. The pulse advances, not the grains.
    float arm=floor(a*3.);
    float v1=fract(a*3.)*2.-1.;
    float arc0=5.22*b+2.0944*arm+.222*height+.31*v1-.28*t;
    float span=.164+.873*pow(b,.71)+.079*sin(2.512*arc0+.38*t);
    float tube=(.19+.198*edge)*(.874+.166*sin(arc0*2.+height))+.09*note;
    float turn=2.43*v1+.84*arc0+.449*sin(3.92*b+.523*t+.38*arm);
    inside.xy=(span+tube*cos(turn))*vec2(cos(arc0),sin(arc0));
    inside.z=.37*lobe+tube*sin(turn)+.132*sin(3.3*arc0+slow);
    inside.xz=plane(.095+.18*height)*inside.xz;
    inside.yz=plane(.027+.118*wave)*inside.yz;
    float step0=.5+.5*cos(arc0*2.47-.96*t);
    tracing=.28+.48*pow(ribbing,2.)+1.46*pow(step0,4.);
    yarn=.5+.5*cos(18.*v1+8.24*b);
  }else if(rank<2.5){
    // Requirements: a soft folded sheet, the parallel veins move as one.
    float turn=omega+1.45*lobe+.337*height*sin(2.*omega+3.*b);
    float span=(.656+.305*edge+.128*sin(3.*omega+.51*t)-.326*lobe*lobe);
    span+=.097*cos(6.78*lobe+2.45*omega+.66*t)+.126*voice;
    inside=vec3(cos(turn)*span,sin(turn)*span,.664*lobe+.383*cos(2.*omega+.67*t)+.139*bend);
    inside.yz=plane(.598+.23*wave)*inside.yz;
    inside.xy=plane(.572-.21*height)*inside.xy;
    tracing=.27+.64*pow(ribbing,3.)+.68*pow(abs(lobe),4.);
  }else if(rank<3.5){
    // Records: offset echoes lie inside one continuous resonating volume.
    float phi=omega+.85*lobe+.17*t+.39*height;
    float layer=.5+.5*cos(19.7*lobe+1.94*sin(omega+.46*t));
    float r=.264+.68*edge+.042*bend+.07*layer;
    r+=.093*sin(3.*omega+3.9*lobe+.49*t)+.06*voice;
    inside=vec3(cos(phi)*r,sin(phi)*r,.867*lobe+.15*bend+.115*sin(4.6*lobe+omega));
    inside.yz=plane(.962+.22*height)*inside.yz;
    inside.xy=plane(-.45+.23*wave)*inside.xy;
    tracing=.131+1.648*pow(layer,4.);
    yarn=layer;
  }else{
    // Result: the veil gathers into the seed of the next flower.
    float phi=omega+2.52*b+.24*t+.128*bend;
    float curl=.5+.5*sin(5.*omega+4.41*b+.94*height);
    float r=.113+(.66+.241*curl-.094*lobe+.064*height)*edge;
    inside=vec3(r*cos(phi),1.025*lobe+.084*sin(omega+wave)+.06*curl,r*sin(phi));
    inside.x+=.146*sin(4.68*b+.6*height);
    inside.yz=plane(.472+.16*height)*inside.yz;
    inside.xy=plane(-.443+.18*wave)*inside.xy;
    tracing=.23+.89*pow(curl,4.)+.47*pow(ribbing,3.);
    yarn=.5+.5*sin(17.*omega+5.61*lobe+.83*slow);
  }
  float unfold=smoothstep(.02,.994,macro+.108*macro*(1.-macro)*bend);
  // The polar interpolation stays full even when the local normals turn.
  float meeting=4.*unfold*(1.-unfold);
  vec3 q=mix(bud,inside,unfold);
  q.xy=plane(.34*meeting+.024*beat)*q.xy;
  q.xy+=meeting*vec2(.097*ridge0,.085*drift0);
  q*=awake*(1.+.34*meeting);
  q+=rest*mix(.068-.059*rib,.088-.079*rib,unfold);
  q.xz=plane(-angle*(.54+.36*macro)+.116*wave)*q.xz;
  q.yz=plane(-tilt*(.48+.36*macro)+.088*hum)*q.yz;
  float tips=mix(.7+.3*smoothstep(.0,.24,tap),.42+.58*smoothstep(.0,.23,tap),unfold);
  float density0=(.36+1.08*mass*mass+1.12*step(.935,mass)+2.09*step(.99,mass))*(.51+.77*fibre);
  float roll=.9+.09*sin(3.4*u+drift+k)+.09*cos(2.44*v-.57*drift);
  float tracery=(.193+1.28*pow(fold0,3.)+.69*pow(seam,3.)+.74*pow(1.-abs(lobe),6.))*(.76+.228*sin(a0+slow));
  float line=mix((.34+1.12*rib)*tracery,(.192+1.35*rib)*tracing*(.59+2.48*pow(yarn,5.)),unfold);
  light=tips*density0*roll*line*(.88+.27*beat+.17*release0+.18*note+.152*meet+.17*dwell);
  light*=mix(1.03,1.31,arrival);
  cover=tips*(.59+.16*sin(4.73*rest.y+rest.z))*(.57+.43*rib);
  return q;
}