import {names,numFor,pins,metre} from './district.js';
import {returnWhenReady} from './city-input.js';
import {TOUR_LENGTH} from './director.js';
import * as T from './lib/three.module.js';
const $=s=>document.querySelector(s),all=s=>document.querySelectorAll(s);
const clamp=(x,lo=0,hi=1)=>Math.min(hi,Math.max(lo,x));
const z2=i=>String(i).padStart(2,'0');
const clock=t=>'00:'+z2(Math.floor(t));
const turnIcon='<svg viewBox="0 0 28 23" width="23" height="20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round"><path d="M3 13a12 5 0 1 1 11 4.9H8m3 3L8 18l3-3"/><path d="M14 12V2m-3 3 3-3 3 3"/></svg>';
const lensIcon='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M12 2v5M12 17v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="7"/></svg>';
const marker='<span class="litCore"><svg viewBox="0 0 44 44" fill="none" stroke="currentColor"><path d="M9 15v-5h6m14 0h6v5m0 14v5h-6m-14 0H9v-5" stroke-width="1.55"/><circle cx="22" cy="22" r="8.2" stroke-width=".93" opacity=".78"/></svg><i></i></span>';
export function cityControls(q,catalogue,{s,btn,ico,I},dim){
 const back=btn('overview',ico('arrow-left',17)+'浦江全景','回到浦江全景','uxPlain');
 const add='<div class="uxTicket">'+btn('new',ico('plus',17)+'新任务','新任务','uxPlain','make')+'<i></i>'+btn('new',ico('folder-plus',17)+'新项目','新项目','uxPlain','new')+'</div>';
 const arrows=catalogue.length>1;
 if(s.composing)return '';
 if(s.life)return '<div class="uxJourney" data-stop>'+btn('runTour',ico('pause',18),'暂停巡航','uxPlain playTour')+'<span id="uxElapsed">00:00</span><input type="range" aria-label="巡航进度" min="0" max="'+TOUR_LENGTH+'" step="0.01" value="0" id="uxSeek"><span>'+clock(TOUR_LENGTH)+'</span><i></i>'+btn('leaveTour',ico('x',15)+'退出巡航','退出巡航','uxPlain')+'</div>';
 if(!s.scope)return '<div class="uxTicket">'+btn('scope',ico('arrow-left',17)+'返回指挥中心','返回指挥中心','uxPlain')+'</div>';
 if(q){
  if(s.branch>=0)return '';
  return '<div class="uxTicket">'+(arrows?I('sibling','chevron-left','上一个地标','uxPlain','-1')+'<i></i>':'')+back+(arrows?'<i></i>'+I('sibling','chevron-right','下一个地标','uxPlain','1'):'')+(q.idle?'<i></i>'+btn('new',ico('plus',16)+'在此新建','在此新建项目','uxPlain','new'):'')+'</div>'+
   '<div class="uxView restoreWrap" hidden>'+btn('resetCity',ico('focus',16)+'恢复视角','恢复视角','uxPlain restoreCity','','hidden')+'</div>'
 }
 const pages=Math.ceil(catalogue.length/3);
 const paging=pages<=1?'':'<div class="uxPages">'+I('pageGroup','chevron-left','上一组地标','uxPlain','-1')+(s.group+1)+' / '+pages+I('pageGroup','chevron-right','下一组地标','uxPlain','1')+'</div>';
 return '<div class="uxLocation"><div><i></i><span>上海</span>黄浦江</div><small>左键拖动旋转 · 滚轮缩放 · 右键空白返回</small></div>'+paging+add+
  '<div class="uxView">'+btn('resetCity',ico('focus',16)+'恢复视角','恢复视角','uxPlain restoreCity')+btn('scope',ico('scan-line',16)+'沉浸观赏','沉浸观赏','uxPlain uxHide')+
  btn('startTour',turnIcon+'浦江巡航','浦江巡航 · 32 秒','uxPlain tourStart')+'</div>'
}
const credit='<span class="cityCredit" aria-label="地图数据来自 OpenStreetMap 贡献者，ODbL 1.0">© OpenStreetMap contributors</span>';
export function cityDeck(list,q,ctx,focused){
 const {s,btn,esc,short,stages}=ctx;
 if(s.life)return credit+'<div class="headingMark"><span>上海</span><i></i><span id="uxShot">黄浦江</span></div>';
 const empty='<div class="cityLens" aria-hidden="true"></div>';
 if(!s.scope)return credit+empty;
 if(q)return credit+empty+focused;
 const marks=list.map((entry,i)=>{
  const point=numFor(entry,i),label=entry.idle?names[point]:entry.name;
  let desc=entry.idle?'点击俯冲 · 空闲可建项目':entry.belongs+' / '+stages[entry.phase],time=entry.events[0]?.when||'';
  const sign='<span class="uxLeader"></span><span class="cityInfo"><small><i></i>'+names[point]+'<time>'+esc(time||'0'+(point+1))+'</time></small><b>'+esc(short(label,18))+'</b><span>'+esc(desc)+ctx.ico('arrow-up-right',13)+'</span></span>';
  return btn('open',marker+sign,label+' · '+desc,'cityHot pt'+i,entry.id,'data-num="'+i+'" data-site="'+point+'"')
 }).join('');
 const active=list.find(a=>a.id===s.focusId)||list[0];
 const trail=active?.events.length>1?active.events.slice(0,3).map((ev,i)=>btn('cityTrace',
   '<i></i><time>'+esc(ev.when)+'</time><span>'+esc(ev.title)+'</span>',esc(ev.when)+' · '+ev.title+' · 查看工作变化','streetTime',active.id+'.'+i,'data-order="'+i+'" hidden')).join(''):'';
 return credit+empty+marks+trail
}
export function cityClose(q,items,k,panel,tools,{s,btn,esc,ico,short,stages,bridge}){
 const id=numFor(q),place=names[id],label=q.idle?('项目 '+String(Math.max(1,-q.id)).padStart(2,'0')):short(q.name,27);
 const core=btn('cityCore',marker+'<span class="heartHint">项目总览</span>',place+'主核 · 项目总览','cityHeart',id,'data-site="'+id+'" disabled aria-expanded="false"');
 const topo=items.map((item,i)=>btn('branch','<span class="tinyCore"><i></i></span><i class="uxRay" aria-hidden="true"></i><span class="uxNote">'+item+'</span>',item,'routeNode uxNode u'+i+(i===k?' chosen':''),i,k>=0?'disabled tabindex="-1" aria-expanded="'+(i===k)+'"':'aria-expanded="false"')).join('');
 const stamps=q.events.slice(0,5).map((v,i)=>btn('cityTime','<i></i><span>'+esc(v.when)+'</span><small>'+esc(v.title)+'</small>',v.when+' '+v.title+' · 这次变化','uxStamp',i)).join('');
 const badge=q.idle?'':(bridge?.renderProjectBoardBadgeHtml?.(q)||'');
 const head='<div class="uxCloseID"><span><i></i>'+place+'　/　'+(q.idle?'项目星核':stages[q.phase])+'</span><h1>'+esc(label)+'</h1>'+badge+'</div>';
 return '<div class="fieldRead cityField'+(k>=0?' inspecting':'')+(q.idle?' idle':'')+'">'+head+'<div class="uxMapPins">'+core+topo+'</div>'+stamps+tools+panel+'</div>'
}
export function citySheet(k,q,body,detail,labels,{esc,short,ico,btn,s}){
 const id=numFor(q);
 const title=q.idle?('项目 '+String(Math.max(1,-q.id)).padStart(2,'0')):q.belongs+'　/　'+esc(short(q.name,22));
 const ring=[4,0,1,2,3],pos=Math.max(0,ring.indexOf(k));
 const step=(d)=>btn('sheetStep',ico(d>0?'chevron-right':'chevron-left',16),(d>0?'下一项':'上一项')+' · '+labels[ring[(pos+ring.length+d)%ring.length]],'sheetKey',d);
 const close=btn('returnNode',ico('x',17),'收起信息窗，留在这个地标','sheetKey foldSheet');
 const badge=k===4?'主核':String(k+1).padStart(2,'0')+' <em>/</em> 04';
 const head='<div class="cityCoord"><i></i><b>SHANGHAI　/</b><strong>'+names[id]+'</strong><div class="sheetNav">'+step(-1)+'<span>'+badge+'</span>'+step(1)+close+'</div></div>';
 const subject=q.idle?'':'<p class="citySubject">'+title+'</p>';
 const content=detail||subject+'<h2 aria-live="polite">'+labels[k]+'</h2><div class="nodeText">'+body+'</div>';
 return '<section class="branchPanel cityPanel'+(detail?' viewMoment':'')+'" aria-label="'+labels[k]+'" data-stop>'+head+content+'</section>'
}

