// A pressure front is a travelling phase. The grains on the two sides
// have a fixed rest position and can only sway a small distance from it.
float lane(vec3 ages,int i){return i==0?ages.x:(i==1?ages.y:ages.z);}
float bump(float t,float w){return exp(-(t*t)/(w*w));}
vec2 along(vec2 d,float k){
 float a=.238+.095*(k-1.),s=sin(a),c=cos(a);return mat2(c,-s,s,c)*d;
}
vec3 pressure(vec2 q,float time){
 float y=q.y+.131*sin(2.18*q.x-.4)*smoothstep(.18,1.2,abs(q.x));
 float dx=mix(abs(q.x)+.258*y*y,length(vec2(q.x,1.29*y)),.53)+.066*sin(3.2*y+1.74*q.x)+.032*sin(5.84*y+q.x-.5);
 float mask=smoothstep(.43,.93,dx)*(1.-smoothstep(1.67,2.46,dx));
 mask*=(1.-smoothstep(.21,1.42,abs(y)))*smoothstep(.0,.51,abs(q.x));
 mask*=.79+.21*sin(4.2*q.y+1.99*q.x);
 float f=time-.59-.954*(dx-.68);
 float v0=bump(f,.143),v1=bump(f-.412,.151),v2=bump(f-.824,.165);
 float echo=.28*bump(time-2.24-.657*(2.26-dx),.275);
 float amp=v0+.82*v1+.5*v2+echo;
 float osc=v0*f/.143+.82*v1*(f-.412)/.151+.5*v2*(f-.824)/.165;
 return vec3(amp*mask,osc*mask,mask);
}