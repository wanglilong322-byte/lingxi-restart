// One optical reticle per projected bell. Everything clickable belongs to the
// original button, including the tether. No timer ever opens a project.
const fit=(v,a,b)=>Math.max(a,Math.min(b,v));
const mix=(a,b,u)=>a+(b-a)*u;
const ease=u=>(u=fit(u,0,1),u*u*(3-2*u));
const fixed=x=>Math.round(x*100)/100;
const cache=new WeakMap();
// The four short shoulders converge on the luminous organ, never its carrier.
const brackets=[0,90,180,270].map(angle=>'<path class="limb" transform="rotate('+angle+')" vector-effect="non-scaling-stroke" d="M-100 -57 V-76 Q-100 -100 -76 -100 H-57"/>').join('');
const echo='<path class="ticks" vector-effect="non-scaling-stroke" d="M0 -102v10 M0 102v-10 M-102 0h10 M102 0h-10"/>';
const jewel='<svg class="species" viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.1"><path d="M5.4 18.4C5 11.7 10.7 6.2 18 6.2S31 11.7 30.6 18.4Q28 21.3 25 19Q22 22 18 19Q14.3 22 11 19Q8 21.3 5.4 18.4Z"/><path d="M9 14c.9-2.3 2.8-4 5-4.5M15 11.4 18 14l3-2.6M18 14v2.4" opacity=".72"/><path d="M11 20c-1.8 3.2 1.4 4.4-.3 6.7M15 20.5c-1.9 3.1 2.4 5.5-.1 9.5M19.6 20.4c1.7 3.3-2.3 4.8.2 8.6M24 20c1.6 2.6-.9 4 1 6.2" opacity=".91"/></svg>';
export function tagFor(q,i,date,esc){
 const name=q.idle?'项目 '+String(i+1).padStart(2,'0'):q.name;
 const state=q.idle?'空闲 · 可新建项目':q.belongs+' · '+date;
 return '<span class="coreSpark" aria-hidden="true"></span><span class="sight" aria-hidden="true">'+
  '<svg class="sightLine" width="1" height="1" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round">'+
   '<g class="optical">'+brackets+echo+'</g>'+
   '<path class="reach" pathLength="1"/><g class="contact"><circle r="5.4" class="spot"/><circle r="2.5" fill="currentColor" stroke="none"/></g>'+
   '<g class="blip"><circle r="6.8" class="rim"/><circle r="2.4" stroke="none" fill="currentColor"/></g>'+
   '<polygon class="passage" fill="transparent" stroke="none"/>'+
  '</svg>'+
  '<span class="locatorInfo">'+jewel+'<span class="waterRule"></span><span class="findings"><span class="specimen">'+esc(name)+'</span><span class="waterMeta">'+esc(state)+'</span></span><svg class="diveArrow" width="9" height="15" viewBox="0 0 9 15"><path d="m1.5 2.5 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg></span></span>';
}
function opticalNodes(b){
 const frame=b.querySelector('.sight'),find=selector=>frame.querySelector(selector);
 const obj={frame,light:b.querySelector('.coreSpark'),card:find('.locatorInfo'),rim:find('.optical'),reach:find('.reach'),origin:find('.contact'),pin:find('.blip'),bridge:find('.passage'),key:'',last:false};
 cache.set(b,obj);return obj
}
// Arrange the read-out in the open water rather than across another project.
// Placement stays on the same side until the display geometry changes.
function locate(q,o,list,W,H){
 const {x,y,r,k}=o;
 const bw=q.card.offsetWidth,bh=q.card.offsetHeight;
 const small=W<745||W<H,edge=small?12:24;
 const low=H-Math.min(small?82:92,H*.14)-bh*.5,high=Math.min(H*.19,small?76:89)+bh*.5;
 const gap=Math.min(.047*W,Math.max(39,r*.33)),opt=x<W*.57?1:-1;
 let choice,best=Infinity;
 for(const side of [opt,-opt]){
  for(const [dr,dy,price] of [[1,-.52,0],[1,-.37,5],[1,.49,10],[.95,-.72,3],[.86,-.99,6],[.83,.93,13],[.52,-1.18,18],[.52,1.18,22],[.27,-1.32,35],[.19,1.38,38]]){
   const wanted=x+side*(r*dr+gap+(side===1?0:bw));
   const top=y+r*dy;
   const xx=fit(wanted,edge,W-bw-edge),yy=fit(top,high,low);
   let pen=price+(side===opt?0:8)+Math.abs(xx-wanted)*.36+Math.abs(yy-top)*.2;
   for(const b of list){
    const dx=Math.max(0,Math.abs(b.x-(xx+bw*.5))-bw*.5),dy=Math.max(0,Math.abs(b.y-yy)-bh*.5);
    const delta=Math.hypot(dx,dy*1.16)-b.r*(k===b.k?1.04:1.03);
    pen+=Math.max(0,17-delta)*(k===b.k?5.2:3.6)
   }
   if(pen<best){best=pen;choice={left:xx-x,cy:yy-y,side,bw,bh}}
  }
 }
 return choice
}
function paint(b,q,o,amount,list,W,H){
 const {x,y,r,trigger,bracket}=o;
 const key=[W,H,list.length,q.card.offsetWidth,q.card.offsetHeight].join('/');
 if(q.key!==key){q.key=key;q.plan=locate(q,o,list,W,H)}
 const {side:s,bw,bh}=q.plan;
 const dx=fit(q.plan.left,11-x,W-bw-11-x);
 const dy=fit(q.plan.cy,Math.min(78,H*.18)+bh*.5-y,H-Math.min(78,H*.14)-bh*.5-y);
 const x2=dx+(s===1?0:bw)-s*9,y2=dy;
 const lift=fit(dy/Math.max(1,r),-1,1);
 const x1=0;
 const y1=0;
 const len=x2-x1;
 const stub=s*Math.min(Math.abs(len)*.16,Math.max(9,bracket*.51));
 const phase=ease(amount/.75),line=ease((amount-.15)/.55),show=ease((amount-.39)/.55);
 const scale=bracket*(1.55-.55*phase)/100;
 const y0=0;
 const set=(e,v)=>e.setAttribute('transform',v);
 set(q.rim,'translate(0 '+fixed(y0)+') scale('+scale+') rotate('+fixed(-6*(1-phase))+')');
 q.rim.style.opacity=phase;
 q.light.style.setProperty('--spark',String(phase));
 q.reach.setAttribute('d','M'+fixed(x1)+' '+fixed(y1)+'h'+fixed(stub)+' L'+fixed(x2-stub)+' '+fixed(y2)+'H'+fixed(x2));
 q.reach.style.strokeDashoffset=1-line;
 q.reach.style.opacity=line;
 set(q.origin,'translate('+fixed(x1)+' '+fixed(y1)+')');
 q.origin.style.opacity=phase;
 set(q.pin,'translate('+fixed(x2)+' '+fixed(y2)+')');
 q.pin.style.opacity=show;
 const edge=dx+(s===1?0:bw),extra=9;
 // Four vertices bridge only the path to this card, not the neighbouring bodies.
 const u=s*Math.min(trigger*.45,Math.max(2,Math.abs(edge)*.4));
 q.bridge.setAttribute('points',[[u,-trigger*.91],[edge+s*extra,dy-bh*.5-5],[edge+s*extra,dy+bh*.5+5],[u,trigger*.91]].map(a=>a.map(fixed).join(',')).join(' '));
 q.card.style.transform='translate3d('+fixed(dx-s*10*(1-show))+'px,'+fixed(dy-.5*bh)+'px,0)';
 q.card.style.opacity=show;
 q.card.dataset.side=s===1?'r':'l';
 q.frame.style.visibility='visible';
 q.frame.style.opacity=ease(amount*3);
}
export function sights(list,W,H,isDemo=false,chosen=-2,ready=true){
 const manual=isDemo;
 const key=list.find(o=>o.b.matches(':focus-visible'));
 const lit=manual?list.find(o=>o.k===chosen):ready?list.find(o=>o.b.matches(':hover'))||key:key;
 for(const o of list){
   const {b}=o,q=cache.get(b)||opticalNodes(b);
   const value=Number(b.querySelector('.starCopy b').dataset.gather||0);
   const active=o===lit&&value>0;
   const dim=lit&&o!==lit;
   if(value>0&&!dim){
     paint(b,q,o,value,list,W,H);
     b.classList.toggle('locked',active);q.last=true;
   }else if(q.last){
     q.frame.style.visibility='hidden';q.frame.style.opacity=0;
     q.light.style.removeProperty("--spark");q.card.style.opacity=0;b.classList.remove('locked');
     q.last=false;q.key=''
   }
 }
}
