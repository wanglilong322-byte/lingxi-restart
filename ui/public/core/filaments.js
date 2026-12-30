// A filament, its satellites, conducting particles and surrounding dust all live on one 3D curve.
// Coordinates are the angular half-width and half-height. The last axis is fractional depth.
// Each bend has its own tangent, so forks separate and rejoin locally rather than all going to one hub.
import {rng,sm,limit,mix,pi} from './current.js';
const {sin,cos,pow,hypot,abs,exp}=Math;
const a=1.68;
const length=(p,q)=>hypot((p[0]-q[0])*a,p[1]-q[1],p[2]-q[2]);
const blend=(p,q,s)=>[mix(p[0],q[0],s),mix(p[1],q[1],s),mix(p[2],q[2],s)];
function cardinal(points,gain=.405){
 const ns=points.length-1;
 return u=>{
  const t=limit(u)*ns,j=Math.min(ns-1,Math.floor(t)),v=t-j,w=1-v;
  const A=points[Math.max(0,j-1)],B=points[j],C=points[j+1],D=points[Math.min(ns,j+2)];
  const span=length(B,C),kb=gain*span/Math.max(.01,.5*(span+length(A,B))),kc=gain*span/Math.max(.01,.5*(span+length(C,D)));
  const at=i=>B[i]*w*w*(1+2*v)+C[i]*v*v*(3-2*v)+w*w*v*kb*(C[i]-A[i])-w*v*v*kc*(D[i]-B[i]);
  return [at(0),at(1),at(2)]
 }
}
const shift=(p,dx,dy,dz)=>[p[0]+dx/a,p[1]+dy,p[2]+dz];
const smoothPulse=(f,at,dev)=>exp(-(((f-at)/dev)**2));
export function filaments(far,knots,kit) {
 const rnd=rng(far?760555:41367),R=(m,n)=>mix(m,n,rnd()),N=()=>rnd()+rnd()+rnd()-1.5;
 const {spark,light,trail,run,fog}=kit;
 const protect=p=>sm(far?.29:.198,far?.63:.445,hypot(p[0]*a,p[1]));
 // Scattering increases where a filament opens out. Short waves of structure pass through the star cloud.
 function stream(nodes,arm,energy,depth,seed,velocity,tint,wind=.033,group=0) {
  const points=nodes.map((p,i)=>[p[0],p[1],p[2]??depth+.024*sin(i*2.7+seed*17)]);
  const curve=cardinal(points);
  const at=u=>{
    const p=curve(u),q=curve(u+.002),b=curve(u-.002);
    const slope=Math.atan2(q[1]-b[1],(q[0]-b[0])*a);
    const k=seed*79+75*u;
    const wav=wind*Math.sin(pi*u)*(.44*sin(.39*k)+.23*cos(.92*k)+.084*sin(2.21*k+.24)+.045*cos(4.15*k));
    return shift(p,-wav*sin(slope),wav*cos(slope),.17*wav*sin(.66*k))
  };
  const size=points.slice(1).reduce((s,p,i)=>s+length(p,points[i]),0);
  const count=Math.max(18,Math.min(1700,Math.ceil(size/(velocity?.0046:.0086))));
  const period=R(.345,.58),hot1=R(.14,.44),hot2=R(.57,.85),chi=R(0,pi);
  let prev=null,prevG=0,road=seed,d=0,cd=R(.007,.04);
  for(let i=0;i<=count;i++){
   const f=i/count,p=at(f),prevRoad=road;
   const dist=prev?length(prev,p):0;d+=dist;road+=dist*period;
   const cluster=.5+.64*smoothPulse(f,hot1,.113)+.49*smoothPulse(f,hot2,.084)+.28*cos(d*7.3+chi);
   const fade=sm(0,.115,f)*sm(1,.838,f);
   const env=protect(p)*sm(1.42,.99,abs(p[0]))*sm(1.48,1.03,abs(p[1]));
   const strength=(.26+.74*fade)*env*energy;
   const g=strength*(.29+.71*cluster)*(.615+.286*cos(d*19.6+seed*45)+.098*sin(d*32));
   if(prev)trail(prev,p,prevG,g,tint,seed,prevRoad,road,velocity,arm);
   if(velocity)run(p,env*energy*sm(0,.097,f)*sm(1,.904,f),tint,seed,road,velocity,arm,i);
   if(d>=cd){
    cd=d+R(.011,.05)/(.65+.63*cluster);
    light(p,R(.8,2.71),strength*R(.39,1.31),tint,seed,road,velocity,arm);
    if(rnd()<.098*cluster)spark(p,R(6,19),strength*R(.3,1.06),rnd()<.18?.76:tint,arm,road,velocity,seed);
   }
   if(i%3===1&&rnd()<.61){
    let breadth=R(.042,.127)*(.51+.86*cluster);
    let pt=shift(p,N()*breadth,N()*breadth,N()*.028);
    fog(pt,R(13,62)*(.55+cluster*.54),strength*cluster*R(.014,.070),tint,seed,arm)
   }
   // Granules and faint stellar nurseries follow the same curvature as the pulses.
   const granules=cluster*energy*(far?6.3:5.6)*R(.37,1.27);
   for(let j=0;j<granules;j++){
    const dev=(.005+.062*rnd()**2)*(.64+.67*cluster);
    const pt=shift(p,N()*dev,N()*dev,.35*N()*dev);
    const q=rnd();
    light(pt,.57+1.64*q**3,strength*(.11+.95*q*q)*(.32+.7*cluster),rnd()<.069?.88:tint,rnd(),road+.03*N(),velocity,arm)
   }
   prev=p;prevG=g
  }
  if(!group)return at;
  // Short paths fork from one local piece of the current and terminate before the next basin.
  for(let j=0;j<group;j++){
   const v=(j+rnd()*.74+.13)/group;
   const f0=limit(.025+v*.82),f1=Math.min(.988,f0+R(.106,.336));
   const p=at(f0),q=at(f1),theta=Math.atan2(q[1]-p[1],(q[0]-p[0])*a);
   const sign=j%2===1?1:-1;
   const rise=R(.036,.153)*sign;
   const arc=(k,extra)=>shift(at(mix(f0,f1,k)),-sin(theta)*extra*rise,cos(theta)*extra*rise,extra*.019*sign);
   const split=j%3===1;
   const way=[p,arc(.19,.29),arc(.42,1),arc(.62,.88),arc(.84,split?1.59:.51),arc(1,split?1.85:0)];
   const child=stream(way,arm,energy*R(.38,.73),depth,rnd(),j===2?-velocity*.91:0,tint,.013);
   const mid=way[split?5:2];
   if(rnd()<.85)spark(mid,R(11,27),energy*R(.38,1.01)*protect(mid),rnd()<.18?.91:tint,arm,rnd(),0,rnd());
   if(j%2===0){
     const b=child(.37);
     stream([b,arc(.485,1.34),arc(.67,1.94),arc(.75,2.12)],arm,energy*.32,depth,rnd(),0,tint,.012);
   }
  }
  return at
 }
 const channels=[];
 function current(nodes,arm,w,z,v,tone,wind,rays){
   let path=stream(nodes,arm,w,z,rnd(),v,tone,wind,rays);channels.push(path);return path
 }
 function bridge(i,x,j,y,arm,w,bow,speed=0,heat=0){
  const p=channels[i](x),q=channels[j](y);
  const a1=Math.atan2(q[1]-p[1],(q[0]-p[0])*a);
  const k=(f,m)=>shift(blend(p,q,f),-sin(a1)*bow*m,cos(a1)*bow*m,.025*m);
  const cloud=stream([p,k(.18,.25),k(.44,1),k(.7,.67),q],arm,w,0,rnd(),speed,heat,.022,1);
  if(w>.299)spark(cloud(.48),R(16,33),w*1.38,heat,arm,rnd(),0,rnd())
 }
 if(far){
  // Long, off-centre sweeps. The directions alternate, so not all motions or lines lead inward.
  const left=[-.566,-.195,.028],right=[.586,.381,.046];
  current([[-1.35,.36],[-1.1,.301],[-.951,.157],[-.792,.111],[-.643,-.069],left,[-.498,-.318],[-.357,-.367],[-.206,-.245],[-.134,-.216]],3,.68,-.02,.103,.05,.042,8);
  current([[-1.04,-1.26],[-.88,-.88],[-.721,-.722],[-.643,-.47],left,[-.51,-.021],[-.393,.094],[-.326,.233],[-.159,.319]],0,.41,.045,-.097,.05,.046,6);
  current([[.129,.22],[.249,.236],[.38,.39],right,[.719,.256],[.85,.267],[1.12,.63],[1.34,.613]],1,.69,.032,-.108,.06,.044,7);
  current([[.24,1.25],[.334,.916],[.53,.653],right,[.644,.127],[.759,-.011],[.893,-.074],[1.063,.04]],1,.46,-.11,.114,.025,.04,6);
  current([[-1.21,.946],[-.933,.555],[-.804,.545],[-.612,.657],[-.426,.553],[-.23,.569],[-.002,.856],[.046,1.24]],0,.48,-.118,.106,.04,.035,7);
  current([[1.28,-.731],[1.014,-.516],[.849,-.613],[.657,-.487],[.449,-.478],[.272,-.618],[.167,-.928],[.018,-1.165]],2,.55,.055,-.094,.065,.037,6);
  current([[-1.25,-.49],[-.817,-.43],[-.545,-.536],[-.398,-.779],[-.257,-.83],[.013,-.625],[.122,-.645],[.297,-.411],[.522,-.171],[.639,.142]],3,.37,-.159,0,.08,.051,6);
  current([[-.731,1.163],[-.541,.925],[-.461,.745],[-.284,.666],[.053,.48],[.202,.54],[.36,.722],[.559,.779],[.8,1.23]],1,.40,.044,-.11,.021,.047,6);
  current([[.755,-1.41],[.702,-.824],[.651,-.633],[.715,-.275],[.862,-.024],[.865,.268],[.777,.651],[.808,.962]],2,.331,-.103,0,.11,.049,8);
  bridge(0,.207,4,.284,0,.421,.131,.129);
  bridge(0,.401,4,.48,0,.244,.171);
  bridge(0,.713,6,.308,3,.345,.116,-.122,.21);
  bridge(1,.231,6,.29,3,.289,-.107);
  bridge(1,.73,4,.392,0,.41,.178,.082);
  bridge(2,.239,7,.696,1,.405,-.157,.164);
  bridge(2,.486,8,.661,1,.32,.13);
  bridge(2,.68,8,.31,2,.285,.204,-.14);
  bridge(5,.572,6,.8,2,.453,-.102);
  bridge(5,.321,6,.888,2,.342,-.189);
  bridge(3,.28,7,.619,1,.26,.14);
  bridge(0,.614,6,.05,3,.23,.15,.093);
  bridge(1,.36,6,.32,3,.22,.206);
  bridge(2,.327,3,.563,1,.25,.107);
  bridge(4,.188,1,.498,0,.19,-.091);
  bridge(6,.401,5,.7,2,.239,-.19);
 }else{
  // A handful of swells following the same tilted spiral as the granular stars. Each
  // interactable point is part of the flow, rather than a pin laid over a separate map.
  const [nw,ne,se,sw]=knots;
  current([[-1.19,-.11],[-.819,-.144],[-.657,-.344],sw,[-.408,-.59],[-.272,-.56],[-.155,-.386],[-.066,-.294],[.13,-.253],[.198,-.116]],3,.82,.025,.125,.074,.027,8);
  current([[-.181,.182],[-.103,.302],[.047,.363],[.205,.516],[.353,.54],ne,[.661,.231],[.81,.184],[1.19,.326]],1,.773,-.028,-.131,.096,.029,8);
  current([[-1.24,.515],[-.981,.463],[-.839,.301],[-.705,.316],nw,[-.489,-.012],[-.453,-.309],[-.318,-.436],[-.21,-.386]],0,.63,-.086,.139,.046,.043,6);
  current([[.231,.264],[.349,.338],[.471,.179],[.494,-.028],se,[.767,-.246],[.938,-.312],[1.27,-.21]],2,.645,.05,.132,.061,.035,6);
  current([[-1.176,-.801],[-.881,-.738],[-.741,-.535],sw,[-.291,-.207],[-.228,.032],[-.341,.24],[-.511,.421],[-.605,.638],[-.581,1.252]],3,.56,-.041,-.109,.024,.027,7);
  current([[.614,-1.29],[.517,-.916],[.494,-.655],[.288,-.379],[.201,-.199],[.189,.115],[.354,.301],ne,[.683,.601],[.911,.641],[1.165,.919]],1,.57,-.079,.097,.047,.024,6);
  current([[-1.29,.614],[-.952,.816],[-.746,.738],[-.441,.542],[-.268,.577],[-.091,.765],[.185,.862],[.341,.82],[.638,.947],[.817,1.19]],0,.42,-.103,-.117,.051,.047,6);
  current([[-.706,-1.34],[-.535,-1.047],[-.371,-.846],[-.165,-.82],[.03,-.646],[.181,-.614],[.329,-.7],[.562,-.678],[.716,-.576],[.91,-.635],[1.248,-.889]],2,.476,.092,.102,.059,.054,7);
  current([[-.88,1.125],[-.806,.781],[-.756,.54],[-.812,.124],[-.741,-.152],[-.824,-.377],[-1.21,-.432]],0,.386,.089,0,.101,.04,4);
  current([[.702,-1.19],[.68,-.817],[.805,-.689],[.774,-.406],[.83,-.032],[.742,.246],[.794,.695],[.699,.902],[.605,1.327]],2,.414,-.074,0,.047,.038,5);
  bridge(0,.152,2,.415,0,.429,-.119,-.149);
  bridge(0,.323,4,.601,3,.418,-.162);
  bridge(0,.396,7,.305,3,.366,.124,.183,.22);
  bridge(0,.589,7,.535,3,.361,.121);
  bridge(1,.379,6,.74,1,.37,.118,-.17,.158);
  bridge(1,.693,3,.274,1,.418,.148,.144);
  bridge(2,.585,4,.831,0,.386,.131,.139);
  bridge(3,.55,5,.271,2,.58,.157,-.159);
  bridge(3,.817,7,.81,2,.39,.141,.143);
  bridge(4,.691,1,.29,0,.479,.151,.113);
  bridge(4,.361,7,.188,3,.301,-.181);
  bridge(5,.621,1,.281,1,.356,-.122);
  bridge(5,.387,0,.772,2,.389,-.202,-.134,.046);
  bridge(6,.32,2,.219,0,.292,.189);
  bridge(6,.526,1,.156,0,.316,-.237,.13);
  bridge(7,.657,5,.365,2,.351,.135);
  bridge(8,.36,2,.281,0,.275,.159);
  bridge(8,.732,4,.247,3,.213,-.174);
  bridge(9,.519,3,.633,2,.36,.112,-.124);
  bridge(9,.743,5,.678,1,.274,.148);
 }
 // Sparse, subdominant star clusters along the curves illuminate, rather than outline, their paths.
 for(let j=0;j<channels.length;j++){
  const axis=channels[j];
  for(let i=0;i<5;i++){
   const u=(i+.24+rnd()*.49)/5,pt=axis(u);
   const z=R(.54,1.11)*protect(pt),arm=j%4;
   const color=rnd()<(far?.245:.167)?.87:.036;
   const large=(j+i*3)%5===3||i===1&&j%2;
   const rad=(large?(far?.146:.106):.064)*R(.72,1.29);
   let p=shift(pt,N()*.038,N()*.053,N()*.071);
   if(!large)p=pt;
   const theta=R(-1.03,1.03),lum=z*(far?1:.78);
   if(z<.005)continue;
   spark(p,large?R(31,53):R(12,30),lum*(large?1.49:.83),color,arm,u,0,rnd());
   if(large){
    fog(p,181,lum*.111,.066,rnd(),arm);
    fog(p,55,lum*.204,color,rnd(),arm)
   }
   const count=(large?665:109)*(far?1.34:.69);
   for(let n=0;n<count;n++){
    const k=rnd(),h=rad*(.21+1.71*rnd()**1.67);
    const y=N()*h*.65,x=N()*h*1.56;
    const q=shift(p,x*cos(theta)-y*sin(theta),x*sin(theta)+y*cos(theta)+.32*x*sin(12*x+u),N()*h*.38);
    const gain=lum*(.17+.95*k**3)*(1.08-h/(2.33*rad))*(large?1:.65);
    light(q,.67+k*k*R(.67,2.21),gain,rnd()<.22?color:.032,rnd(),u+N()*.09,.15,arm);
    if(n%25===0)fog(q,R(9,64),gain*.135,.12,rnd(),arm)
   }
  }
 }
}
