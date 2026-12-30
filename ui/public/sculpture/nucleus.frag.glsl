varying vec4 radiation;
varying float haze;
void main(){
 vec2 uv=gl_PointCoord*2.-1.;float r=dot(uv,uv);
 float g=mix(exp2(-4.64*r),exp2(-2.92*r),haze)*(1.-smoothstep(.59,1.,r));
 gl_FragColor=radiation*g;
}