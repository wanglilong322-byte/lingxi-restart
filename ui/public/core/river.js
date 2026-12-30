import * as T from './lib/three.module.js';
import {data,metre,unpack,prng} from './district.js';
// One half-res atlas of reflected luminous samples; the ripples have fixed river-space coordinates.
export function ripples(w){
 const {cam,r,U}=w,mirror=new T.Scene(),target=new T.WebGLRenderTarget(700,400,{depthBuffer:false});
 const lum=[],pos=[],rnd=prng(14);
 for(let mesh of w.scene.children){
  if(!mesh.isPoints||mesh.material.depthFunc===T.GreaterDepth)continue;
  let p=mesh.geometry.attributes.position.array,c=mesh.geometry.attributes.radiance.array;
  for(let i=0;i<p.length;i+=3){
   const x=p[i],y=p[i+1],z=p[i+2];
   if(y<.015||x*x+z*z>2100||rnd()>.29)continue;
   pos.push(x,-y,z);
   const g=.238*(1+Math.min(.81,y*.28));
   lum.push(g*c[i],g*c[i+1],g*c[i+2])
  }
 }
 const glow=new T.BufferGeometry();
 glow.setAttribute('position',new T.Float32BufferAttribute(pos,3));glow.setAttribute('lum',new T.Float32BufferAttribute(lum,3));
 const beads=new T.Points(glow,new T.ShaderMaterial({vertexShader:`attribute vec3 lum; varying vec3 c;
 void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
 float r=gl_Position.w;
 gl_PointSize=clamp(115./max(.2,r),1.7,26.);
 c=lum*exp(-.00066*r*r);
 }`,fragmentShader:`varying vec3 c;void main(){vec2 d=gl_PointCoord-.5;gl_FragColor=vec4(c*exp(-13.*dot(d,d)),1.);}`,transparent:true,depthWrite:false,depthTest:false,blending:T.AdditiveBlending}));
 beads.frustumCulled=false;mirror.add(beads);
 const river=[];
 for(const row of data.w){
  let points=unpack(row),tris=T.ShapeUtils.triangulateShape(points.map(a=>new T.Vector2(...a)),[]);
  for(let tri of tris)for(let i of tri)river.push(points[i][0]*metre,.29*metre,points[i][1]*metre);
 }
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(river,3));
 let water=new T.Mesh(geometry,new T.ShaderMaterial({
  vertexShader:`varying vec3 q; void main(){q=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`
   varying vec3 q;
   uniform sampler2D mirror;
   uniform vec2 screenPx;uniform float t;
   float rand(vec2 st){vec3 p3=fract(vec3(st.xyx)*vec3(.1031,.0947,.1277));p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
   float sea(vec2 p){vec2 i=floor(p);vec2 f=fract(p);f=f*f*(3.-2.*f);return mix(mix(rand(i),rand(i+vec2(1.,0.)),f.x),mix(rand(i+vec2(0.,1.)),rand(i+1.),f.x),f.y);}
   void main(){
    vec2 uv=gl_FragCoord.xy/screenPx;
    vec2 e=(q.xz-cameraPosition.xz);float z=length(q-cameraPosition);
    vec2 f=normalize(-cameraPosition.xz+vec2(-1.,-.8));
    vec2 surf=vec2(dot(q.xz,vec2(f.y,-f.x)),dot(q.xz,f));
    float b=sea(surf*vec2(10.,54.)-t*vec2(.23,2.4));
    float n=sea(surf*vec2(19.,123.)+t*vec2(.52,1.94));
    float a=sea(surf*vec2(5.,13.)+t*vec2(.57,1.06));
    vec2 ref=vec2(n+b*.61-.79,a*.44+b+n*.77-1.11);
    vec3 l=texture2D(mirror,uv+vec2(.013,.139)*ref).rgb;
    l+=.59*texture2D(mirror,uv+vec2(.003,.035)*ref).rgb;
    l+=.26*texture2D(mirror,uv+vec2(.027,-.248)*ref).rgb;
    float intensity=.15+.99*smoothstep(.45,.92,b*.54+n*.46);
    vec3 reflection=l*intensity*vec3(.87,.98,1.11);
    vec3 base=vec3(.004,.013,.028)+vec3(.015,.029,.051)*(n*b);
    gl_FragColor=vec4(mix(base+reflection,vec3(.018,.028,.045),smoothstep(50.,95.,z)),1.);
   }`,
  uniforms:{...U,mirror:{value:target.texture}},side:T.DoubleSide,depthWrite:true
 }));
 water.frustumCulled=false;w.scene.add(water);
 return {render(){const n=U.screenPx.value;target.setSize(Math.round(n.x/n.y*390),390);r.setRenderTarget(target);r.clear();r.render(mirror,cam)},dispose(){target.dispose();glow.dispose();beads.material.dispose()}}
}
// Chinese river cruises move along the centre channel. The trails here are pure ambience.
export function ferries(w){
 const V=T.Vector3;
 const path=new T.CatmullRomCurve3([[1310,-1710],[580,-1434],[0,-1201],[-545,-941],[-851,-596],[-895,-286],[-825,54],[-440,418],[-77,715],[248,1100],[592,1640]].map(([x,z])=>new V(x*metre,.58*metre,z*metre)));
 const sample=path.getSpacedPoints(310);
 const arr=[],cc=[];
 for(let i=0;i<2;i++)for(let j=0;j<80;j++)for(let k=0;k<4;k++){
  let u=j/80,side=i*2-1;
  arr.push(side*(.075+.32*u+.032*Math.sin(k*15+j)),.009,(u*.931+.23));
  let b=(1-u)*(.065+(k%2)*.072);cc.push(.57*b,.8*b,b)
 }
 const points=new T.BufferGeometry();points.setAttribute('position',new T.Float32BufferAttribute(arr,3));points.setAttribute('color',new T.Float32BufferAttribute(cc,3));
 const boats=[];
 for(let j=0;j<16;j++){
  const boat=new T.Group();
  const mat=new T.PointsMaterial({size:.034,vertexColors:true,transparent:true,opacity:.74,depthWrite:false,blending:T.AdditiveBlending});
  const froth=new T.Points(points,mat);boat.add(froth);
  for(let k=0;k<3;k++){
   const box=new T.BoxGeometry(.198-k*.037,.0125,.73-k*.14);
   const mesh=new T.Mesh(box,new T.MeshBasicMaterial({color:k===1?0xff9d54:k===0?0x98c8ee:0xffdfb1}));
   mesh.position.y=.013+k*.043;boat.add(mesh)
  }
  const col=new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(.147,.09,.602)),new T.LineBasicMaterial({color:j%4?0x8ababf:0xe69449,transparent:true,opacity:.73}));col.position.y=.058;boat.add(col);
  boat.scale.setScalar(.46+.40*(j%3)/2);
  w.scene.add(boat);boats.push(boat)
 }
 return t=>boats.forEach((o,j)=>{
   const side=j%2===1?1:-1,f=((.016+j*.0611+.0181*Math.sin(j*3.67)+side*t*(.0027-.00032*(j%4)))%1+1)%1;
   let k=Math.floor(f*310),v=sample[k].clone().lerp(sample[k+1],f*310-k);
   const d=sample[k+1].clone().sub(sample[k]).normalize().multiplyScalar(side);
   o.position.copy(v);o.position.x+=d.z*1.07;o.position.z-=d.x*1.07;
   o.rotation.y=Math.atan2(-d.x,-d.z);o.visible=f>.01&&f<.986
 })
}
