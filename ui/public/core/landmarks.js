// Sculpted as layers of points and luminous steel. One unit here is one metre.
const pi=Math.PI,tau=pi*2,{sin,cos,abs,min,max,sqrt,pow}=Math;
const air=[.58,.788,1],shell=[.9,.938,1],gold=[1,.535,.21],peach=[1,.818,.65],ruby=[1,.129,.05],red=[1,.385,.193],violet=[.57,.53,1],night=[.023,.038,.067];
import {pearl,shanghai,bund} from './city-anchors.js';
export function monuments({dot,line,face,glint,random}){
 function blend(p,q,t){return [p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t,p[2]+(q[2]-p[2])*t]}
 function cord(p,q,c,k,step=2.85,d=.73){
  const n=Math.min(104,Math.ceil(Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])/step));
  if(k>0)line(p,q,c,k);
  for(let i=0;i<n;i++)dot(...blend(p,q,i/n),c,1.15+random()*.72,d*(.24+random()*.96))
 }
 function hoop(f,n,c,k,d0=.16){
  let p=f(0);for(let i=1;i<=n;i++){let q=f(tau*i/n);if(k)line(p,q,c,k);
   if(d0>0)dot(...q,c,1.72,d0*(.24+random()));p=q
  }
 }
 function wrap(fn,n,m,k=1){
  for(let i=0;i<n;i++)for(let j=0;j<m;j++){
   const a=i/n*tau,b=(i+1)/n*tau,y=j/m,z=(j+1)/m;
   face(fn(a,y),fn(b,y),fn(b,z),fn(a,z),night,k*(.68+.39*cos(a+3.5)))
  }
 }
 function pipe(a,b,r,s,c,k,n=16,spiral=0){
  const f=(u,t)=>{const v=blend(a,b,t),R=r+(s-r)*t;v[0]+=R*cos(u+t*spiral);v[2]+=R*sin(u+t*spiral);return v};
  wrap(f,n,3);
  for(let i=0;i<n;i++){
   const u=i/n*tau;
   if(!spiral)cord(f(u,0),f(u,1),c,k*.23,3.7,k*.45);
   else for(let j=0;j<34;j++)line(f(u,j/34),f(u,(j+1)/34),c,k*.15);
  }
  hoop(u=>f(u,1),n,shell,.2,.41);
 }
 function sphere([x,y,z],r,n,k=1,frost=false){
  const f=(u,t)=>[x+r*sin(pi*t)*cos(u),y-r*cos(pi*t),z+r*sin(pi*t)*sin(u)];
  wrap(f,n,n/2,1.23);
  for(let j=1;j<n;j++){
   const t=j/n,lit=abs(t-.5)<.075;
   const c=frost?air:lit?peach:t>.65?air:red;
   hoop(u=>f(u,t),n,c,k*(lit?.138:.044),k*(lit?.53:.28));
   for(let i=0;i<n;i++){
    const u=tau*(i+.5*(j%2))/n;
    if(t>.21&&t<.8)line(f(u,t),f(u+pi/n,(j+1)/n),frost?peach:shell,.072*k);
    if(i%6===0)line(f(u,t),f(u-pi/n,(j+1)/n),shell,.118*k)
   }
  }
  for(let s of [-.185,-.069,.069,.185])hoop(u=>f(u,.5+s),n,shell,.24*k,.45*k)
 }
 // Oriental Pearl. Three slanted buttresses and paired observation spheres.
 {
  const {x,z,observation}=pearl,at=h=>[x,h,z],leg=(a,h,r)=>[x+r*cos(a),h,z+r*sin(a)];
  for(let i=0;i<3;i++){
   const a=i*tau/3+.41;
   pipe(leg(a,0,67),leg(a,94,12),5.4,4.7,shell,.9);
   pipe(leg(a,0,12),leg(a,304,10),4.6,4.2,air,.91);
   for(let j=0;j<5;j++)sphere(leg(a,147+j*26,11),6.3,10,.64,true)
  }
  pipe(at(0),at(343),6,5.8,shell,.78);
  for(let i=0;i<6;i++)hoop(a=>leg(a,5+i*2,63-i*3),112,peach,.24,.5);
  sphere(at(93),27,42,1.05);
  sphere(at(observation),23.8,42,1.06);
  sphere(at(342),8.5,22,.88);
  pipe(at(296),at(362),5.6,3.3,shell,.86,12);
  pipe(at(354),at(408),3.35,1.84,ruby,.81,8);
  pipe(at(408),at(468),1.58,.42,shell,.91,5);
  for(let h=365;h<461;h+=14)glint(at(h),h%4===1?ruby:shell,.41,5);
  glint(at(468),ruby,1.67,13.7);glint(at(356),shell,.61,8.5)
 }
 // Shanghai Tower. Smooth 120° rotation and a separate, illuminated interior core.
 {
  const {x,z,roof,crown}=shanghai;
  function pos(a,t,o=0){
   const r=(47-18*t)*(1+.128*cos(3*a)+.018*cos(6*a))+o,u=a-t*tau/3+.24;
   return [x+cos(u)*r,3+(roof-3+crown*cos(a-.55)*t**6)*t,z+sin(u)*r]
  }
  wrap(pos,72,50,1.08);
  for(let k=0;k<116;k++){
   const t=k/116,lit=k%13===0,hot=k>111;
   hoop(u=>pos(u,t,.14),76,hot?gold:lit?peach:air,hot?.18:lit?.152:.035,lit?.47:0)
  }
  for(let i=0;i<102;i++){
   const a=i*tau/102;
   for(let j=0;j<112;j++){
    const t=j/112,q=pos(a,t,.3),b=pos(a,(j+1)/112,.3);
    if(i%2===0)line(q,b,(i%17<2?shell:air),i%17<2?.21:.093);
    const shining=random()<.166;dot(...q,j>107?gold:shining?(random()>.69?peach:shell):air,shining?1.91:1.37,shining?.55+random()*.36:.055+random()*.24);
    if(i%17===0&&j%13===0)glint(q,shell,.32,4.41)
   }
  }
  for(let t of [.989,.999,1])hoop(a=>pos(a,t,.36),96,t===1?shell:gold,.45,.64);
  pipe([x,4,z],[x,580,z],24,16,peach,.66,32);
  for(let j=0;j<5;j++)hoop(a=>[x+19*cos(a),581+5*j,z+19*sin(a)],39,peach,.21,.41);
  glint(pos(.55,1),ruby,1.11,10.41)
 }

 function boxy(x,z,a,b,h,y,d,u,c,k,step=5){
  function at(s,t,v){let r=h+(y-h)*v;let w=a+(d-a)*v,f=b+(d*b/a-b)*v;return [x+s*w*cos(u)-t*f*sin(u),r,z+s*w*sin(u)+t*f*cos(u)]}
  for(let side of [-1,1])for(let dim of [0,1]){
   const f=(s,t)=>dim?at(s,side,t):at(side,s,t);
   face(f(-1,0),f(-1,1),f(1,1),f(1,0),night,k);
   cord(f(-1,1),f(1,1),shell,.19*k,3,k*.49);
   cord(f(-1,0),f(-1,1),c,.21*k,4,k*.42);
   let n=max(2,Math.ceil((y-h)/step));
   for(let l=0;l<n;l++){
    if(l%2)line(f(-1,l/n),f(1,l/n),c,k*.107);
    for(let j=-6;j<6;j++)dot(...f(j/6,l/n),random()<.36?peach:c,1.6,k*(.1+.52*random()));
   }
  }
  face(at(-1,-1,1),at(-1,1,1),at(1,1,1),at(1,-1,1),night,1.61);
  return at
 }
 // Tapered blades and open trapezoid at the top of the SWFC.
 {
  let x=432,z=47,u=-.62;
  function pos(t,h,s){
   const D=h/492,w=31.5+10.2*D*D,b=31.5-25.5*D;
   return [x+w*t*cos(u)-s*b*sin(u),h,z+w*t*sin(u)+s*b*cos(u)]
  }
  for(let s of [-1,1]){
   for(let k=0;k<96;k++){
    const h=492*k/96,end=492*(k+1)/96,q=t=>pos(t,h,s),r=t=>pos(t,end,s);
    const inside=k>=84&&k<93,step=t=>.43+.28*(t-84)/9;
    for(const j of [-1,1]){
     let a=inside?step(k)*j:0,b=inside?step(k+1)*j:0;
     face(q(a),r(b),r(j),q(j),night,1.38);
     if(inside)cord(q(a),r(b),peach,.46,2.92,.56);
     line(q(a),q(j),air,k%4?.104:.18);
     if(k===84||k===93||k===95)cord(q(0),q(j),shell,.338,3.1,.58);
     for(let l=1;l<=13;l++){const t=l/13*j;if(abs(t)<abs(a))continue;
      dot(...q(t),random()<.24?peach:air,1.73,.11+random()*.52);
      if(l%3===1)line(q(t),r(t),shell,(l===13?.38:.116))
     }
    }
    face(q(1),r(1),pos(1,end,-s),pos(1,h,-s),night,1.2);
    cord(q(1),pos(1,h,-s),air,.093,4.52,.26);
    cord(q(-1),pos(-1,h,-s),air,.08,4.52,.28);
    if(k%3===0)line(q(-1),pos(-1,end,-s),shell,.17)
   }
   glint(pos(s,492,-1),ruby,.92,8)
  }
 }
 // Jin Mao, in diminishing tiers with an octagonal lantern.
 {
  let x=277,z=-28,u=-.42,y=4;
  for(let j=0;j<10;j++){
   const dy=[72,56,46,39,32,28,24,20,16,14][j],r=31-1.45*j;
   boxy(x,z,r,r,y,y+dy, r-.32,u,shell,1.16);
   boxy(x,z,r*.82,r*.82,y,y+dy+4,r*.76,u+pi*.25,peach,1.14);
   for(let a=0;a<8;a++){const ang=u+pi*a*.25;
    const f=(h,o)=>[x+cos(ang)*r*o,h,z+sin(ang)*r*o];
    cord(f(y,1.12),f(y+dy+6,1.08),peach,.32,3,.62);
    if(j%2===0)glint(f(y+dy,1.1),gold,.44,5.47)
   }y+=dy;
  }
  pipe([x,y,z],[x,383,z],18,6,peach,.94,16);pipe([x,383,z],[x,420.5,z],4,.8,shell,.84,9);
  for(let k=0;k<6;k++)hoop(a=>[x+cos(a)*(19-k*2),y+k*4,z+sin(a)*(19-k*2)],32,peach,.27,.64);
  glint([x,420.5,z],ruby,1,8)
 }
 // The Bund clock and riverfront portico.
 {
  const {x,z,roof}=bund;boxy(x-27,z,35,26,.5,29,35,-.18,peach,.88);
  boxy(x,z,12,13,24,58,11,-.18,peach,1.12);
  boxy(x,z,13,13,58,63,13,-.18,gold,.88);
  boxy(x,z,11,11,63,78,11,-.18,shell,1);
  boxy(x,z,12,12,78,83,10,-.18,gold,1.);
  boxy(x,z,9,9,83,roof,3,-.18,peach,1.);
  for(let m=0;m<4;m++){
   const u=m*pi/2-.18,clk=(h,q)=>[x+11.22*cos(u)-q*sin(u),70.5+h,z+11.22*sin(u)+q*cos(u)];
   hoop(a=>clk(cos(a)*5.2,sin(a)*5.2),34,peach,.42,.35);
   line(clk(0,0),clk(3,1),peach,.7);line(clk(0,0),clk(-1,3.8),peach,.65);
  }
  for(let i=-3;i<=3;i++)cord([x+9,1,z+i*6.7],[x+9,24,z+i*6.7],gold,.22,3,.56);
  glint([x,roof,z],gold,.9,7);
 }
 // Twin glass spheres at the international convention centre.
 boxy(-580,-499,72,30,.8,32,70,-.55,air,.81);
 for(let s of [-1,1])sphere([-580+63*s,32,-499-37*s],21,26,.78,true)
}
