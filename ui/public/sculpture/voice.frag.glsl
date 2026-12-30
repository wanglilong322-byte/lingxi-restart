varying vec3 tint;
varying float lens;
void main(){
 vec2 d=gl_PointCoord*2.-1.;
 float r=dot(d,d);
 float gaussian=exp2(-6.*r)+.085*exp2(-1.9*r);
 float lobe=mix(gaussian,.27*(1.-smoothstep(.26,1.,r)),lens);
 gl_FragColor=vec4(tint*lobe,1.);
}