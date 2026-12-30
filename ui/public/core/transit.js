import * as T from './lib/three.module.js';
import {data,unpack,prng,metre} from './district.js';
// A warm trace is a chronology or (only when the scene is empty) an exploration route.
// Moving running lights on the other lanes are visual ambience; they are never logged.
const tc=`
 uniform float t,px;
 attribute vec4 drive;attribute vec3 tint;
 varying vec3 color;varying float ember;
 void main(){
  vec4 p=modelViewMatrix*vec4(position,1.);
  float z=-p.z;
  float fog=exp(-.00054*z*z)*smoothstep(.34,1.9,z);
  float scale=clamp(30./max(z,.01),.36,2.44)*px;
  gl_Position=projectionMatrix*p;
  float wave=fract(drive.y+drive.x-t*drive.z);
  float gain=smoothstep(.63,1.,wave);
  gl_PointSize=clamp(drive.w*scale*(.54+gain*.64),1.32,33.);
  color= fog*tint*(.054+gain);
  ember=0.;
 }`;
const rc=`
 uniform float t,px,power,actual;
 attribute vec4 drive;attribute vec3 tint;
 varying vec3 color;varying float ember;
 void main(){
  vec4 p=modelViewMatrix*vec4(position,1.);
  gl_Position=projectionMatrix*p;
  float z=-p.z;
  float scale=clamp(31./max(z,.1),.39,2.46);
  float fog=smoothstep(.34,1.6,z)*exp(-.00025*z*z);
  float gait=fract(drive.x-t*.27);
  float fade=pow(gait,5.);
  float light=pow(gait,41.);
  gl_PointSize=clamp(drive.w*px*scale*(1.+fade*.5),1.01,56.);
  float breathing=.9+.1*sin(t*2.7+drive.y);
  color=power*fog*breathing*(tint*(.66+.46*fade)+light*vec3(.36,.23,.055))*(drive.w<6.?.8:.129)*(.84+.19*actual);
  ember=drive.w>6.?1.:0.;
 }`;
const frag=`varying vec3 color; varying float ember;void main(){
 vec2 p=gl_PointCoord-.5;float k=dot(p,p);if(k>.25)discard;
 gl_FragColor=vec4(color*exp(-14.*k),1.);
}`;
function band(w,pos,meta,col,isRoute=false){
 const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
 geo.setAttribute('drive',new T.Float32BufferAttribute(meta,4));geo.setAttribute('tint',new T.Float32BufferAttribute(col,3));
 const material=new T.ShaderMaterial({vertexShader:isRoute?rc:tc,fragmentShader:frag,uniforms:{...w.U,power:{value:1},actual:{value:0}},depthWrite:false,depthTest:true,transparent:true,blending:T.AdditiveBlending});
 const dots=new T.Points(geo,material);dots.frustumCulled=false;dots.renderOrder=isRoute?10:8;w.scene.add(dots);
 if(isRoute){const dim=material.clone();dim.uniforms=material.uniforms;dim.depthFunc=T.GreaterDepth;dim.fragmentShader=frag.replace("color*exp(","color*.112*exp(");const veiled=new T.Points(geo,dim);veiled.frustumCulled=false;veiled.renderOrder=9;dots.add(veiled)}
 return dots
}
const stops=[
 [[-556,-598],[-443,-81]],
 [[-556,-598],[392,236]],
 [[-1208,-628],[-785,590]]
];
export function traffic(w,road){
 const rnd=prng(709),pos=[],d=[],c=[];
 for(const a of data.r){
  if(a[0]>=6||Math.hypot(a[2]+298,a[3])>2730)continue;
  const pts=unpack(a,2),y=(a[1]?9:2.32)*metre;
  for(const side of [1,-1]){
   const rate=.091+rnd()*.24,k=rnd()*3,main=a[0]<4;
   let dist=0;
   for(let j=1;j<pts.length;j++){
    const [x,z]=pts[j-1],[u,v]=pts[j],len=Math.hypot(x-u,z-v);
    for(let i=0;i<len;i+=main?2.66:4.39){
     const f=i/len,o=side*(main?4.84:3.22)/len;
     pos.push((x+(u-x)*f-(v-z)*o)*metre,y,(z+(v-z)*f+(u-x)*o)*metre);
     d.push(side*(dist+i)/(main?118:78),k,rate,main?2.54:1.93);
     const g=main?.81:.42;
     if(side<0)c.push(1.08*g,.176*g,.037*g);else c.push(.81*g,.854*g,.92*g)
    }
    dist+=len
   }
  }
 }
 band(w,pos,d,c);
 const paths=stops.map(([a,b])=>{
  const ps=road.through([a,b]);if(ps.length<2)throw Error('Unconnected riverfront streets');
  const curve=new T.CatmullRomCurve3(ps,false,'centripetal');
  const line=curve.getSpacedPoints(Math.ceil(curve.getLength()/metre/1.1));
  const p=[],m=[],clr=[];
  for(let i=0;i<line.length;i++){
   const o=line[i],t=i/(line.length-1);
   const add=(x,z,k,s,col)=>{
    p.push(o.x+x*metre,o.y,o.z+z*metre);
    m.push(t,k,0,s);clr.push(...col)
   };
   const f=1.15+rnd()*.39;
   add(0,0,i,3.77,[1.95,.193,.018]);
   add(0,0,i,13.6*f,[1.18,.136,.011]);
   if(i%3===0)add((rnd()-.5)*10,(rnd()-.5)*10,i,1.95,[1.22,.46,.102])
  }
  const length=curve.getLength()*.059+1.65;
  for(let i=0;i<m.length;i+=4)m[i]=m[i]*length;
  const streetCount=p.length/3;
  for(let t of [0,.368,1]){
   const v=line[Math.floor(t*(line.length-1))];
   for(let j=0;j<120;j++){
    const a=j/120*Math.PI*2,rad=(j%2===0?12.91:9.11)*metre;
    p.push(v.x+Math.cos(a)*rad,v.y+metre,v.z+Math.sin(a)*rad);
    m.push(t*length,j,0,1.85);clr.push(1.77,.529,.125)
   }
  }
  return {line,streetCount,dots:band(w,p,m,clr,true)}
 });
 return {
  paths:paths.map(p=>p.line.length),
  update(id,records,scenic,stat,preview=false){
   const k=id>=0?id:1;
   paths.forEach(({dots,streetCount},i)=>{
    // The three decorative tour stops belong to the empty exploration only.
    dots.geometry.setDrawRange(0,scenic?Infinity:streetCount);
    dots.visible=(i===k&&records>=2)||scenic&&i===1;
    dots.material.uniforms.power.value=(scenic?.85:1.21)*(1-stat.slide*.14);
    dots.material.uniforms.actual.value=scenic?0:1
   });
   if(records===0)return [];
   const l=paths[k].line,limit=Math.min(records,3);
   return Array.from({length:limit},(_,i)=>l[Math.round((limit===1?.93:.99-.985*i/(limit-1))*(l.length-1))])
  }
 }
}
