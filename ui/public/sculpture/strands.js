import {canvasOf,ease,seedOf,specimen,illuminate,ink,gradient,fonts} from './luminous.js';
const clamp=v=>Math.min(1,Math.max(v,0));
const mixes=[
 ['#72dfff','#70f8ef','#c3fffc','#94b3ff','#ebedff'],
 ['#84e1ff','#b39bff','#d9cbff','#f6c3ff','#ede7ff'],
 ['#bdbbff','#f9a0d3','#e6b5ff','#ffc9ec','#f9f0ff']
];
function veil(c,x,y,w,h,a,tone){
 c.save();c.translate(x,y);c.scale(w,h);
 const g=c.createRadialGradient(0,0,0,0,0,1);
 for(const [p,k] of [[0,1],[.37,.93],[.59,.7],[.8,.21],[1,0]])g.addColorStop(p,'rgba('+tone+','+a*k+')');
 c.fillStyle=g;c.fillRect(-1,-1,2,2);c.restore()
}
function clip(value,n){
 const list=[...value];return list.length<=n?value:list.slice(0,n-1).join('')+'…'
}
function build(node,minor){
 const index=Number(node.dataset.v||0);
 const rand=seedOf(4232+index*7428);
 const d=innerWidth<760?.72:innerWidth<1190?.87:1;
 const name=minor?node.getAttribute('aria-label'):node.dataset.name;
 const sub=minor?'':node.dataset.sub;
 const type=minor?'':node.dataset.kind.replace(/\s+/g,' ');
 const label=specimen(clip(name,minor?6:9),minor?19:name.length>=7?20:name.length>=5?25:30,minor?1.65:4,'500',index===2?3:2);
 const r0=Number(node.dataset.radius||0)/d;
 const b=node.getBoundingClientRect(),cx=b.left+b.width/2,cy=b.top+b.height/2;
 const radius=r0*d,site=node.classList.contains('launch')&&index>0;
 const centre=node.dataset.stage==='summary';
 // The four outer captions prefer the unoccupied sky outside their own leaf.
 // On narrow layouts score both sides against other live targets and the HUD.
 const R=minor?Math.max(126,label.w+17):Math.max(199,label.w+28);
 const defaultL=minor?48:Math.min(260,(site?79:67)+r0*(site?1.04:.92));
 
 const start=minor?27:44,mid=minor?87:226;
 const h=minor?165:354;
 const margin=Math.max(12,innerWidth*.018);
 const other=Array.from(document.querySelectorAll('.launch:not([hidden])')).filter(el=>el!==node).map(el=>el.getBoundingClientRect());
 const shape=[];
 const obstacles=[...document.querySelectorAll('.mark,.upper,.now,.low,.end,.pages')].filter(k=>k.getClientRects().length>0).map(k=>k.getBoundingClientRect());
 for(const dir of [-1,1]){
  const room=dir===1?innerWidth-cx-margin:cx-margin;
  for(const ratio of [1,.88,.78,.65]){
   const factor=d*ratio;
   if(factor<.51&&ratio<1)continue;
   const L=Math.max(34+radius*.65,Math.min(defaultL,room/factor-R-18));
   const X=L+R/2;
   const target=centre?9:minor?30:site?54+.087*r0:54+.24*r0;
   for(const reach of [target,42,19,0,95])for(const sign of [1,-1]){
    const Y=-Math.min(100,reach);
    const px=cx+dir*X*factor,py=cy+sign*(Y-8)*factor;
    const rx=(R*.5+10)*factor,ry=(minor?32:52)*factor;
    const padding=Math.max(28,Math.min(49,innerHeight*.051));
    const loss=Math.max(0,rx+margin-px,px+rx+margin-innerWidth,ry+5-py,py+ry+5-innerHeight);
    let cost=loss*110+66*(1-ratio)+.11*Math.abs(reach-target)+.081*Math.abs(L-defaultL);
    if(site){
     if((dir===1)!==(cx>innerWidth*.5))cost+=14;
     if((sign===1)!==(cy<innerHeight*.5))cost+=4;
    }else cost+=(dir===1?0:1.2)+(sign===1?0:1);
    for(const e of other){
     const ax=Math.max(0,Math.abs(px-e.x-e.width*.5)-rx);
     const ay=Math.max(0,Math.abs(py-e.y-e.height*.5)-ry);
     cost+=Math.max(0,e.width*.67+padding-Math.hypot(ax,ay))*11
    }
    for(const o of obstacles){
     const gap=Math.max(Math.abs(px-o.x-o.width*.5)-o.width*.5-rx,Math.abs(py-o.y-o.height*.5)-o.height*.5-ry);
     cost+=Math.max(0,padding+3-gap)*5;
    }
    shape.push({cost,L,X,Y,flip:dir,below:-sign,scale:factor})
   }
  }
 }
 const {L,X,Y,flip,below,scale}=shape.sort((l,r)=>l.cost-r.cost)[0];
 const w=L+R+(minor?113:151);
 const c=canvasOf(w,h,1.75);
 c.c.className='threads';
 const dy=-below;
 Object.assign(c.c.style,{width:w*scale+'px',height:h*scale+'px',left:'calc(50% - '+((flip===1?start:w-start)*scale)+'px)',top:'calc(50% - '+((dy===1?mid:h-mid)*scale)+'px)'});
 node.appendChild(c.c);
 c.c.dataset.letter=label.w+'';
 c.c.dataset.footprint=JSON.stringify({x:flip*X*scale,y:dy*(Y-8)*scale,width:R*scale,height:(minor?45:110)*scale});
 const tracks=Array.from({length:minor?7:15},(_,n)=>{
   const sector=n%3,dir=sector===0?-1:sector===1?1:0;
   return {dir,f:rand(),r:rand(),bias:rand()*6.28,w:.8+1.6*rand(),n}
 });
 const pollen=Array.from({length:minor?370:1340},(_,i)=>({a:rand(),b:rand(),s:rand(),r:rand(),phi:rand()*6.28,n:i%tracks.length}));
 return {node,index,minor,stage:node.dataset.stage,vw:innerWidth,vh:innerHeight,tip:0,state:'gather',flip,dy,tracks,pollen,start,mid,L,R,X,Y,label,type,sub,...c};
}
const smooth=(t)=>t*t*(3-2*t);
const cache=new Map();
function paint(slot,t,power){
 const {ctx:c,w,h,tip:p,minor,index,flip,dy,start,mid,X,Y,L,R,label,tracks,pollen}=slot;
 const colors=mixes[index%3];
 const bright=1+.24*power+.13*Math.sin(t*4.6);
 const breath=.59*Math.sin(t*1.78)+.3*Math.sin(t*2.09+.65);
 const reveal=ease(.18,.88,p),formed=ease(.43,.973,p);
 const sy=minor?.64:1;
 c.clearRect(0,0,w,h);c.save();
 c.translate(flip>0?start:w-start,dy>0?mid:h-mid);c.scale(flip,dy);
 // A cloud of colour forms only where the grains will become legible.
 const xCloud=(X-6)*(1-.3*(1-reveal));
 const yCloud=Y+.8*breath;
 if(reveal>.002){
    veil(c,xCloud,yCloud,R*1.066*(.73+.27*reveal),sy*105,reveal*.6,'22,29,82');
    veil(c,X+7,yCloud+5,R*.705,sy*73,reveal*.86,'20,25,73');
    veil(c,L*.77,Y*.54,71*sy,35*sy,reveal*.36,'30,35,106');
 }
 // Cubic filaments grow from the same point. Different tangents separate them
 // from a single straight callout. The last grains slow down inside the letters.
 function path(tr,a){
   let z=clamp(a),edge=tr.dir,run=ease(.25,.87,z);
   const x0=minor?0:Math.max(0,(L-68)*.28),x1=.56*L+tr.r*.22*L,x2=L*.55+12*tr.r,x3=L+12;
   const y0=0,y1=(8+16*tr.f+edge*10)*sy,y2=Y-10*tr.r+edge*9*sy,y3=Y+edge*18*sy;
   const u=1-z;
   let x=x0*u*u*u+3*x1*z*u*u+3*x2*z*z*u+x3*z*z*z;
   let y=y0*u*u*u+3*y1*z*u*u+3*y2*z*z*u+y3*z*z*z;
   const bump=Math.sin(3.14159*z);
   y+=bump*sy*((3+tr.r*6)*Math.sin(z*5.26+t*1.92+tr.bias*.23)+2*Math.sin(tr.bias+z*11+t*2.71));
   x+=bump*(tr.f-.5)*12*sy;
   if(a>1){
     const b=clamp(a-1);
     x+=b*(R-8+tr.r*24);
     y+=sy*(edge*(14*Math.sin(b*3.14)+b*5)+(.56-tr.f)*11*Math.sin(3.9*b+t+tr.bias)
        +3*b*Math.sin(7*b+t+tr.bias)+4.2*Math.sin(5*b+.28*t));
   }
   return [x,y]
 }
 c.globalCompositeOperation='lighter';
 const transition=ease(.055,.31,p);
 for(const tr of tracks){
   const end=clamp((p-.14*tr.f)/(.71+.12*tr.r))*(1.37+.46*tr.r);
   const press=.87+.36*Math.cos(tr.bias+.97*t);
   c.beginPath();
   const steps=60;
   for(let n=0;n<=steps;n++){
     const a=n/steps*end;
     let [x,y]=path(tr,a);
     if(n===0)c.moveTo(x,y);else c.lineTo(x,y);
   }
   const g=c.createLinearGradient(0,0,L+R,0);
   g.addColorStop(0,colors[0]);g.addColorStop(.22,colors[tr.n%4]);g.addColorStop(.38,colors[1]);
   g.addColorStop(.58,colors[2]+'37');g.addColorStop(.91,colors[1]+'05');g.addColorStop(1,colors[2]+'00');
   c.strokeStyle=g;c.lineWidth=tr.w*.41;
   c.globalAlpha=transition*press*(tr.dir?.28:.13);
   c.stroke();
   if(tr.n%3===0){c.globalAlpha=transition*.13;c.lineWidth=tr.w*3;c.stroke()}
 }
 for(const q of pollen){
   const tr=tracks[q.n],len=q.a*1.98;
   if(len>p*2.68)continue;
   const bloom=ease(len*.37,len*.37+.12,p);
   const bow=Math.max(.065,Math.min(1,2.0-len));
   const [x,y]=path(tr,len);
   const spread=(.62+q.r**3*21)*sy*(.38+.63*len);
   let f=.52+.44*Math.cos(q.phi+2.2*t);
   const shot=.6+.4*Math.cos(11*len-6.5*t+q.n*.2);
   const px=.62+q.s**3*1.58;
   c.fillStyle=colors[q.n%5];
   c.globalAlpha=clamp(bloom*bright*bow*(.27+.67*f+.29*shot)*(1.-q.r*.39)*(tr.dir?1:.24));
   c.fillRect(x+Math.cos(q.phi+t*.24)*spread,y+Math.sin(q.phi+t*.51)*spread,px,px)
 }
 const cx=X,cy=Y+(minor?0:-8);
 const leadColor=colors[2];
 // Dissolve the same set of letter grains back along their incoming filaments.
 const ls=label.dots;
 const ox=-label.w*.5,oy=-label.h*.5;
 if(p<.98&&p>.09){
   for(let m=0;m<ls.length;m++){
     const q=ls[m],x=ox+q.x,y=oy+q.y;
     const v=(p-.112-.112*q.u-.143*(q.x/label.w))/.661;
     if(v<=0)continue;
     const tr=tracks[m%tracks.length],arc=ease(.57,1,v);
     let [a,b]=path(tr,Math.min(1.26,1.52*smooth(clamp(v))));
     const f=1-arc;
     const spread=Math.sin(clamp(v)*3.14159);
     const X0=a*f+(cx+flip*x)*arc+12*spread*(q.r-.5);
     const Y0=b*f+(cy+dy*y)*arc+sy*spread*13*(q.p-.5);
     c.globalAlpha=clamp(q.a*transition*(.025+.34*arc)*(1.-formed));
     c.fillStyle=q.tint;c.fillRect(X0,Y0,.95,.95);
   }
 }
 const focus=ease(.48,.981,p);
 const blur=6.1*(1.-focus);
 slot.c.dataset.clarity=focus.toFixed(3);
 if(formed>.002){
   const a=slot.wordPlane||(slot.wordPlane=canvasOf(Math.ceil(R+40),136));
   const txt=a.ctx;
   txt.clearRect(0,0,a.w,a.h);txt.save();txt.translate(a.w*.5,a.h*.5);
   const reveal2=ease(.61,.997,p);
   illuminate(txt,label,ox,oy,t,power,formed,.66);
   if(!minor){
     const stamp=slot.type.trim(),sub=clip(slot.sub,13);
     txt.fillStyle=gradient(txt,-65,0,130,0,[colors[0],'#f0efff',colors[3]]);
     txt.globalAlpha=reveal2*.99;
     ink(txt,stamp,11.8,'500',2.8,0,-30,'center');
     txt.fillStyle='#e1e8ff';txt.globalAlpha=reveal2*.985;
     ink(txt,sub,14.8,'500',1.67,0,30,'center');
   }
   txt.restore();
   c.save();c.translate(cx,cy);c.scale(flip,dy);
   c.globalCompositeOperation='source-over';c.globalAlpha=1;
   if(blur>.035)c.filter='blur('+(blur*1.75).toFixed(2)+'px)';
   c.drawImage(a.c,-a.w*.5,-a.h*.5,a.w,a.h);
   c.restore()
 }
 c.restore()
}
// Delay speculative labels, never a direct click. Permit normal wrist tremor.
let pointer={x:-1,y:-1},intent=null;
export function witness(e){
 pointer.x=e.clientX;pointer.y=e.clientY
}
function intended(el,unattended){
 if(unattended)return true;
 const now=performance.now();
 if(!el){intent=null;return false}
 const keyboard=el.matches(':focus-visible');
 if(!intent||intent.el!==el||(!intent.shown&&!keyboard&&Math.hypot(intent.x-pointer.x,intent.y-pointer.y)>8)){
    intent={el,x:pointer.x,y:pointer.y,at:now,shown:false};
 }
 if(keyboard||now-intent.at>=820)intent.shown=true;
 return intent.shown
}
export function nomenclature(t,level,reduce,manual,reset,dt,chosen,active){
 if(reset){intent=null;for(const a of cache.values()){delete a.node.dataset.pull;a.c.remove()}cache.clear();return}
 const visible=intended(chosen[0],manual);
 if(!visible)chosen=[];
 for(const node of chosen){
   const last=cache.get(node);
   if(last&&(last.stage!==node.dataset.stage||last.vw!==innerWidth||last.vh!==innerHeight)){
    last.c.remove();cache.delete(node)
   }
   if(!cache.has(node))cache.set(node,build(node,node.classList.contains('bud')))
 }
 for(const [node,a] of cache){
  if(!node.isConnected||node.hidden||node.dataset.stage!==a.stage||a.vw!==innerWidth||a.vh!==innerHeight){a.c.remove();cache.delete(node);continue}
  const live=chosen.includes(node);
  const delta=live?(a.minor?dt/1.08:dt/1.46):-dt/.69;
  a.tip=reduce||manual?(live?1:0):clamp(a.tip+delta);
  a.state=live?a.tip===1?'formed':'gather':'return';
  if(a.tip>.00001){
    a.c.dataset.phase=a.tip.toFixed(3);
    node.dataset.pull=a.state;
    paint(a,t,level)
  }else{
    delete node.dataset.pull;
    a.c.remove();cache.delete(node)
  }
 }
}