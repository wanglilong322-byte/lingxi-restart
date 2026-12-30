// Shared deformation for a real 3D mesh and the particles that follow its spine.
export const swimming=`
vec3 motion(vec3 a){
  float u=clamp((a.x+2.42)/4.86,0.,1.);
  float p=1.62*t+phase;
  float bend=smoothstep(.36,1.,u);
  float ang=.13*sin(p-.5)+.37*sin(p*1.36-5.*u)*bend;
  float pitch=miniature>.5?-.172+.071*sin(t*.91):-.18+.149*sin(.86*t+phase)+.079*cos(1.5*t);
  float oldY=a.y;
  a.y+=.083*sin(p-3.2*u)+.46*bend*sin(1.36*p-5.*u)+.10*cos(3.14159*u);
  a.z+=.055*sin(.89*p-2.*u)+.28*bend*sin(1.01*p-3.8*u);
  a.x+=oldY*ang*.52+.05*sin(1.36*p-5.*u)*bend;
  a.xy=mat2(cos(pitch),sin(pitch),-sin(pitch),cos(pitch))*a.xy;
  return a;
}
vec3 swimmer(vec3 a){
 a=motion(a);
 float yaw=.17+.27*sin(.75*t)+pointer.x*.49+hero;
 float roll=-.37+.123*sin(t*.81)+pointer.y*.4;
 a.yz=mat2(cos(roll),sin(roll),-sin(roll),cos(roll))*a.yz;
 a.xz=mat2(cos(yaw),-sin(yaw),sin(yaw),cos(yaw))*a.xz;
 a.y+=.23*sin(t*1.13)+.19+.16*sin(.39*t);
 a.x+=.22*sin(t*.72);a*=1.1;a.x=-a.x;
 return a;
}
`;
export const pi=Math.PI, tau=2*pi, V=(x,y,z)=>({x,y,z});
export function rng(n=10973){return ()=>{n=(n*1664525+1013904223)>>>0;return n/4294967296}}
export function mix(a,b,v){return a+(b-a)*v}
export const mixV=(a,b,t)=>V(mix(a.x,b.x,t),mix(a.y,b.y,t),mix(a.z,b.z,t));
export const add=(a,b,f=1)=>V(a.x+b.x*f,a.y+b.y*f,a.z+b.z*f);
export const len=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
export const norm=(a)=>{const l=Math.hypot(a.x,a.y,a.z)||1;return V(a.x/l,a.y/l,a.z/l)};
export const limit=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
export const sm=(a,b,v)=>{let t=limit((v-a)/(b-a));return t*t*(3-2*t)};
