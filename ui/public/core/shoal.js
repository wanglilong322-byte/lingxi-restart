// Silvery schools travel through the same camera as the bells. The head and fins
// use different phases of the body wave, so no painted fish are slid across the screen.
import * as T from './lib/three.module.js';
import {intro} from './world.js';
import {rng} from './current.js';
import {seabed} from './reef.js';
const {PI,sin,cos}=Math;
function form(){
 const p=[],u=[],ind=[];
 function point(x,y,z,b=0){p.push(x,y,z);u.push(b,0);return p.length/3-1}
 const cols=8,rows=11;
 for(let i=0;i<=rows;i++){
   let v=i/rows,q=v*PI;
   const x=.46-.81*v,y=.151*Math.pow(Math.sin(q),.63)*(.99+.31*cos(q))+.011,z=.089*Math.sin(q);
   for(let j=0;j<=cols;j++){
    const a=j/cols*PI*2;
    let id=point(x,(.011+v*.006)+y*sin(a),z*cos(a));
    if(i<rows&&j<cols)ind.push(id,id+1,id+cols+2,id,id+cols+2,id+1+cols);
   }
 }
 function fin(...points){let ix=points.map(x=>point(...x,1));for(let j=2;j<ix.length;j++)ind.push(ix[0],ix[j-1],ix[j])}
 fin([-.272,.015,0],[-.56,.193,.01],[-.482,.021,0],[-.56,-.151,0]);
 fin([.19,.114,0],[-.02,.23,0],[-.252,.071,0]);
 fin([.065,-.058,0],[-.135,-.139,.03],[-.24,-.031,.0]);
 for(let k of [-1,1])fin([.2,.0,.062*k],[.082,.014,.091*k],[-.081,-.118,.133*k]);
 const g=new T.InstancedBufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('uv',new T.Float32BufferAttribute(u,2));g.setIndex(ind);
 return g
}
const fishV=`
uniform float dive,drawer,scatter;
uniform vec2 cove;
attribute vec4 subject,more;
varying vec3 normalF,details;
varying float glint,fogged,kind,wet,through;
void main(){
 float r=subject.y;
 float lane=subject.z;
 float speed=more.x;
 float dir=more.y;
 float dist=more.z;
 float angle=t*(.41+.14*r)+r*57.;
 float u=fract(subject.x+t*speed);
 float signX=dir;
 float X=(dir>0.?u:1.-u)*1.57-.285;

 float Y;
 float a;
 float d=subject.w;
 if(lane<.5){
  Y=.794+.056*sin(X*6.+.49*sin(t*.38))+.115*(X-.4)+d*.064;
  a=.13*cos(6.*X+.49*sin(.38*t))+.098;
 }else if(lane<1.5){
  Y=.59+.24*(X-.18)+.108*sin(5.2*X-.77+.26*sin(.37*t))+d*.055;
  a=.31*cos(X*5.2-.77+.26*sin(.37*t))+.136;
 }else if(lane<2.5){
  Y=.212+.081*sin(X*5.84+.33*sin(.54*t))+.095*(X-.48)+d*.063;
  a=.22*cos(5.84*X)+.071;
 }else{
  Y=.852+.07*cos(X*8.7+.46*sin(.41*t))+d*.049;
  a=-.23*sin(X*8.7+.46*sin(.41*t));
 }
 Y+=.014*cos(angle)+.004*sin(t*1.56+r*61.);
 float push=(scatter*.65+dive*.78)*exp(-sq((X-cove.x)*2.79)-sq((Y-cove.y)*1.87));
 float avoidY=2.*smoothstep(-.042,.042,Y-cove.y)-1.;
 Y+=.24*push*avoidY;
 a+=push*avoidY*(cove.x-X)*dir*1.24;
 float D=dist+.37*cos(r*7.+t*.26);
 vec3 center=vec3((X-.5)*aspect.x,(Y-.5),0.)*(.66919*D);
 center.z=11.-D;
 center.xy+=pointer*vec2(.019,.015)*(D-12.);
 vec3 b=position;
 float wave=t*(5.4+1.8*r)+.84*b.x*5.+27.*r;
 float tail=.5-b.x;
 b.z+=sin(wave)*tail*tail*.134;
 float turn=.44*sin(angle*.81)+.156*sin(angle*3.)+.52*(X-.5);
 b.xz=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*b.xz;
 a=a*dir+.071*sin(wave*.29);
 b.xy=mat2(cos(a),sin(a),-sin(a),cos(a))*b.xy;
 b.x*=dir;
 float scale=more.w*D*(drawer>.5?.88:1.);
 vec4 v=modelViewMatrix*vec4(center+b*scale,1.);
 gl_Position=projectionMatrix*v;
 glint=pow(.5+.5*cos(angle*1.48+sin(wave)*.39),5.);
 details=position;
 normalF=v.xyz;
 fogged=clamp((dist-7.)*.05,0.,1.);
 kind=r;
 wet=uv.x;
 through=smoothstep(1.28,4.11,-v.z)*(1.-.78*dive)*(1.-.33*life);
}
`;
const fishF=`
uniform float drawer;
varying vec3 normalF,details;
varying float glint,fogged,kind,wet,through;
void main(){
 vec3 N=normalize(cross(dFdx(normalF),dFdy(normalF)));
 float top=smoothstep(-.1,.17,details.y);
 float eye=1.-smoothstep(.011,.034,distance(details.xy,vec2(.31,.041)));
 float band=pow(.5+.5*cos((details.x+.49*details.y*details.y)*32.),11.);
 vec3 silver=mix(vec3(.21,.48,.61),vec3(.06,.175,.237),top);
 vec3 gold=mix(vec3(.95,.545,.23),vec3(.51,.159,.096),top);
 float warm=smoothstep(.73,.8,kind)*(1.-fogged);
 vec3 col=mix(silver,gold,warm);
 col*=.65+.31*abs(N.y)+.21*abs(N.z);
 col*=1.-.27*band;
 float flash=exp(-sq((details.y-.083)*19.))*(.23+.86*glint)+.44*glint*pow(abs(N.y),1.31);
 col+=mix(vec3(.72,.985,.99),vec3(1.,.87,.56),warm)*flash;
 col=mix(col,vec3(.035,.045,.065),eye);
 col=mix(col,vec3(.024,.137,.22),.69*fogged);
 col=mix(col,col*vec3(.67,.85,.92)+vec3(.002,.014,.025),wet*.74);
 float a=through*(1.-.42*wet)*(drawer>.5?.73:.92);
 gl_FragColor=vec4(col,max(0.,a));
}
`;
const dustV=`
uniform float drawer,dive;
attribute vec4 traits;
varying vec3 tint;varying float vivid,sizeSoft,mode;
void main(){
 vec3 p=position;
 float k=traits.x;
 float d0=11.-p.z;
 p.z+=.24*cos(4.23*k+t*.2);
 float speed=mix(.012,.42,traits.w);
 float rise=fract(p.y+speed*t/d0);
 p.y=(rise-.5)*d0*.82;
 p.x+=.116*sin(t*.47+7.*k+p.y*.6)+.049*sin(2.*t+54.*k)*traits.w;
 p.xy+=pointer*(d0-11.)*.011;
 p.x+=.048*t*traits.x;
 p.x=mod(p.x+.88*d0,1.76*d0)-.88*d0;
 vec4 mv=modelViewMatrix*vec4(p,1.);
 float d=-mv.z;
 gl_Position=projectionMatrix*mv;
 float bokeh=1.-smoothstep(.67,5.,d);
 float a=traits.y*px*(drawer>.5?.84:1.);
 float rad=min(a*d0/max(.1,d),a*4.);
 sizeSoft=.18+.78*bokeh;
 gl_PointSize=clamp(rad*(1.+5.8*bokeh*(1.-traits.w)),1.3,39.);
 float f=.67+.32*sin(t*(.56+.5*k)+traits.x*71.);
 tint=mix(vec3(.117,.622,.851),vec3(.81,.975,.985),traits.z);
 if(k>.905)tint=vec3(.98,.561,.369);
 vivid=f*mix(.11,.86,pow(traits.z,2.6))*(1.-.86*bokeh)*smoothstep(.1,1.85,d)*smoothstep(.0,.1,rise)*(1.-smoothstep(.944,1.,rise));
 vivid*=1.-.47*dive;
 mode=traits.w;
}
`;
const dustF=`
varying vec3 tint;varying float vivid,sizeSoft,mode;
void main(){
 vec2 xy=gl_PointCoord-.5;float len=length(xy)*2.;
 if(len>1.)discard;
 float spot=exp(-len*len*(5.-4.*sizeSoft))*.62+.155*(1.-len);
 if(mode>.5){
    spot=.49*exp(-sq(8.8*(len-.729)))+1.25*exp(-92.*dot(xy+vec2(.14,.26),xy+vec2(.14,.26)));
    spot*=.53+.47*cos(8.*xy.x-2.1*xy.y);
 }
 gl_FragColor=vec4(tint*spot*vivid,0.);
}
`;
export function habitat(w,mini){
 const {U,scene}=w,r=rng(37114);
 const scatter={value:0},cove={value:new T.Vector2(.56,.56)};
 const props={...U,scatter,cove};
 const shoal=form(),subject=[],depth=[];
 function school(lane,n,speed,sign,D,radius,center,spread){
  for(let i=0;i<n;i++){
   const u=r(),density=(r()+r()+r()-1.5)*1.15;
   const offset=(r()+r()+r()-1.5);
   const eta=(center+spread*offset+1)%1;
   subject.push(eta,u,lane,density);
   depth.push(speed*(.976+.048*r()),sign,D*(.85+.26*r()),radius*(.47+.92*r()))
  }
 }
 if(mini){school(1,23,.021,1,15,.024,.288,.17);school(0,19,.019,-1,18,.014,.67,.2)}
 else{
   school(0,85,.017,1.,18.8,.011,.257,.273);
   school(0,47,.0174,1.,19.7,.0093,.717,.19);
   school(1,43,.022,-1.,14.7,.0138,.213,.174);
   school(2,16,.034,1.,7.26,.021,.185,.115);
   school(2,12,.032,1.,7.48,.0177,.697,.116);
   school(3,26,.0094,-1.,16.1,.008,.51,.267)
 }
 shoal.instanceCount=subject.length/4;
 shoal.setAttribute('subject',new T.InstancedBufferAttribute(new Float32Array(subject),4));
 shoal.setAttribute('more',new T.InstancedBufferAttribute(new Float32Array(depth),4));
 const mat=new T.ShaderMaterial({uniforms:props,vertexShader:intro+fishV,fragmentShader:intro+fishF,side:T.DoubleSide,transparent:true,depthTest:true,depthWrite:true,forceSinglePass:true});
 const fish=new T.Mesh(shoal,mat);fish.frustumCulled=false;fish.renderOrder=-4;
 scene.add(fish);
 const g=new T.BufferGeometry(),p=[],t=[];
 for(let i=0;i<(mini?790:3260);i++){
   const d=r()*20.+1.9,bub=r()>.983;
   p.push((r()-.5)*1.76*d,r(),11.-d);
   t.push(r(),bub?2.+r()*9.3:.71+Math.pow(r(),3.)*4.9,r(),+bub)
 }
 g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('traits',new T.Float32BufferAttribute(t,4));
 const dust=new T.Points(g,new T.ShaderMaterial({uniforms:U,vertexShader:intro+dustV,fragmentShader:intro+dustF,blending:T.AdditiveBlending,premultipliedAlpha:true,transparent:true,depthWrite:false,depthTest:false}));
 dust.renderOrder=8;dust.frustumCulled=false;scene.add(dust);
 if(!mini)seabed(w);
 return {update(time,z,x,y,fields,active,life,flare){
  const i=active<0?fields.findIndex(f=>f.visible&&f.hot>.001):active;
  const target=fields[i],h=target?.hold;
  scatter.value=target?target.hot:0;
  if(h)cove.value.set(h[0],1.-h[1]);
 }};
}
