uniform vec2 offset,screen;
uniform sampler2D score;
uniform float scale,stamp,beatTime,action,strength,head,rank,identity,arrival,angle,tilt,density;
attribute vec4 life;
varying vec4 radiation;
varying float haze;
mat2 plane(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
// @pressure
uniform float lean;
// @family
void main(){
  float k=identity,time=beatTime;
  vec3 p=position;
  float family=life.x,rand0=life.y,mass=life.z,seed=life.w;
  float leaf=step(1.5,family),rib=step(.5,family)*(1.-leaf);
  float delay=leaf>.5?max(.0,(abs(p.x)-.7)*.931):0.;
  vec4 audio=texture2D(score,vec2(fract((head+.5-15.*abs(k-1.)-60.*delay)/192.),seed));
  float note=dot(audio,vec4(.25,.57,.31,.14));
  float at=time-.065*position.x-.043*position.y;
  float b=bump(at-.43,.16)+.62*bump(at-.83,.184);
  float stretch=.69*bump(at-.655,.228)+.58*bump(at-1.224,.414);
  float large=smoothstep(30.,185.,scale);
  float px=(.96+.58*mass*mass+.53*step(.935,mass)+.48*step(.995,mass))*(.84+.29*large);
  float power=1.,extinction=0.,signal=0.;
  if(leaf>.5){
    vec3 v=pressure(position.xy,time);
    // Oscillate in the local neighbourhood. Motion relative to the initial
    // position is limited, independent of the range of the wave.
    p.xy+=p.xy/max(.034,length(p.xy))*(.096*v.y+.018*note*v.z);
    p.y+=(.016*v.x+.014*note*v.z)*sin(6.*p.x+2.*p.z);
    p.xy=plane(.238+.095*(k-1.))*p.xy;
    float shade=.79+mass*mass*2.55;
    signal=(v.x+.49*note*v.z)*shade;
    signal*=.54+.31*sin(7.1*p.y+4.42*p.x+position.z*3.);
    signal*=.827+.361*sin(9.84*position.z+3.8*p.x+6.1*p.y);
    p.xy+=.085*vec2(position.z,.72*sin(4.74*position.z+seed));
    px*=1.25+.48*v.x;
    power=0.;
    if(signal<.001){gl_Position=vec4(-4.,-4.,0.,1.);gl_PointSize=1.;radiation=vec4(0.);haze=0.;return;}
  }else{
    float pm=0.,absorb=0.;
    p=shape(position,life,b,stretch,note,pm,absorb);
    power=pm;extinction=absorb;
    px*=1.+.22*step(.972,mass);
    px*=1.-.13*arrival;
  }
  float zf=1.+.035*p.z;
  gl_Position=vec4(offset+screen*scale*p.xy*zf,0.,1.);
  float size=px*density;
  float blur=step(.972,seed);
  float d=clamp(size*(1.+2.16*blur),1.23,13.);
  gl_PointSize=d;
  float area=min(3.6,pow(1.25*scale/(identity==1.?130.:85.),1.8));
  float energy=strength*(size*size)/(d*d)*area;
  radiation=vec4(power,extinction,signal,signal*.8)*energy;
  haze=blur;
}