// Reproject annotations to the same camera after every movement. The dots, not the buildings, are the buttons.
const vec=new T.Vector3();
function put(el,x,y){
 let a=x.toFixed(1)+'px',b=y.toFixed(1)+'px';
 if(el.style.left!==a)el.style.left=a;
 if(el.style.top!==b)el.style.top=b
}
function cls(el,name,yes){if(el?.classList.contains(name)!==!!yes)el?.classList.toggle(name,!!yes)}
const xy=(p,w,h)=>[(p.x+1)*w*.5,(1-p.y)*h*.5];
function pinXY(pt,cam,w,h){
 vec.fromArray(pt).multiplyScalar(metre).project(cam);return xy(vec,w,h)
}
function entryHeight(el){return el.querySelector('b')?245:200}
// One faint leader to a particular storey only while its signal is read.
const floors=[[259,166,198,101],[512,284,375,181],[74,46,59,28]];
const shots=[[0,'江湾俯瞰'],[1.01,'陆家嘴'],[2.56,'东方明珠'],[14.2,'浦东天际线'],[17.5,'上海中心'],[22.8,'浦江两岸'],[27.2,'外滩']];
export function updateCity(o,st,cam,timeDots){
 const {s,list,index,preview}=o,W=innerWidth,H=innerHeight,small=W<760||W<H;
 const ready=st.flight>.995||st.manualOrbit,live=!(s.composing||s.page||s.menu);
 const restore=$('.restoreCity');if(restore)restore.hidden=!st.manualOrbit;
 const restoreWrap=$('.restoreWrap');if(restoreWrap)restoreWrap.hidden=!st.manualOrbit;
 if(st.touring){
  const seek=$('#uxSeek'),time=$('#uxElapsed'),label=$('#uxShot');
  if(seek){
   seek.value=st.clock;seek.style.setProperty('--advance',(st.clock/TOUR_LENGTH*100).toFixed(2)+'%');
   const name=shots.filter(s=>s[0]<=st.clock).at(-1)[1];if(label&&label.textContent!==name)label.textContent=name;
   if(time.textContent!==clock(st.clock))time.textContent=clock(st.clock);
  }
  return
 }
 const host=$('.cityField');
 if(!host){
  const used=[];
  for(let el of all('button.cityHot')){
   const n=+el.dataset.num,i=+el.dataset.site;
   const [x,y]=pinXY(pins[i],cam,W,H);
   const beyond=!Number.isFinite(x+y)||vec.z< -1||vec.z>1||x<18||x>W-18||y<18||y>H-18;
   cls(el,'beyond',beyond);
   if(!beyond){used.push([x,y]);put(el,x,y)}
   const flyingBack=st.returnSite===i&&!beyond&&live;
   cls(el,'homing',flyingBack);
   const appeared=(st.flight>=.999||st.manualOrbit)&&live&&!beyond;
   cls(el,'online',appeared);if(el.disabled===appeared)el.disabled=!appeared;
   if(!appeared)continue;
   if(W<=635)el.style.setProperty('--note-x',(clamp(x,98,W-98)-x).toFixed(1)+'px');
   cls(el,'goLeft',x>W-298||i===0&&x>298);
   cls(el,'downTag',y<Math.min(entryHeight(el),H*.47));
   cls(el,'scan',preview&&preview.hover===n);
  }
  for(const el of all('.streetTime')){
   const n=+el.dataset.order,pt=timeDots[n];
   if(!pt||!live||!ready||W<750||H<445){el.hidden=true;continue}
   const [a,h]=xy(vec.copy(pt).project(cam),W,H);
   if(!Number.isFinite(a)||vec.z>1||vec.z< -1||a<40||a>W-40||h<120||h>H-97){el.hidden=true;continue}
   const dx=n===0?1:-1,j=n===2?-1:1;
   const points=[[75*dx,39*j],[94*dx,-33*j],[-96*dx,53*j],[27,81*j],[-106*dx,-56*j],[0,-83],[158*dx,6],[-151*dx,-2]];
   let spot;
   for(const [x,y] of points){
    const X=a+x,Y=h+y;
    if(X>59&&X<W-59&&Y>117&&Y<H-106&&used.every(([u,v])=>Math.abs(u-X)>107||Math.abs(v-Y)>43)){spot=[X,Y];break}
   }
   if(!spot){el.hidden=true;continue}
   used.push(spot);el.hidden=false;put(el,...spot);
   const [x,y]=spot;
   el.style.setProperty('--end-x',(a-x).toFixed(1)+'px');
   el.style.setProperty('--end-y',(h-y).toFixed(1)+'px');
   el.style.setProperty('--dir',Math.atan2(h-y,a-x)+'rad');
   el.style.setProperty('--len',Math.hypot(a-x,h-y).toFixed(1)+'px');
  }
  return
 }
 const id=st.point;if(id<0)return;
 const f=st.flight,b=st.slide,sig=preview?.signal??-1;
 // A single, continuously projected target from the first frame of the dive
 // until the close-up. Four independent reading points open around it.
 const heart=host.querySelector('.cityHeart');
 if(heart){
  const [x,y]=pinXY(pins[id],cam,W,H);
  const valid=Number.isFinite(x+y)&&vec.z>=-1&&vec.z<=1&&x>=0&&x<=W&&y>=0&&y<=H;
  if(valid)put(heart,x,y);
  const disabled=s.branch>=0||!ready||!live||b>.32||!valid;
  if(heart.disabled!==disabled)heart.disabled=disabled;
  const flying=st.lock===id&&!ready;
  const alpha=valid?(flying?1:clamp((f-.69)/.25)):0;
  heart.style.opacity=alpha.toFixed(3);
  cls(heart,'tracking',flying);
  cls(heart,'scan',preview?.heart===true);
 }
 host.style.setProperty('--come',clamp((f-.801)/.18).toFixed(4));
 host.style.setProperty('--pass',b.toFixed(4));
 cls(host,'active',ready);cls(host,'arrived',ready);cls(host,'approaching',!ready);cls(host,'inspecting',s.branch>=0);
 cls(host,'panelReady',b>.81);
 if(b<.04&&s.branch<0)host.querySelector('.leaving')?.remove();
 const hx=clamp(W/2-(small?0:b*W*.167),90,W-90);
 const gap=clamp((H*.19),89,211)*clamp(W/1000,.61,1.3);
 const arr=[[.89,-.137],[.98,.079],[-.93,-.057],[-.78,.147]];
 for(let el of host.querySelectorAll('button.uxNode')){
  const n=+el.dataset.v,[u,v]=arr[n],step=clamp((f-.754-.027*n)/.155),scale=step*step*(3-2*step);
  const x=hx+u*gap*(1.22+.36*scale),y=(.484+v*(.45+.7*scale))*H;
  put(el,x,y);el.style.setProperty('--fan',scale.toFixed(3));cls(el,'scan',n===sig);
  const [cx,cy]=pinXY([pins[id][0],floors[id][n],pins[id][2]],cam,W,H);
  const length=Math.max(0,Math.hypot(cx-x,cy-y)-24);
  const edge=el.querySelector('.uxRay');
  if(edge){
   edge.style.width=length.toFixed(1)+'px';
   edge.style.rotate=Math.atan2(cy-y,cx-x).toFixed(4)+'rad';
  }
  const disabled=s.branch>=0||!ready||!live||b>.32;
  if(el.disabled!==disabled)el.disabled=disabled;
  if(W<=850)el.style.setProperty('--note-x',(clamp(x,80,W-80)-x).toFixed(1)+'px');
 }
 const slots=[];
 for(const el of host.querySelectorAll('.uxStamp')){
  const i=+el.dataset.v,pt=timeDots[i];if(!pt){el.hidden=true;continue}
  const [a,h]=xy(vec.copy(pt).project(cam),W,H);
  const suppressed=!live||f<.995||b>.18||s.branch>=0||i>(W<760?1:2);
  if(el.hidden!==suppressed)el.hidden=suppressed;if(suppressed)continue;
  const minGap=W<=600?105:118;
  let x=clamp(a,64,W-64),y=clamp(h-37,H*.61,H*.722);
  let fallback=!Number.isFinite(x)||vec.z>1||vec.z< -1||a<28||a>W-28||h>H+14;
  if(fallback){x=W*(i===0?.68:i===1?.32:.5);y=H*.72}
  if(slots.some(u=>Math.abs(u-x)<minGap)){
    const xs=[.68,.32,.5,.8,.2].map(t=>t*W).filter(z=>slots.every(u=>Math.abs(u-z)>=minGap));
    x=xs.sort((q,r)=>Math.abs(a-q)-Math.abs(a-r))[0]??x
  }
  slots.push(x);
  put(el,x,y);cls(el,'guide',!fallback&&Math.abs(h-y)<200);
  const len=Math.hypot(a-x,h-y);
  if(!fallback&&len<235){el.style.setProperty('--len',len.toFixed(1)+'px');el.style.setProperty('--dir',Math.atan2(h-y,a-x)+'rad')}
  else el.style.setProperty('--len','0px')
 }
 returnWhenReady(host,b,live);
}
