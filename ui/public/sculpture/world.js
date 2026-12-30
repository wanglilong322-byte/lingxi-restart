export const intro=`
uniform float t, life, hero, phase, px, flare, skin, daylight, alphaState, resting, miniature;
uniform vec2 screenPx, pointer, aspect;
uniform vec3 darkC, fogC, deepC, beamC, litC, hotC;
float sat(float a){return clamp(a,0.,1.);}
float sq(float x){return x*x;}
float hash21(vec2 p){vec3 p3=fract(vec3(p.xyx)*vec3(0.1031,.103,.0973));p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
float noise(vec2 x){vec2 p=floor(x),uv=fract(x);uv=uv*uv*(3.-2.*uv);
 return mix(mix(hash21(p),hash21(p+vec2(1,0)),uv.x),mix(hash21(p+vec2(0,1)),hash21(p+vec2(1,1)),uv.x),uv.y);}
float clouds(vec2 a){
 mat2 R=mat2(.82,-.57,.57,.82);
 float v=noise(a)*.5;a=2.07*R*a+4.62;v+=.25*noise(a);a=2.19*R*a-8.17;
 return v+.125*noise(a)+.0625*noise(4.23*R*a);
}
float gauss(float u){return exp(-u*u);}
vec3 pigment(float v,float heat){
 vec3 d=mix(deepC,beamC,sat(v*1.35));d=mix(d,litC,smoothstep(.58,1.35,v));
 d=mix(d,mix(hotC,vec3(1.,.92,.82),.64*smoothstep(1.7,2.5,v)),sat(heat));
 return mix(d,vec3(.99,.94,.94)-d*.83,daylight);
}
`;

