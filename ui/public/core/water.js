// Lingxdive · A submerged observer looking up through a broken caustic ceiling.
// The direct path, the refracted surface and the low-frequency shafts have separate speeds.
export const oceanBackdrop=`
uniform float dive,bank,displace,drawer;
varying vec2 v;
float waveN(vec2 s, vec2 wind) {
 float n=noise(s+wind)*.512;
 s=mat2(1.54,1.22,-1.26,1.54)*s;
 n+=.259*noise(s-wind*.84);
 s=mat2(1.65,-1.35,1.25,1.54)*s;
 n+=.135*noise(s+wind*1.51);
 return n+.084*noise(2.34*s-wind);
}
float ridge(vec2 q,vec2 wind) {
 float a=waveN(q,wind);
 return smoothstep(.28,.89,1.-abs(a-.475)*6.);
}
void main(){
 float w=t*.083;
 vec2 uv=v;
 float view=dive*(1.-drawer);
 vec2 p=(uv-.5)*aspect;
 p+=vec2(bank*.42+displace*.62,-.025*view)-pointer*(.052+drawer*.056);
 vec2 L=vec2(.102+.07*bank, .601-.024*view);
 vec2 incoming=p-L;
 float spread=(.69-p.y);
 float angle=incoming.x/(.24+spread);
 float d=length(incoming*vec2(.69,1.04));
 // Distant horizontal strata and the falloff of blue light in the water column.
 float fleck=waveN(p*vec2(2.7,4.7)+22.,vec2(2.+w*.31,1.-w*.08));
 float tide=fleck-.5;
 vec3 c=vec3(.004,.016,.046)+vec3(.013,.041,.069)*(.37+.63*v.y);
 c+=vec3(.013,.089,.155)*exp(-1.82*d);
 c+=vec3(.01,.27,.295)*exp(-3.32*d);
 c+=vec3(.044,.255,.205)*exp(-4.04*d*d);
 c+=vec3(.019,.145,.195)*exp(-2.4*(.61-p.y))*(.42+fleck*.93);
 float azure=exp(-3.1*length(vec2(p.x+.46,p.y-.006)));
 c+=vec3(.041,.096,.224)*azure;
 c+=vec3(.036,.042,.113)*exp(-3.7*distance(p,vec2(.56,-.01)));
 c*=.964+tide*.18;
 // A soft volume under the highlights. No hard cones or central flare.
 float plume=waveN(vec2(angle*6.3+42.,spread*.82),vec2(w*.47,14.-w*.27));
 float shaft=noise(vec2(29.4*angle+8.1+w*.65,spread*1.12+3.2-w*.18));
 float shaft2=noise(vec2(angle*51.+w*.47,spread*2.+6.+w*.33));
 float veil=(plume-.47)*1.41+(shaft-.5)*.217+(shaft2-.48)*.106;
 c+=vec3(.19,.32,.39)*veil*exp(-2.58*d)*smoothstep(.21,1.,v.y);
 c*=.75-.445*view;
 // A gently rolling underside, perspective-compressed towards the horizon.
 float depth=max(.018,p.y-.285+.016*tide-.074*view);
 float planeFade=smoothstep(.309,.527,p.y+.015*tide-.17*view);
 if(planeFade>.0001){
  vec2 u=vec2(p.x*.87,.58)/depth;
  vec2 wind=vec2(w*.57,w*1.07);
  vec2 j=vec2(waveN(u*.92+8.,wind*1.08),waveN(u*1.302+17.,-wind*.61));
  u+=.509*(j-.5);u.x+=.054*sin(u.y*6.+w);
  float r=waveN(u*2.42,wind*1.87);
  float s=waveN(u*vec2(4.5,3.42)+vec2(0.,.7*r),-wind*2.);
  float mirage= .73*r+.27*s;
  float high=pow(sat(.81+mirage*.82-.37),4.)*exp(-4.9*abs(incoming.x));
  float decal= .135*ridge(u*3.4+1.3*r,wind*.91)+.09*ridge(4.85*u-1.14*s,-wind*.8);
  vec3 caustic=vec3(.014,.156,.236)+vec3(.032,.14,.136)*(mirage*1.2);
  caustic+=vec3(.02,.29,.27)*high;
  caustic+=vec3(.55,.85,.95)*pow(smoothstep(.315,.71,mirage),2.8)*(.14+high*.61);
  caustic+=vec3(.025,.28,.44)*decal;
  float speckle=noise(u*vec2(22.,37.)+j*19.+wind);
  float mir=pow(smoothstep(.35,.716,.72*r+.17*s+.11*speckle),2.);
  caustic+=vec3(.155,.266,.29)*(mir*1.68-.62)*(1.+decal);
  caustic+=vec3(.31,.52,.55)*pow(mir,4.)*.34;
  c=mix(c,caustic,planeFade*.768);
 }
 float cool=1.-smoothstep(.1,.49,p.y);
 c=mix(c,c*vec3(.88,.91,1.23)+vec3(.008,.008,.026),cool*view);
 c*=.69+.26*v.y+.078*fleck;
 c*=1.-.29*pow(2.*abs(v.x-.5),2.8);
 c*=1.-.57*pow(1.-v.y,3.);
 if(drawer>.5){
  c=c*vec3(.85,.75,.87)+vec3(.008,.034,.052);
  c+=vec3(.034,.211,.194)*exp(-44.*length(vec2(.64*(p.x-pointer.x*.46),p.y-.2-pointer.y*.25)))*flare;
 }
 gl_FragColor=vec4(max(vec3(0.),c),1.);
}
`;
export const waterFinish=`
uniform sampler2D base,area,soft;
uniform float dive,drawer;
varying vec2 v;
void main(){
 vec3 c=texture2D(base,v).rgb;
 vec3 m=texture2D(area,v).rgb;
 vec3 f=texture2D(soft,v).rgb;
 // Keep edges precise even with the very soft halo on highlights.
 vec3 z=c+.27*max(m-.15,vec3(0.))+.27*max(f-.096,vec3(0.))+.08*f;
 float peak=max(z.r,max(z.g,z.b));
 z=z/(1.+max(0.,peak-.782)*.84);
 z=mix(z,vec3(.968,1.,1.),smoothstep(1.23,2.82,peak)*.63);
 float y=dot(z,vec3(.23,.65,.12));
 z=mix(vec3(y),z,1.084);
 float grain=hash21(v*screenPx+vec2(.12,.7))-.5;
 z+=grain*.014;
 z*=1.-.32*pow(1.-v.y,7.)-.158*smoothstep(.922,1.,v.y);
 gl_FragColor=vec4(z,1.);
}
`;
