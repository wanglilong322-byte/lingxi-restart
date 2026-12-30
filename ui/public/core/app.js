import {syncExit,backStep} from './city-return.js';
import {cityInput,deferReturn} from './city-input.js';
import {numFor} from './district.js';
import {cityControls,cityClose,cityDeck,citySheet} from './urban-ui.js';
import {cityStage,streetVeil} from './city.js';
import {prepareStreet,restStreet} from './masonry.js';
import {ear,droplet} from './droplet.js';
import {glass,animateGlass} from './sonar.js';
import {tagFor,sights} from './sight.js';
import {aliveType} from './living-type.js';
import {tideStage,lagoonVeil} from './lagoon.js';
import {workNav,progressView,changeEntries,momentView} from './insight.js';
import {veil} from './mist.js';
import {starMap} from './space.js';
import {createStage} from './stage.js';
import {applyPalette,skins} from './skins.js';
import {ico} from './icons.js';
import {paneView,menuView} from './panes.js';
import {thumbs} from './thumbs.js';
import {createLingxiBridge,THEME_ID_BY_INDEX,THEME_INDEX_BY_ID} from '/bridge.js';
const $=(a,o=document)=>o.querySelector(a);
const $$=(a,o=document)=>Array.from(o.querySelectorAll(a));
const root=document.documentElement,ui=$('#interface'),over=$('#overlays'),native=window.lxShell||null;
const inspect=location.hash==='#inspect',isNative=!!native&&!inspect;
const detached=isNative&&native.role==='records';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const esc=s=>String(s??'').replace(/[&<>"']/g,a=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[a]));
const getTime=()=>inspect?'10:46':new Date().toLocaleTimeString('zh-CN',{hourCycle:'h23',hour:'2-digit',minute:'2-digit'});

function eventTime(){
 if(inspect||s.skin!==2)return getTime();
 return new Date().toLocaleTimeString('zh-CN',{hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'})
}
const v='v0.6.5'; // applies to the visual study only
const params=new URLSearchParams(location.search);
const qTheme=params.get('theme');
const qPlace=params.get('place');
let pref={skin:2,bubbles:false,hover:true,beacon:true,auto:true,still:false,follow:false,mute:true,remember:false,motion:true,hoverAim:true,delay:2000};
if(!inspect)try{let p=JSON.parse(localStorage.getItem('lingxdive.city.core065.prefs.v1')||'{}');for(let key of Object.keys(pref))if(typeof p[key]===typeof pref[key])pref[key]=p[key];if(!Number.isInteger(pref.skin)||!skins[pref.skin])pref.skin=2;if(![1000,2000,3000].includes(pref.delay))pref.delay=2000}catch{}
if(qTheme&&qTheme in THEME_INDEX_BY_ID&&THEME_INDEX_BY_ID[qTheme]<3)pref.skin=THEME_INDEX_BY_ID[qTheme];
const initialPlace=(qPlace==='island'||qPlace==='edge'||qPlace==='work')?qPlace:(detached?'detached':(isNative&&native.role==='edge')||location.hash==='#edge'?'edge':'work');
let state={place:initialPlace,...pref,
 page:detached?'history':'',back:[],filter:'all',menu:'',title:'',id:0,focusId:0,queue:[],log:[],draft:'',intent:'auto',life:false,listening:false,step:0,pinned:false,status:'',revising:0,group:0,scope:true,selected:0,branch:-1,moment:-1,composing:false};
const s=state;

let navigating=false,initialSynced=false;
const bridge=createLingxiBridge({
 onStatusChange:(st)=>{
  if(!initialSynced&&st?.ui?.theme){
   initialSynced=true;
   const serverIdx=THEME_INDEX_BY_ID[st.ui.theme];
   if(!qTheme&&typeof serverIdx==='number'&&serverIdx<3&&serverIdx!==s.skin){
    s.follow=false;applySkin(serverIdx);render();wake();
   }
  }
  if(s.page==='setting')layers()
 },
 onThemeChanged:(themeId)=>{
  if(navigating)return;
  const idx=THEME_INDEX_BY_ID[themeId];
  if(idx===3){navigating=true;location.href='/?theme=sound-sculpture&place='+encodeURIComponent(s.place);return}
  if(typeof idx==='number'&&idx!==s.skin){s.follow=false;applySkin(idx);try{history.replaceState(null,'','/?theme='+THEME_ID_BY_INDEX[idx]+'&place='+encodeURIComponent(s.place))}catch{}render();wake()}
 },
 onOrchestratorChange:()=>{
  if(s.page==='progress'&&!bridge.patchOrchestratorPanel(over,{projects:s.queue,attr:'data-a'}))layers();
  bridge.patchProjectBoardSummaries(document);
 },
 onDispatchResult:(r)=>{if(r?.message)notify(r.message,3200)},
 onVoiceStateChange:(v)=>{
  if(v.event==='ready'){
   s.listening=true;pulse=.8;
   notify('实时双工语音已连接（'+String(v.model||'qwen3.8-omni-flash-realtime')+'）· 可随时打断',2600);
   render();
  }else if(v.event==='user_transcript'&&v.isFinal&&v.text){
   saveLog(v.text,'user',0);render();
  }else if(v.event==='assistant_transcript_done'&&v.text){
   saveLog(v.text,'friend',0);pulse=.7;render();
  }else if(v.event==='audio_delta'){
   pulse=.45;wake();
  }else if(v.event==='tool_call_start'){
   pulse=.65;notify('正在调用 '+String(v.name||'')+'…',2000);
  }else if(v.event==='tool_call_end'){
   pulse=.8;notify(v.blocked?'硬闸门已拦截：'+String(v.name||''):'已完成：'+String(v.name||''),2400);
  }else if(v.event==='interrupt'){
   pulse=.9;notify('已打断播报，继续聆听',1200);
  }else if(v.event==='error'&&v.message){
   notify('语音通道：'+v.message,3200);
  }else if(v.event==='stopped'){
   if(s.listening){s.listening=false;render()}
  }
 },
 onScreenStateChange:(st)=>{
  if(st.event==='started'){
   notify('已开启屏幕共享（关键帧去重实时看屏）',2400);render();
  }else if(st.event==='stopped'){
   notify('已停止屏幕共享',1600);render();
  }else if(st.event==='error'&&st.message){
   notify('屏幕共享：'+st.message,3000);render();
  }
 }
});
const ctx={s,skins,thumbs,ico,esc,getTime,native:isNative,detached,bridge};
const instructions={auto:'交代一件事，或说说你的想法',brief:'输入一句日常指令',make:'输入任务目标',new:'给新项目起个名字',change:'改成什么？',finish:'写下成果说明，完成后自动标记完成'};
const kinds={auto:'自动识别',make:'新建任务',new:'新建项目',brief:'日常指令',change:'更改要求',finish:'记录成果'};
const stages={noted:'已记录',run:'进行中',pause:'已暂停',hold:'我在接手',done:'已归档'};
// No invented briefs. Empty stars are navigable without creating tasks, logs or results.
const slots=Array.from({length:3},(_,i)=>({name:'',original:'',id:-i-1,idle:true,belongs:'',phase:'noted',events:[]}));
const catalogue=()=>s.queue.length?s.queue:slots;
const currentList=()=>{
 const page=catalogue().slice(s.group*3,s.group*3+3);
 if(s.skin===2&&s.group===0&&s.queue.length>0&&page.length<3){
  const used=new Set(page.map((entry,i)=>numFor(entry,i)));
  const pad=slots.filter((_,i)=>!used.has(i));
  return page.concat(pad).slice(0,3);
 }
 return page;
};
const selected=()=>s.selected?(catalogue().find(v=>v.id===s.selected)||(s.skin===2?slots.find(v=>v.id===s.selected):null)):null;
const orbiting=()=>inWork()&&s.scope&&!s.life;
const placeRole=t=>t.belongs;
const commandName='灵犀指挥中心';
let map=null,stats={},labelFlight=null;
function captureLabel(root,project){
 const el=project&&root.querySelector('button:is(.marker,.cityHot)[data-v="'+project.id+'"]');
 const tag=el?.querySelector('.starCopy b');
 if(!tag||getComputedStyle(el).visibility!=='visible'||(!s.skin&&(tag.scrollWidth>tag.clientWidth||project.name!==tag.textContent)))return null;
 const a=el.getBoundingClientRect(),b=tag.getBoundingClientRect();
 return {id:project.id,gather:Number(tag.dataset.gather||0),x:b.x+b.width/2-a.x-a.width/2,y:b.y+b.height/2-a.y-a.height/2,
  px:parseFloat(getComputedStyle(tag).fontSize),other:[...root.querySelectorAll('button.marker')].filter(z=>z!==el).map(z=>({
   n:z.dataset.num,cls:z.className,body:z.innerHTML,dim:z.style.getPropertyValue("--jelly"),tone:z.dataset.reef
  }))}
}
// Carry the same project name from the chosen point into the camera, in screen space.
function carryTitle(title,p,f,w,h){
 const flight=labelFlight;
 if(!flight||s.selected!==flight.id)return;
 const m=title.querySelector('h1'),k=title.querySelector('span');
 if(f>=.999){
  for(const prop of ['scale','opacity','transform-origin'])title.style.removeProperty(prop);
  k.style.removeProperty('opacity');labelFlight=null;
  for(const node of $$('.skyExit'))node.remove();
  return
 }
 const travel=Math.min(1,f/.825),j=travel*travel*(3-2*travel);
 if(!flight.end){
  title.style.scale='1';
  const b=m.getBoundingClientRect(),t=title.getBoundingClientRect();
  flight.end={x:b.x+b.width/2-(p.x+1)*w/2,y:b.y+b.height/2-(1-p.y)*h/2,
   ox:b.x+b.width/2-t.x,oy:b.y+b.height/2-t.y,fs:parseFloat(getComputedStyle(m).fontSize)};
 }
 const d=flight.end;
 if(s.skin&&!m.dataset.firstGather)m.dataset.firstGather=String(flight.gather||0);
 if(s.skin)d.y=-(w<=744||w<h?.31:.4005)*h-(stats.track||0)*h;
 title.style.opacity='1';k.style.opacity=String(Math.max(0,(j-.38)/.62));
 title.style.transformOrigin=d.ox+'px '+d.oy+'px';
 title.style.scale=String(1+(flight.px/d.fs-1)*(1-j));
 title.style.left=((p.x+1)*w/2+(flight.x-d.x)*(1-j))+'px';
 title.style.top=((1-p.y)*h/2+(flight.y-d.y)*(1-j))+'px';
 for(const node of $$('.skyExit')){
  if(f>=.27){node.remove();continue}
  const pt=map.project(+node.dataset.num);
  node.style.left=(1+pt.x)*50+'%';node.style.top=(1-pt.y)*50+'%';
  node.style.opacity=String(1-f/.27);node.style.visibility='visible'
 }
}
let dwell=null,hoverSuppress=0;
let bx=0,by=0,push=0,slideTimeline=0;
let driftX=0,driftY=0,aimX=0,aimY=0;
let typePreview={hover:-2,gain:0,signal:-1};
const branches=['当前进展','任务要求','修改记录','成果'];
const branchTitles=[...branches,'项目总览'];
let lensX=0,lensY=0,releaseX=0,releaseY=0;
function orbitFrame(time,dt,manual=false,ratio=-1,previewTurn=undefined){
 if(!map||!inWork())return;
 const list=orbiting()?currentList():[];
 const index=list.findIndex(x=>x.id===s.selected);
 if(s.skin===2){
   stats=map.tick({list,index,s,time,dt,manual,ratio,previewTurn,still:dim(),preview:inspect?typePreview:null,camera});
   if(!inspect){
     if(stats.portal===-1)root.style.setProperty('--gate',stats.gateMix.toFixed(4));
     if(stats.docked&&portalClosing)queueMicrotask(()=>{if(portalClosing)go('island',true)});
     if(climbing&&stats.point<0&&stats.flight>=1){
       climbing=false;root.classList.remove('climbing');
       const key=$('.boardReturn');if(key)key.removeAttribute('aria-disabled')
     }
   }
   if(stats.ended&&!inspect&&s.life)queueMicrotask(()=>{if(s.life)changeLife(false)});
   if(openAfterArrival&&s.selected===openAfterArrival&&stats.progress>=.999){
      const i=requestedMoment;openAfterArrival=0;requestedMoment=-1;setBranch(1);if(i>=0)moment(i)
   }
   return;
 }
 if(map.configure(list,index,dim()&&!manual)){releaseX=lensX;releaseY=lensY}
 stats=map.draw(time,dt,manual,ratio);
 const f=stats.progress,W=innerWidth,H=innerHeight,cam=stage.w.cam;
 const portrait=W<=744||W/H<1.;
 const k=s.branch,enter=index>=0&&k>=0;
 const dx=k===0||k===3?-1:1;
 const distance=enter?1:0;
 const factor=(a,b)=>dim()||dt>1||Math.abs(b-a)<.0003?b:a+(b-a)*(1-Math.exp(-dt*5.67));
 const zoomTarget=s.skin?0:enter&&k===4?(portrait?.16:.24):(portrait?.28:.49);
 const arm=enter&&k<4?map.fields[index].screenArm(k):[0,0];
 const destX=!s.skin&&enter?(k===4?(portrait?0:-.14):arm[0]*(1+zoomTarget)*.5-(portrait?0:dx*.073)):0;
 const destY=!s.skin&&enter?(k===4?(portrait?.14:0):-arm[1]*(1+zoomTarget)*.5+(portrait?.278:0)):0;
 push=factor(push,distance);bx=factor(bx,destX);by=factor(by,destY);
 if(previewTurn!==undefined&&enter){push=previewTurn;bx=destX*previewTurn;by=destY*previewTurn}
 if(s.skin){
   if(dim()||dt>1)slideTimeline=distance;
   else if(manual&&previewTurn!==undefined)slideTimeline=Math.min(1,Math.max(0,previewTurn));
   else slideTimeline=Math.min(1,Math.max(0,slideTimeline+(enter?1:-1)*dt/(enter?.74:.58)));
   const z=slideTimeline;
   push=z*z*z*(10+z*(-15+6*z));bx=by=0;
   if(index<0){slideTimeline=push=0}
 }
 cam.zoom=1+zoomTarget*push;
 cam.setViewOffset(W,H,W*(bx+camera),H*by,W,H);
 // While the camera banks, keep the same star in view, including on a high approach.
 // Any residual framing is released smoothly on a mid-flight change of destination.
 lensX=releaseX*(1-f*f*(3-2*f));lensY=releaseY*(1-f*f*(3-2*f));
 const guide=stats.guide;
 if(guide){
  const p=map.project(guide.k);
  lensX+=(p.x+1)*.5-guide.x+bx+camera;
  lensY+=(1-p.y)*.5-guide.y+by;
 }
 if(lensX||lensY)cam.setViewOffset(W,H,W*(bx+lensX+camera),H*(by+lensY),W,H);
 if(s.skin){
   if(stats.track)cam.setViewOffset(W,H,W*(bx+lensX+camera),H*(by+lensY-stats.track),W,H);
   map.sidestep(push,index);
   stats.camera=cam.position.toArray();stats.truck=push;
 }
 const dock=$('.fieldRead');
 if(index>=0&&dock){
   const p=map.project(index),ease=Math.max(0,Math.min(1,(f-.1)/.82)),reveal=Math.max(0,Math.min(1,(f-.56)/.387));
   dock.style.setProperty('--appear',String(reveal));
   dock.style.setProperty('--extend',String(push));
   dock.style.setProperty('--track',String(ease));
   if(s.skin){
     const echo=dock.querySelector('.trackingExit');
     if(echo){
       if(f>=.35)echo.remove();
       else{
          const co=map.core(index,time);
          echo.style.left=(1+co.x)*50+'%';echo.style.top=(1-co.y)*50+'%';
          echo.style.setProperty('--exit',String(Math.min(1,f/.35)));
       }
     }
     dock.style.setProperty('--sheet',String(push));
     if(k<0&&push<.001)dock.querySelector('.leaving')?.remove();
     if(push>0)animateGlass(dock,time,inspect)
   }
   dock.classList.toggle('active',f>.82);
   dock.classList.toggle('approaching',push>.018&&k<0);
   dock.classList.toggle('arrived',f>=1);
   if(f>=1&&openAfterArrival&&openAfterArrival===s.selected&&!s.page&&!s.menu&&!s.composing){
    openAfterArrival=0;setBranch(0);return
   }
   const title=$('.focusCap',dock);
   title.style.left=((p.x+1)*50).toFixed(3)+'%';title.style.top=((1-p.y)*50).toFixed(3)+'%';
   if(s.skin)title.style.setProperty('--sink',((stats.track||0)*H).toFixed(3)+'px');
   carryTitle(title,p,f,W,H);
   const coreHub=$('.coreHub',dock);
   if(coreHub){
    coreHub.style.left=((p.x+1)*50).toFixed(3)+'%';
    coreHub.style.top=((1-p.y)*50).toFixed(3)+'%';
    coreHub.style.setProperty('--seed',String(Math.max(0,Math.min(1,(f-.55)/.35))));
   }
   if(s.skin){
    title.dataset.reef=String(list[index]?.reef??[1,0,2][index]);
    const surface=$('.bellHover',dock);
    if(surface){
     surface.style.left=((1+p.x)*50).toFixed(3)+'%';surface.style.top=((1-p.y)*50).toFixed(3)+'%';
     dock.classList.toggle('atBell',surface.matches(':hover')&&!enter&&f>.88&&!s.page&&!s.composing);
    }
   }
   for(let el of $$('.routeNode',dock)){
    const arm=Number(el.dataset.v);
    const sequence=[0,2,3,1][arm];
    const a=Math.min(1,Math.max(0,(f-.61-sequence*.031)/.296));
    const u=s.skin?map.signal(index,arm,a,time):map.project(index,arm);
    if(s.skin){
      el.style.setProperty('--fly',String(a));
      el.classList.toggle('tease',inspect&&typePreview.signal===arm);
    }
    el.style.left=((1+u.x)*50).toFixed(3)+'%';
    el.style.top=((1-u.y)*50).toFixed(3)+'%';
    el.style.setProperty('--seed',String(s.skin?Math.min(1,a*3.):Math.max(0,Math.min(1,(f-.619-(arm%3)*.035)/.29))));
    if(k===arm){
      const b=$('.branchPanel',dock);
      if(b){b.style.setProperty('--ax',((1+u.x)*50).toFixed(4)+'%');b.style.setProperty('--ay',((1-u.y)*50).toFixed(4)+'%')}
    }
   }
 }
 const tracked=[];
 const restoreEl=$('.restoreSpace');
 if(restoreEl)restoreEl.hidden=!stats.manualView;
 for(const pin of $$('button.marker')){
  const i=+pin.dataset.num;if(i>=list.length)continue;
  let p=map.project(i);
  const behind=!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.z<-1||p.z>1;
  if(behind){pin.style.visibility='hidden';pin.style.opacity='0';continue}
  if(!s.skin){
   pin.classList.toggle('onCore',!!map.fields[i]?.isCore);
   pin.classList.toggle('flipLeft',(p.x+1)*50>70);
   pin.classList.toggle('flipDown',(1-p.y)*50<24);
  }
  if(s.skin){const d=map.diameter(i),len=Math.max(70,Math.min(.41*innerHeight,d));if(!pin.style.getPropertyValue('--jelly')||parseFloat(pin.style.getPropertyValue('--jelly'))!==len)pin.style.setProperty('--jelly',len+'px')}
  if(s.skin){
    pin.dataset.reef=String(list[i].reef??[1,0,2][i]);
    const r=parseFloat(pin.style.getPropertyValue('--jelly'))*.5;
    const trigger=Math.min(62,Math.max(25,r*.252));
    const bracket=Math.min(48,Math.max(18,r*.183));
    p=map.core(i,time);
    pin.style.setProperty('--probe',(2*trigger).toFixed(2)+'px');
    tracked.push({b:pin,k:i,x:(p.x+1)*.5*W,y:(1-p.y)*.5*H,r,trigger,bracket});
  }
  pin.style.left=((p.x+1)*50).toFixed(3)+'%';pin.style.top=((1-p.y)*50).toFixed(3)+'%';
  pin.style.opacity=Math.min(1,Math.max(0,(f-.34)/.61));
  pin.style.visibility=f>.48?'visible':'hidden';
 }
 if(s.skin){
   const free=!s.page&&!s.menu&&!s.composing&&!drag&&s.scope&&!s.life&&!s.selected;
   aliveType(ui,time,dt,dim(),inspect,typePreview.hover,typePreview.gain,typePreview.signal,typePreview.signalGain,free);
   if(tracked.length)sights(tracked,W,H,inspect,typePreview.hover,free&&ui.classList.contains("aimReady"));
   for(let i=0;i<map.fields.length;i++){
     const item=tracked[i],field=map.fields[i];
     const heat=item?Number(item.b.querySelector('.starCopy b').dataset.gather||0):index===i&&$('.trackingExit')?Math.max(0,1-f/.28):0;
     field.m.lightCore(heat);
   }
 }
}
// Progress is a destination in the project. The camera lands first, then opens its branch.
let openAfterArrival=0,trailTop=0,requestedMoment=-1;
function seekProgress(id,which=-1){
 const q=s.queue.find(t=>t.id===id);if(!q)return;
 const n=Math.floor(s.queue.indexOf(q)/3);
 const reset=s.group!==n||!s.scope||s.life;
 if(reset){
   s.scope=true;s.life=false;s.group=n;s.selected=0;s.branch=-1;
   map?.configure(currentList(),-1,true)
 }
 if(id===s.selected){closePages();setBranch(0);return}
 centerOn(id);openAfterArrival=id;requestedMoment=which;
 if(!stage){openAfterArrival=0;setBranch(0)}
}
function moment(i=-1){
 const q=selected(),host=$('.branchPanel');
 if(!host||!q||![0,2].includes(s.branch)||i>=q.events.length)return;
 const old=s.moment;
 if(i>=0)trailTop=$('.nodeText',host)?.scrollTop||0;
 s.moment=i;
 const slot=document.createElement('template');slot.innerHTML=expanded(q,s.branch);
 host.replaceChildren(...slot.content.firstElementChild.childNodes);
 host.classList.toggle('viewMoment',i>=0);
 if(s.skin===2)syncExit(s);
 if(i<0){const slot=$('.nodeText',host);if(slot)slot.scrollTop=trailTop}
 const active=i<0?$('[data-a="moment"][data-v="'+old+'"]',host):$('.backpath',host);
 active?.focus({preventScroll:true,focusVisible:false});
 wake()
}
let cityOrigin=null,portalClosing=false,climbing=false;
let heldRevision=null;
function cityReturn(){
 if(!inWork()||s.skin!==2||s.page||s.menu||portalClosing)return;
 if(climbing||s.branch<0&&s.selected&&stats?.slide>.06)return;
 switch(backStep(s)){
  case 'compose':
   captureInput();
   if(s.revising){heldRevision={id:s.revising,value:s.draft};s.revising=0;s.draft=''}
   s.intent='auto';s.composing=false;render();return;
  case 'trail':moment(-1);break;
  case 'sheet':setBranch(-1);break;
  case 'tower':outOfOrbit();break;
  case 'view':toggleScope();break;
  case 'cruise':changeLife(false);break;
  case 'city':
   if(!map||dim()){go('island',true);return}
   portalClosing=true;
   root.classList.add('toDrawer');
   map.move('dock');wake();break
 }
}
cityInput(s,()=>setBranch(-1));
function rotateSheet(step){
 if(s.skin!==2||s.branch<0||!s.selected||s.page||s.menu||s.composing)return;
 const ring=[4,0,1,2,3],pos=Math.max(0,ring.indexOf(s.branch));
 const next=ring[(pos+ring.length+step)%ring.length];
 const sameKey=document.activeElement?.closest('[data-a="sheetStep"]')?.dataset.v;
 setBranch(next);
 const sheet=$('.cityPanel');
 if(sameKey)sheet?.querySelector('[data-a="sheetStep"][data-v="'+sameKey+'"]')?.focus({preventScroll:true});
}
function setBranch(k=-1,from=null){
 if(!s.selected||k< -1||k>4)return; 
 const city=s.skin===2, prior=s.branch;
 if(city&&k>=0&&prior<0)cityOrigin=from||$('.uxNode.u'+k);
 stopDwell();s.moment=-1;openAfterArrival=0;s.branch=Number(k);map?.selectLink(s.branch);
 hoverSuppress=performance.now()+560;
 const q=selected(),host=$('.fieldRead');
 if(q&&host){
  // Preserve the projected position of every star while folding a single layer.
  // Replacing the whole sky here left a transient clickable node at the origin.
  const entering=s.branch>=0;
  host.classList.toggle('inspecting',entering);
  for(const el of $$('.routeNode',host)){
    el.classList.toggle('chosen',+el.dataset.v===s.branch);
    el.disabled=entering;if(s.skin)el.setAttribute('aria-expanded',String(entering&&s.branch===Number(el.dataset.v)));
    if(entering)el.tabIndex=-1;else el.removeAttribute('tabindex')
  }
  const hub=$('.coreHub',host);
  if(hub){
   hub.classList.toggle('chosen',s.branch===4);
   hub.disabled=entering;hub.setAttribute('aria-expanded',String(entering&&s.branch===4));
   if(entering)hub.tabIndex=-1;else hub.removeAttribute('tabindex')
  }
  const heart=$('.cityHeart',host);
  if(city&&heart){heart.disabled=entering;heart.setAttribute('aria-expanded',String(entering&&cityOrigin===heart))}
  const oldSheet=$('.branchPanel',host);
  if(s.skin&&oldSheet&&!entering&&!dim()){
   oldSheet.inert=true;oldSheet.classList.add('leaving');oldSheet.setAttribute('aria-hidden','true');
  }else oldSheet?.remove();
  if(entering){
    host.insertAdjacentHTML('beforeend',expanded(q,s.branch));
    const e=$('.branchPanel',host),nr=s.branch===4?$('.coreHub',host):$('.routeNode.chosen',host);
    if(city&&prior>=0&&prior!==k)e.classList.add('changedSheet');
    e.style.setProperty('--ax',nr?.style.left||'50%');
    e.style.setProperty('--ay',nr?.style.top||'50%')
  }
 }else if(q)$('#deck').innerHTML=readFocus(q);
 controlBar();
 if(!inspect&&s.skin===1&&s.bubbles&&s.branch>=0)droplet('detail',1,true);
 if(!inspect&&city&&host&&s.branch<0){
  const b=cityOrigin?.isConnected?cityOrigin:$('.uxNode.u'+prior,host);
  if(document.activeElement?.matches('.boardReturn'))document.activeElement.blur();
  deferReturn(host,b);cityOrigin=null;
 }else if(!inspect){
  const b=s.branch>=0?($('.branchPanel .backpath')||$('.branchPanel .foldSheet')):$('[data-a=overview]');
  b?.focus({preventScroll:true,focusVisible:false})
 }
 wake()
}
function stopDwell(){
 if(!dwell)return;
 const {el,index}=dwell;clearTimeout(dwell.timer);dwell=null;
 if(index===-1)map?.selectLink(s.branch);else map?.hover(index,0);
 el.classList.remove('dwelling');wake()
}
function waitOver(el,e){
 if(drag)return;
 if(s.skin){wake();return} // Unbounded observation. Only direct activation moves the camera.
 const child=el?.classList?.contains('routeNode');
 if(!el||!el.isConnected||s.page||s.menu||s.composing||!!s.selected!==!!child||s.branch>=0||
 !s.hoverAim||e.pointerType==='touch'||e.buttons||performance.now()<hoverSuppress||dwell?.el===el)return;
 if(child&&(!el.parentElement.classList.contains('arrived')||el.parentElement.classList.contains('approaching')))return;
 stopDwell();
 const index=child?-1:Number(el.dataset.num),id=Number(el.dataset.v);
 const d={el,index,id,x:e.clientX,y:e.clientY,start:performance.now(),timer:null};
 dwell=d;if(child)map?.selectLink(id);else map?.hover(index,1);
 el.style.setProperty('--dwell',s.delay+'ms');el.classList.add('dwelling');
 d.timer=setTimeout(()=>{
   if(dwell!==d||!el.isConnected||s.page||s.menu||document.hidden||!document.hasFocus()&&isNative&&!document.body.matches(':hover')){stopDwell();return}
   if(!el.matches(':hover')){stopDwell();return}
   stopDwell();if(child)setBranch(id);else centerOn(id)
 },s.delay);
 wake()
}
document.addEventListener('pointerover',e=>{
 if(!e.target.closest)return;
 let el=e.target.closest('.marker,.routeNode');
 if(!el)return;
 if(s.skin&&e.target===el)el.querySelector('.passage')?.style.removeProperty('pointer-events');
 if(!inspect&&s.skin===1&&s.bubbles&&ui.classList.contains("aimReady")&&!el.contains(e.relatedTarget)&&!s.page&&!s.menu&&!s.composing&&s.branch<0&&!el.disabled){
   droplet('approach',2*e.clientX/innerWidth-1);
 }
 waitOver(el,e)
});
for(const k of ['pointerdown','keydown'])document.addEventListener(k,e=>{
 if(!inspect&&s.bubbles&&s.skin===1&&e.isTrusted)ear(true)
},{capture:true});
document.addEventListener('pointermove',e=>{
 // A resized window can synthesize :hover before the pointer ever moves in the new scene.
 if(s.skin&&inWork()&&e.pointerType!=='touch'&&!s.page&&!s.menu&&!s.composing&&s.branch<0){
   const cardPath=e.target.closest?.('.passage');
   if(cardPath){
     clearTimeout(cardPath.release);
     cardPath.release=setTimeout(()=>{
       if(!cardPath.isConnected||!cardPath.matches(':hover'))return;
       const origin=cardPath.closest('button');
       if(!origin)return;
       const b=origin.getBoundingClientRect();
       if(Math.hypot(e.clientX-b.left-b.width*.5,e.clientY-b.top-b.height*.5)>b.width*.5){
         cardPath.style.pointerEvents='none';wake();
       }
     },255)
   }
   ui.classList.add('aimReady')
 }
 let el=e.target.closest?.('.marker,.routeNode');
 if(!el){if(dwell)stopDwell();return}
 if(dwell&&Math.hypot(e.clientX-dwell.x,e.clientY-dwell.y)>14){stopDwell();void el.offsetWidth}
 waitOver(el,e)
});
document.addEventListener('pointerout',e=>{if(dwell&&!dwell.el.contains(e.relatedTarget))stopDwell();if(s.skin&&inWork())wake()});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopDwell()});
window.addEventListener('blur',stopDwell);
function centerOn(id){
 if(s.skin)ui.classList.remove("aimReady");
 openAfterArrival=0;s.moment=-1;
 if(s.skin===2){climbing=false;root.classList.remove('climbing')}
 const list=catalogue(),idx=list.findIndex(a=>a.id===id);
 const slotHit=s.skin===2&&idx<0?slots.find(a=>a.id===id):null;
 if(idx<0&&!slotHit)return;
 stopDwell();s.page='';s.back=[];s.menu='';s.composing=false;
 s.life=false;s.scope=true;s.focusId=id;s.group=slotHit?0:Math.floor(idx/3);
 s.selected=id;s.branch=-1;map?.selectLink(-1);pulse=.156;render();
}
function outOfOrbit(){
 const rise=s.skin===2&&map&&s.selected&&!dim()&&!inspect;
 if(s.skin)ui.classList.remove("aimReady");
 openAfterArrival=0;s.moment=-1;
 stopDwell();s.selected=0;s.branch=-1;map?.selectLink(-1);s.composing=false;s.menu='';s.revising=0;s.intent='auto';hoverSuppress=performance.now()+1020;
 s.page='';s.back=[];render();
 if(rise){
   climbing=true;root.classList.add('climbing');
   $('.boardReturn')?.setAttribute('aria-disabled','true')
 }
}
function selectSibling(dir){
 const list=s.skin===2?currentList():catalogue();if(list.length<2)return;
 const index=list.findIndex(x=>x.id===s.selected);
 centerOn(list[(index+dir+list.length)%list.length].id)
}
function toggleScope(){
 stopDwell();if(!s.scope||s.life){s.scope=true;s.life=false;swimGoal=0}
 else{s.scope=false;s.selected=0;s.composing=false;s.page='';s.back=[]}render()
}
function stepGroup(d){
 const total=Math.ceil(catalogue().length/3);if(total<1)return;
 stopDwell();s.group=(s.group+d+total)%total;s.selected=0;render()
}
const idleProjectName=i=>'项目 '+String(i+1).padStart(2,'0');
function markerType(i,n){
 if(!s.skin)return n===1?'one':n===2?['b','z'][i]:['a','b','z'][i];
 return (innerWidth<=744||innerWidth<innerHeight)?'narrow':n===1?'one':n===2?['a','z'][i]:['a','b','z'][i]
}
function refreshPositions(){if(s.skin===2)return;
 // A resize event can arrive after the very first pointer-over in a newly enlarged window.
 // Preserve button identity (and its active hover timer / focus) while updating layout.
 const list=currentList();
 for(const el of document.querySelectorAll('#deck button.marker')){
   const i=Number(el.dataset.num),row=list[i];if(!row)continue;
   const next=markerType(i,list.length);
   for(const key of ['narrow','one','a','b','z'])el.classList.toggle(key,key===next);
   const label=$('.starCopy b',el);if(label){
    const str=row.idle?idleProjectName(i):short(row.name,innerWidth<650?10:16);
    if(label.textContent!==str)label.textContent=str;
   }
 }
}
function starLink(q,i,n){
 const layout=markerType(i,n);
 const label=esc(short(q.name,innerWidth<650?10:16));
 const date=esc(stages[q.phase]+(q.phase==='run'?' · 预览':''));
 const emptyCopy=!s.skin?'<span class="leader"></span><span class="starCopy"><b>'+idleProjectName(i)+'</b><small>空闲 · 可新建项目</small></span>':'<span class="starCopy"><b>'+idleProjectName(i)+'</b></span>';
 return btn('open',
  '<span class="starPin"><i class="cross"></i><i class="cir"></i><i class="node"></i><svg class="dwell" width="80" height="80" viewBox="0 0 80 80" aria-hidden="true"><circle r="32" pathLength="100" cx="40" cy="40"/></svg></span>'+
  (q.idle?emptyCopy:'<span class="leader"></span><span class="starCopy"><b>'+label+'</b><small>'+esc(q.belongs)+'　·　'+date+'</small></span>')+(s.skin?tagFor(q,i,date,esc):''),
  q.idle?idleProjectName(i)+' · 点击查看':(!s.skin&&s.hoverAim?'停留或点击查看':'点击查看')+' · '+short(q.name,44)+(s.skin?' · '+date:''),'marker '+layout+' pt'+i+(q.idle?' vacant':''),q.id,'data-num="'+i+'"')
}
const tag=(key,txt)=>'<span class="dataTag">'+ico(key,15)+'<span>'+esc(txt)+'</span></span>';
const control=(a,val,key,txt,cl='aux')=>btn(a,(key?ico(key,16):'')+txt,txt,cl,val);
function expanded(q,k){
 const edited=q.events.find(e=>e.title==='改口');
 const original=esc(q.original||q.brief||'');
 const histories=changeEntries(q,k,ctx);
 const phase=esc(stages[q.phase]),status=q.phase==='noted'?'尚未启动实际任务':q.phase==='done'?'已记录成果并标记完成':'手动预览，未执行外部操作';
 const projBoard=q.idle?'':(bridge.renderProjectBoardSummaryHtml(q)||'');
 const overview=q.idle?
  '<p>一个项目由 <strong>1 个主核（项目总览）</strong> 与 <strong>4 个副核</strong> 组成。</p><p>四周的四个副核分别通往：当前进展、任务要求、修改记录、成果。</p><div class="focusOps inlineOps">'+control('new','new','folder-plus','新建项目','soft')+'</div>':
  '<h4>当前进展</h4><p class="nowPhase"><strong>'+phase+'</strong><span>'+status+'</span></p>'+
  '<h4>任务要求</h4><p>'+esc(edited?edited.msg:q.original)+'</p>'+
  '<h4>修改记录</h4><p>共 '+q.events.length+' 条记录'+(q.events[0]?'，最近一次：'+esc(q.events[0].when):'')+'</p>'+
  '<h4>成果</h4><p>'+esc(q.result||'尚未记录成果')+'</p>'+projBoard;
 const content=q.idle?[
   '<p>还没有任务。开始后，这里能查看每一步的变化。</p>',
   '<p>在这里交代一件事，最初的要求会保留下来。</p>',
   '<p>还没有修改记录。</p>',
   '<p>还没有交付成果。</p>',
   overview
 ]:[
  '<p class="nowPhase"><strong>'+phase+'</strong><span>'+status+'</span></p>'+projBoard+histories,
  (edited?'<h4>当前要求</h4><p>'+esc(edited.msg)+'</p>':'')+'<h4>原话</h4><p>'+original+'</p><div class="focusOps inlineOps">'+control('edit','','pencil','修改要求','soft')+'</div>',
  histories,
  (q.result?'<h4>已记录成果</h4><p>'+esc(q.result)+'</p>':'<h4>尚未记录成果</h4><p>完成任务后，可点击下方记录成果并标记完成。</p>')+'<div class="focusOps inlineOps">'+(q.phase==='done'?control('state','run','rotate-ccw','重新打开','soft'):control('finish','','check','记录成果','soft'))+'</div>',
  overview
 ];
 const title=branchTitles[k]||'项目总览';
 const detail=s.moment>=0&&[0,2].includes(k)?momentView(q,s.moment,title,ctx):'';
 if(s.skin===2)return citySheet(k,q,content[k],detail,branchTitles,ctx);
 if(s.skin)return glass(k,q,content[k],detail,branchTitles,ctx);
 const body='<button class="backpath" data-a="returnNode">'+ico('arrow-left',15)+(q.idle?'回到项目':'回到'+q.belongs)+'</button>'+
  (q.idle?'':'<div class="traceMeta"><span>'+esc(q.belongs)+'</span><i></i><span>'+esc(short(q.name,26))+'</span></div>')+
  '<h2>'+title+'</h2><div class="nodeText">'+content[k]+'</div>';
 const side=k===0||k===3?'left':'right';
 const end="";
 return '<section class="branchPanel '+side+(detail?' viewMoment':'')+'" data-stop aria-label="'+title+'">'+end+(detail||body)+'</section>'
}
function readFocus(q){
 const edited=q.events.find(e=>e.title==='改口');
 const active=q.phase==='run',other=q.phase==='hold',still=q.phase==='noted',finished=q.phase==='done';
 const actionLabel=active?'暂停':other?'交还':still?'预览执行':'继续';
 const revisionCount=q.events.filter(ev=>ev.title==='改口').length;
 const blurb=q.idle?['','','','']:[stages[q.phase]+(still||finished?'':' · 预览'),short(edited?edited.msg:q.original,34),revisionCount?'共 '+revisionCount+' 次改口':'已保留最初的要求',q.result?short(q.result,24):'尚未记录成果'];
 const headTitle=q.idle?idleProjectName(Math.max(0,-q.id-1)):short(q.name,24);
 const headRole=q.idle?'项目星核':placeRole(q);
 const head='<div class="focusCap'+(q.idle?' unassigned':'')+'"'+(s.skin&&!q.idle?' tabindex="0" aria-label="'+esc(q.name)+'"':'')+'><span>'+headRole+'</span><h1'+(s.skin?'':' title="'+esc(headTitle)+'"')+'>'+esc(headTitle)+'</h1></div>';
 const k=s.branch;
 const coreHub=s.skin===2?'':btn('branch','<span class="coreHubRing"><i></i></span><span class="coreHubLabel"><b>项目总览</b><small>主核</small></span>','项目总览 · 主核','coreHub'+(k===4?' chosen':''),4,k>=0?'tabindex="-1" disabled aria-expanded="'+(k===4)+'"':'aria-expanded="false"');
 const nodes=branches.map((item,j)=>{
   const left=j===0||j===3;
   if(s.skin){
     const pearl='<span class="pearl" aria-hidden="true"><i></i></span>';
     const note='<span class="nodeLabel">'+item+'</span>';
     return btn('branch',pearl+note,item,'routeNode optic route'+j+(j===k?' chosen':''),j,k>=0?'tabindex="-1" disabled':'aria-expanded="false"');
   }
   const icon=['activity','file-text','history','folder-open'][j];
   const circle='<span class="nodeStar"><i></i><svg class="dwell" width="58" height="58" viewBox="0 0 80 80" aria-hidden="true"><circle r="32" pathLength="100" cx="40" cy="40"/></svg></span>';
   const copy='<span class="nodeLabel">'+tag(icon,item)+'<span class="nodeCaption '+(j===0?'centerState':'')+'">'+esc(blurb[j])+'</span></span>';
   return btn('branch',circle+copy,item,'routeNode route'+j+' '+(left?'left':'right')+(j===k?' chosen':''),j,k>=0?'tabindex="-1" disabled':'')
 }).join('');
 const doneBtn=finished?control('state','run','rotate-ccw','重新打开'):control('finish','','check','标记完成');
 const tools=q.idle?'':'<div class="focusOps" data-stop>'+control('state',active?'pause':'run',active?'pause':'play',actionLabel)+(!other?control('state','hold','hand','我来'):'')+control('edit','','pencil','修改要求')+doneBtn+'</div>';
 if(s.skin===2)return cityClose(q,branches,k,k>=0?expanded(q,k):'',tools,ctx);
 return '<div class="fieldRead'+(q.idle?' emptyField':'')+(k>=0?' inspecting':'')+'" style="--appear:0;--extend:0">'+(s.skin&&!q.idle?'<div class="bellHover" aria-hidden="true"></div>':'')+head+coreHub+nodes+tools+(k>=0?expanded(q,k):'')+'</div>'
}
function paintStars(){
 if(s.skin===2)return cityDeck(currentList(),selected(),ctx,selected()?readFocus(selected()):'');
 if(!orbiting())return '';
 let q=selected();if(q)return readFocus(q);
 const list=currentList();
 return (list.length?list.map((entry,i)=>starLink(entry,i,list.length)).join(''):'<div class="emptySky">从一件事开始</div>');
}
function stationTools(){
 if(s.skin===2)return cityControls(selected(),s.queue.length>3?catalogue():currentList(),ctx,dim());
 const q=selected();let list=catalogue();
 const arrows=list.length>1;
 if(q?.idle){
  const add=control('new','make','plus','新任务','route')+control('new','new','folder-plus','新项目','route');
  return '<div class="backline voidActions">'+control('overview','','arrow-left','回到总览','route')+'<i class="hairline"></i>'+add+'</div>'
 }
 if(q&&s.branch>=0)return '<div class="backline">'+control('overview','','arrow-left','回到总览','route')+'</div>';
 if(q)return '<div class="backline">'+(arrows?I('sibling','chevron-left','上一个项目','iconbtn','-1',19):'')+control('overview','','arrow-left','回到总览','route')+(arrows?I('sibling','chevron-right','下一个项目','iconbtn','1',19):'')+'</div>';
 if(!orbiting())return '<div class="backline">'+control('scope','','arrow-left','回到总览','route')+'</div>'+control('life','',s.life?'sparkles':'waves',s.life?(s.skin?'回到水域':'回到星河'):(s.skin?'唤出海豚':'星尘游动'),'textbtn scenic');
 const pager=list.length>3?'<div class="pager">'+I('pageGroup','chevron-left','上一组','iconbtn','-1')+'<span>'+(s.group+1)+' / '+Math.ceil(list.length/3)+'</span>'+I('pageGroup','chevron-right','下一组','iconbtn','1')+'</div>':'';
 const overTip=s.skin?'左键拖动环绕水域 · 右键空白返回':'左键拖动环绕星河 · 右键空白返回';
 const briefing=list.length?'<div class="discover">'+ico('mouse-pointer-2',15)+'<span>'+overTip+'</span></div>':'';
 const add=s.composing?'':'<div class="backline"><div class="assign">'+control('new','make','plus','新任务','coreBtn')+'<i></i>'+control('new','new','folder-plus','新项目','coreBtn')+'</div></div>';
 const restoreBtn=btn('resetSpace',ico('focus',16)+'<span>恢复视角</span>','恢复视角','textbtn restoreSpace','','hidden');
 const right='<div class="scenic">'+restoreBtn+control('scope','','scan-line','沉浸观赏','textbtn')+'</div>';
 return briefing+pager+add+right
}

const task=()=>catalogue().find(t=>t.id===s.focusId);
const short=(z,k=32)=>Array.from(z||'').length>k?Array.from(z).slice(0,k-1).join('')+'…':z;
function btn(what,inner,title,cl='iconbtn',val='',extra=''){
 return '<button class="'+cl+'" data-a="'+what+'" '+(val!==''?'data-v="'+esc(val)+'" ':'')+(title?'aria-label="'+esc(title)+'" ':'')+extra+'>'+inner+'</button>'
}
const I=(a,ic,label,cls='iconbtn',val='',n=19)=>btn(a,ico(ic,n),label,cls,val);
const heart=()=>'<i class="pulsePin" aria-hidden="true"></i>';
Object.assign(ctx,{btn,I,heart,kinds,stages,short,task});
let stage=null,mini=null,mist=null,light=0,hoverLight=0,failed=false,sceneAt=0,next=0,alpha=0,swimYaw=0,swimGoal=0,pulse=0;
let px=0,py=0,sx=0,sy=0,t=1.23,goal=0,camera=0,need=1,overCenter=false,drag=null,hintTimer=0;
let pinTimer=0,hoverTimer=0,listenTimer=0,modeTimer=0;let phraseNo=0;
const displayMode=()=>s.mute?'静音执行':'陪聊模式';
const preview=()=>s.listening?'聆听示意 · 未开麦':s.mute?'静音执行':'陪聊模式';
const dim=()=>s.still||reduced.matches;
// The city camera never has to move for the little dolphin to look back.
// These values live only in the current window. Nothing is recorded.
let wishX=0,wishY=0,gazeX=0,gazeY=0;
function forgetGaze(){wishX=wishY=0}
document.addEventListener('pointermove',e=>{
 if(inspect||detached||s.skin!==2||s.place==='edge')return;
 if(e.pointerType==='touch'||dim()||!s.motion){forgetGaze();return}
 wishX=2*e.clientX/innerWidth-1;
 wishY=1-2*e.clientY/innerHeight;
},{passive:true});
document.documentElement.addEventListener('pointerleave',forgetGaze);
window.addEventListener('blur',forgetGaze);
const inWork=()=>s.place==='work';
function store(){if(inspect||detached)return;try{localStorage.setItem('lingxdive.city.core065.prefs.v1',JSON.stringify(Object.fromEntries(Object.keys(pref).map(k=>[k,s[k]]))))}catch{}}
function storeLog(){
 if(native&&!detached)native.log(s.log.map(o=>({role:o.role,msg:o.msg,when:o.when})));
}
function saveLog(msg,role='user',id=0){s.log.unshift({msg,role,id,when:getTime()});if(s.log.length>250)s.log.length=250;storeLog();remember()}
function notify(str,ms=2800){const el=$('#live');clearTimeout(hintTimer);el.textContent=str;el.classList.toggle('on',!!str);if(str&&ms>0)hintTimer=setTimeout(()=>notify(''),ms)}
function focusCmd(){let ip=$('#instruction');if(ip){ip.focus({preventScroll:true});ip.setSelectionRange(ip.value.length,ip.value.length)}}
function rise(){
 if(!s.hover||s.place!=='edge'||inspect)return;ui.classList.remove('departing');
 clearTimeout(hoverTimer);hoverTimer=setTimeout(()=>{if(s.place==='edge')go('island',false)},125)
}
function fall(){
 clearTimeout(hoverTimer);
 if(s.pinned||s.place!=='island'||s.page||s.menu||s.draft.trim()||s.listening||inspect)return;
 hoverTimer=setTimeout(()=>{if(s.place==='island'&&!s.pinned&&!s.draft.trim()&&!s.menu&&!s.page)go('edge')},622)
}
function go(to,pin=false){
 if(s.skin)ui.classList.remove("aimReady");
 driftX=driftY=aimX=aimY=0;
 openAfterArrival=0;s.moment=-1;
 if(detached)return;
 clearTimeout(hoverTimer);clearTimeout(pinTimer);
 portalClosing=climbing=false;
 root.classList.remove('toDrawer','climbing');root.style.removeProperty('--gate');
 const prev=s.place;s.place=to;s.page='';s.back=[];s.menu='';s.pinned=pin;notify('');
 root.classList.remove('orbitingSpace');
 stopDwell();if(to==='edge'){bridge.stopScreenShare('collapsed');bridge.stopVoice();s.listening=false;clearTimeout(listenTimer)}
 if(to!==prev){forgetGaze();gazeX=gazeY=0;sx=sy=px=py=light=hoverLight=0;slideTimeline=0}
 if(to==='work'&&prev!=='work'){s.selected=0;s.branch=-1;bx=0;by=0;push=0;s.composing=false;s.scope=true;s.life=false;alpha=0;pulse=.73;swimGoal=0;swimYaw=0;goal=0;camera=0;if(s.skin!==2)map?.resetView?.()}
 // Start native sizing first. Do not render a 3D skyline into the small drawer on the way out.
 const enlarge=isNative&&to==='work'&&prev!=='work'&&s.skin===2;
 if(enlarge)native.view(to);
 render();if(isNative&&!enlarge)native.view(to);
 if(s.skin===2&&to==='work'&&prev!=='work'&&!inspect)map?.move('arrive');
 if(to==='island'&&!pin&&!inspect)pinTimer=setTimeout(()=>{if(s.place==='island'&&!ui.matches(':hover'))fall()},800);
}
const panelOpen=()=>!!s.page;
function page(p,section=''){
 if(p==='progress'){openAfterArrival=0;if(s.composing)return}
 if(inWork()&&['history','settings','setting','skin'].includes(p))return;
 stopDwell();if(p==='board'){if(inWork()){closePages();s.scope=true;outOfOrbit()}else go('work');return}if(s.place==='edge')go('island',true);
 if(!p)return closePages();
 if(s.page===p&&p!=='detail'&&!detached){back();return}
 if(s.page&&s.page!==p)s.back.push({page:s.page,section:s.section,top:$('.paneScroll')?.scrollTop||0});
 s.page=p;s.section=section;s.menu='';s.filter=p==='board'?'all':s.filter;s.pinned=true;
 layers();if(!inspect){const f=$('.pane .back,.flightLog .back');f?.focus({preventScroll:true,focusVisible:false})}
}
let litTask=null;
function highlightTask(t){
 if(litTask===t)return;
 if(litTask){const marker=$('button:is(.marker,.cityHot)[data-v="'+litTask.dataset.v+'"]');marker?.classList.remove('indexHover');if(marker)map?.hover(+marker.dataset.num,0)}
 litTask=t||null;
 if(t){
  const marker=$('button:is(.marker,.cityHot)[data-v="'+t.dataset.v+'"]');
  if(marker){marker.classList.add('indexHover');map?.hover(+marker.dataset.num,1);wake()}
 }
}
for(let event of ['pointerover','focusin'])over.addEventListener(event,e=>{highlightTask(e.target.closest('.indexItem'))});
for(let event of ['pointerleave','focusout'])over.addEventListener(event,()=>highlightTask(null));
function closePages(){if(detached){native.close();return}const roll=s.page==='progress';s.back=[];s.page='';s.menu='';layers();if(roll)$('#bar [data-v=progress]')?.focus({preventScroll:true,focusVisible:false})}
function back(){
 if(s.menu){s.menu='';layers();return}
 if(!s.page)return;
 const prev=s.back.pop();if(!prev){closePages();return}
 s.page=prev.page;s.section=prev.section;layers();
 if($('.paneScroll'))$('.paneScroll').scrollTop=prev.top;
}
let skinLoaded=-1;
function applySkin(id=2){
 if(skinLoaded!==-1&&skinLoaded!==id){
   if(skinLoaded===2)restStreet(true);
   stopDwell();root.classList.remove('orbitingSpace');stage?.w.dispose();mist?.dispose?.();stage=map=mist=null;
   for(const id of ['scene','tide']){const el=$('#'+id);if(el)el.replaceWith(el.cloneNode(false))}
   failed=false;$('#gl').classList.remove('unavailable');root.classList.remove('fogOnly');
   driftX=driftY=aimX=aimY=0;
   bx=by=push=lensX=lensY=releaseX=releaseY=0;labelFlight=null
 }
 if(skinLoaded!==id){forgetGaze();gazeX=gazeY=0}
 skinLoaded=id;
 // Unapproved colour studies never enter the active collection, even through saved or system preferences.
 s.skin=skins[id]?id:0;applyPalette(s.skin);
 $('#deepOnly').media='all';
 root.classList.toggle('dayContrast',s.follow&&lightPref.matches);
 stage?.skin(s.skin);mini?.skin(s.skin);mist?.skin(s.skin);store();need=3
}
function captureInput(){const f=$('#instruction');if(f)s.draft=f.value}
function mount(){
 ui.innerHTML='<canvas id="tide" aria-hidden="true"></canvas><div id="desktopHint"><span>灵犀已收起</span><small>把鼠标移到屏幕上沿的亮线</small>'+btn('work','进入灵犀指挥中心','进入灵犀指挥中心','link')+'</div>'+
 '<div id="lip">'+btn('island','<i></i><b aria-hidden="true"></b>','展开灵犀','strip')+'</div>'+
 '<div id="bar"><button id="emblem" data-a="brand" aria-label="灵犀"><canvas id="mark" width="145" height="92" aria-hidden="true"></canvas><small>'+v+'</small></button>'+
 '<div id="barInside"></div></div>'+
 '<div id="deck"></div><div id="centreControls"></div><div id="inputBar"></div>';
 $('#lip').addEventListener('pointerenter',rise);
 $('#lip').addEventListener('pointerleave',()=>{if(s.place==='edge')clearTimeout(hoverTimer)});
 ui.addEventListener('pointerenter',()=>clearTimeout(hoverTimer));
 ui.addEventListener('pointermove',e=>{
  if(s.place!=='island'||!s.motion||dim())return;
  const b=ui.getBoundingClientRect();
  px=2*((e.clientX-b.x)/b.width-.5);py=2*(.5-(e.clientY-b.y)/b.height);
  hoverLight=1;wake()
 });
 ui.addEventListener('pointerleave',()=>{if(s.place==='island'){px=py=hoverLight=0;wake()}});
 ui.addEventListener('pointerleave',e=>{if(!e.relatedTarget?.closest?.('#lip'))fall()});
 document.documentElement.addEventListener('mouseleave',fall);
 ui.addEventListener('focusin',()=>clearTimeout(hoverTimer));ui.addEventListener('pointerdown',()=>{if(s.place==='island'){s.pinned=true;clearTimeout(hoverTimer)}});
}
function makeStage(){
 if(!stage&&!inspect&&s.skin===2){
  if(s.place==='island')prepareStreet();
  if(s.place==='edge')restStreet()
 }
 if(!stage&&!failed&&inWork()){
  try{stage=s.skin===2?cityStage($('#scene')):s.skin?tideStage($('#scene')):createStage($('#scene'));map=stage.map||starMap(stage.w);stage.skin(s.skin);map.selectLink(s.branch)}catch(e){failed=true;console.warn('画布初始化失败',e.message);$('#gl').classList.add('unavailable');}
 }
 if(!mist&&s.place==='island'&&!root.classList.contains('fogOnly')){
  try{mist=(s.skin===2?streetVeil:s.skin?lagoonVeil:veil)($('#tide'));mist.skin(s.skin)}catch(e){console.warn('背景渲染失败',e.message);root.classList.add('fogOnly')}
 }
 if(!mini&&s.place!=='edge'&&!detached&&!root.classList.contains('flatLogo')){
  try{mini=createStage($('#mark'),true);mini.skin(s.skin)}catch(e){root.classList.add('flatLogo');$('#mark').style.background="center / 100% auto no-repeat url('"+document.querySelector('link[rel=icon]').href+"')";console.warn('标志渲染失败',e.message)}
 }
 resize();
}
function touchMouse(x,y){if(!s.motion)return;px=(x/innerWidth-.5)*2;py=(.5-y/innerHeight)*2;}
function resize(){
 const scale=inspect?1:Math.min(window.devicePixelRatio||1,Math.max(.85,Math.min(1.65,Math.sqrt(2280000/(innerWidth*innerHeight)))));
 if(inWork()){
  if(stage&&s.skin===2&&isNative&&innerWidth<=470&&innerHeight<=362&&screen.availWidth>470){
    const w=screen.availWidth,h=screen.availHeight;
    stage.w.size(w,h,Math.min(devicePixelRatio||1,Math.max(.85,Math.min(1.65,Math.sqrt(2280000/(w*h))))))
  }else stage?.resize(scale)
 }
 if(s.place==='island')mist?.resize();
 if(s.place!=='edge'&&!detached)mini?.resize(2);need=3;
}
window.addEventListener('resize',resize);
function closeLayer(){
 if(s.menu||s.page)back();
 else if(detached)native.close();
 else if(inWork()&&s.composing){s.composing=false;s.revising=0;s.intent='auto';s.draft='';render()}
 else if(inWork()&&s.branch>=0&&s.moment>=0)moment(-1);
 else if(inWork()&&s.branch>=0)setBranch(-1);
 else if(inWork()&&s.selected)outOfOrbit();
 else if(inWork()&&s.life)changeLife(false);
 else if(inWork()&&!s.scope)toggleScope();
 else if(inWork()&&s.skin===2&&stats?.manualOrbit){map.move('reset');wake()}
 else if(inWork()&&s.skin!==2&&map?.hasCustomView?.()){map.resetView();wake()}
 else if(inWork()&&s.skin===2)cityReturn();
 else if(inWork())go('island',true);
 else if(s.place==='edge'){if(isNative)native.close();else go('work')}
 else go('edge')
}
function frame(time){
 if(inspect)return;
 const rate=dim()&&!(s.skin===2&&s.life)?280:1000/(inWork()?60:s.skin===2?30:27);
 if(document.hidden||detached||s.place==='edge'){next=0;return}
 if(time-next<rate-2&&!need)return;
 let dt=Math.min(.067,Math.max(0,(time-next)*.001));next=time;t+=dim()?0:dt;
 const toward=(x,g,speed)=>dim()?g:x+(g-x)*(1-Math.exp(-dt*speed));
 const move=dim()?1:Math.min(1,dt*1.07);
 alpha+=Math.min(move,Math.max(-move,(s.life?1:0)-alpha));
 swimYaw=toward(swimYaw,swimGoal,6.8);
 sx=toward(sx,px,3.05);sy=toward(sy,py,3.05);
 pulse=toward(pulse,0,2.8);
 const w=innerWidth;camera=toward(camera,goal,6.7);
 if(inWork()&&stage){
  const k=alpha*alpha*(3-2*alpha);
  // The live scene and its labels share a single camera.
  orbitFrame(t,dt);stage.render({t,life:k,yaw:swimYaw,x:sx,y:sy,flare:Math.max(pulse,s.listening?.69:0),resting:1});
 }
 if(mist&&s.place==='island'){light=toward(light,s.motion?hoverLight:0,5.1);mist.draw(t,sx,sy,Math.min(1,light+.35*pulse))}
 if(s.skin===2){
  if(!s.motion||dim())forgetGaze();
  gazeX=toward(gazeX,wishX,5.7);gazeY=toward(gazeY,wishY,5.7);
 }
 if(mini&&(need||time-sceneAt>42)){
  sceneAt=time;
  mini.render({t:dim()?1.86:t,life:1,yaw:-.23+sx*.3,x:.1,y:sy,flare:0,resting:1})
 }
 need=Math.max(0,need-1);
}
let rq=0;function loop(time){rq=0;if(!inspect&&!detached&&s.place!=='edge'){frame(time);if(!dim()||need>0||s.skin===2&&s.life)rq=requestAnimationFrame(loop)}}
function wake(){need=3;if(!rq&&!inspect&&!detached)rq=requestAnimationFrame(loop)}
function changeLife(force){
 openAfterArrival=0;s.moment=-1;
 stopDwell();s.selected=0;s.branch=-1;map?.selectLink(-1);s.composing=false;s.scope=true;s.life=force??!s.life;swimGoal=0;pulse=.74;render();wake()
}
let suppressContextMenuUntil=0;
let rightClickStart=null;
function isBlankRightClickTarget(target){
 if(!target?.closest)return false;
 if(target.closest('button,a,input,textarea,select,[contenteditable],#bar,#centreControls,#inputBar,.branchPanel,.pane,.flightLog,.chooser,.lx-modal-card'))return false;
 return inWork()||!!s.page||!!s.menu;
}
function canRotate(ev){return s.skin!==2&&inWork()&&!s.page&&!s.selected&&!s.composing&&!s.menu&&!ev.target.closest('button,input,textarea,#bar,.commandWrap,#overlays,nav,[data-stop]')}
document.addEventListener('pointermove',ev=>{
 if(inWork()&&s.selected&&!s.page&&!s.composing&&s.motion){touchMouse(ev.clientX,ev.clientY);return}
 if(!canRotate(ev)&&!drag)return;
 if(!drag)touchMouse(ev.clientX,ev.clientY);
 if(drag){
  if(dwell)stopDwell();
  let dx=ev.clientX-drag.x,dy=ev.clientY-drag.y;
  let stepX=ev.clientX-drag.lastX,stepY=ev.clientY-drag.lastY;
  drag.lastX=ev.clientX;drag.lastY=ev.clientY;
  drag.moved=drag.moved||Math.abs(dx)+Math.abs(dy)>5;
  if(drag.moved){
   if(s.life)swimGoal=drag.yaw+dx*.014;
   else if(s.skin!==2&&s.scope&&map?.orbit){
    map.orbit(stepX,stepY);
   }else{px=Math.max(-3.4,Math.min(3.4,dx*.018));py=Math.max(-2,Math.min(2,-dy*.007))}
  }
  wake();
  return;
 }
});
document.addEventListener('pointerdown',ev=>{
 if(ev.button===2){
  if(isBlankRightClickTarget(ev.target)){
   rightClickStart={x:ev.clientX,y:ev.clientY};
   suppressContextMenuUntil=performance.now()+450;
  }
  return;
 }
 if(ev.button!==0||!canRotate(ev))return;
 drag={x:ev.clientX,y:ev.clientY,lastX:ev.clientX,lastY:ev.clientY,moved:false,mode:'orbit',yaw:swimGoal,wasX:aimX,wasY:aimY};
 if(s.skin!==2&&!s.life&&s.scope){map?.setDragging?.(true);root.classList.add('orbitingSpace')}
 if(ev.target.setPointerCapture)ev.target.setPointerCapture(ev.pointerId);
});
document.addEventListener('pointercancel',()=>{drag=null;rightClickStart=null;map?.setDragging?.(false);root.classList.remove('orbitingSpace')});
document.addEventListener('pointerup',ev=>{
 if(ev.button===2){
  const start=rightClickStart;rightClickStart=null;
  if(start&&Math.hypot(ev.clientX-start.x,ev.clientY-start.y)<6&&!portalClosing&&isBlankRightClickTarget(ev.target)){
   suppressContextMenuUntil=performance.now()+450;
   closeLayer();
  }
  return;
 }
 if(!drag)return;const {moved}=drag;drag=null;
 map?.setDragging?.(false);root.classList.remove('orbitingSpace');
 if(!moved&&canRotate(ev)){pulse=1;
  let dist=Math.hypot((ev.clientX-innerWidth*.5)/(innerHeight*.41),(ev.clientY-innerHeight*.476)/(innerHeight*.33));
  if(dist<1.02&&!s.scope||s.life)changeLife();else wake()
 }else if(s.life)touchMouse(ev.clientX,ev.clientY);
 else wake();
});
document.addEventListener('contextmenu',ev=>{
 if(performance.now()<suppressContextMenuUntil||isBlankRightClickTarget(ev.target))ev.preventDefault();
});
document.addEventListener('wheel',ev=>{
 if(s.skin!==2&&inWork()&&!s.page&&!s.menu&&!s.selected&&!s.composing&&!s.life&&s.scope&&map?.zoomBy&&!ev.target.closest('#overlays,.pane,.chooser')){
  ev.preventDefault();map.zoomBy(ev.deltaY);wake();
 }
},{passive:false});
document.addEventListener('dblclick',ev=>{
 if(s.skin===2&&inWork()&&stats?.manualOrbit&&ev.target.closest?.('.cityLens')){map?.move('reset');wake();return}
 if(s.skin!==2&&canRotate(ev)&&map?.hasCustomView?.()){map.resetView();wake();}
});

function viewBar(){
 const small=!inWork();$('#emblem small').textContent=small?v:'';
 const word='<span class="word" aria-label="灵犀">灵犀</span>';
 const title='<div class="identity">'+word+(small?'<span class="stateNote">'+heart()+esc(bridge.isScreenActive()?'语音+看屏中':bridge.isVoiceActive()?'双工语音中':s.listening?'聆听示意':s.queue.length?'本次 · '+s.queue.length+' 件事':'待命中')+'</span>':'<span class="letters">Lingxdive</span>')+'</div>';
 const closeNative=isNative?I('quit','x','退出样片','iconbtn quit','',18):'';
 const buttons=!small?'':I('work','orbit',commandName,'iconbtn heroNav','',22)+
  I('page','history','聊天记录','iconbtn','history',19)+I('page','palette','换肤','iconbtn','skin',19)+I('page','sliders-horizontal','设置','iconbtn','settings',19)+'<i class="hairline"></i>'+
  I('edge','chevrons-up','收回边缘','iconbtn','',19)+closeNative;
 $('#barInside').innerHTML=title+(small?'<nav aria-label="常用操作">'+buttons+'</nav>':'<div class="stationTitle"><span>指挥中心</span></div>'+workNav(ctx));
 $('#emblem').setAttribute('aria-label',small?commandName:s.skin===2?(s.life?'结束浦江巡航':'浦江巡航'):s.life?(s.skin?'回到水域':'回到星河'):(s.skin?'海豚游动':'星尘游动'));
}
function choiceMode(){
 return btn('menu',ico(s.mute?'volume-x':'messages-square',17)+'<span>'+displayMode()+'</span>'+ico('chevron-up',13),'选择回应方式','textbtn modeButton','mode')
}
function controlBar(){
 if(inWork()&&s.skin===2)syncExit(s);
 $('#centreControls').innerHTML=inWork()?stationTools():s.place==='island'?choiceMode()+'<div class="smallNav">'+btn('work','<span>'+commandName+'</span>'+ico('arrow-up-right',15),commandName,'textbtn enterWork')+'</div>':''
}
function barAction(){
 const have=!!s.draft.trim();
 const va=bridge.isVoiceAvailable();
 const la=bridge.isLocalAsrAvailable();
 return I(have?'say':'listen',have?'arrow-up':s.listening?'square':'audio-lines',have?'发送给灵犀':s.listening?'停止语音':(la?'开启本机离线语音（SenseVoice）':va?'开启实时语音':'开启语音'),'submit'+(s.listening&&!have?' listening':'')+(have?' ready':''),'',have?21:22)
}
function wave(){
 return '<span aria-hidden="true" class="wave">'+Array.from({length:13},(_,i)=>'<i style="--n:'+Math.round((1+Math.abs(Math.sin(i*.86)*Math.cos(i*.5))*2.7)*3)+'px;--d:-'+((i*131)%880)+'ms"></i>').join('')+'</span>'
}
function inputBar(){
 const work=inWork(),island=s.place==='island';
 if(work&&!s.composing||!work&&!island){$('#inputBar').innerHTML='';return}
 const kind=s.intent==='auto'?I('menu','plus','新建或选择指令方式','iconbtn addBtn','type',21):btn('intent',kinds[s.intent]+ico('x',13),'取消指定类型','typeFlag','auto');
 const va=bridge.isVoiceAvailable();
 const la=bridge.isLocalAsrAvailable();
 const help=bridge.isScreenActive()?'实时双工语音 + 关键帧看屏中 · 说话可随时打断':bridge.isVoiceActive()?(la?'本机 SenseVoice 离线收音中 · 说进气泡后按回车执行':'实时双工语音中 · 说话可随时打断'):s.listening?'正在聆听语音…':la?'本机离线语音已就绪 · 点声波开麦或顶部「语音」':va?'语音已就绪 · 点声波开麦':'可直接打字下达指令';
 const screenBtn=I('screen',bridge.isScreenActive()?'screen-share-off':'screen-share',bridge.isScreenActive()?'停止共享屏幕':'共享屏幕（关键帧实时看屏）','iconbtn lx-screen-btn'+(bridge.isScreenActive()?' on':''),'',19);
 const field='<input aria-label="交代一件事" id="instruction" placeholder="'+(s.listening?'在这里输入你想说的话':instructions[s.intent])+'" value="'+esc(s.draft)+'" autocomplete="off" spellcheck="false" maxlength="1400">';
 $('#inputBar').innerHTML=(work?I('cancelInput','x','取消输入','iconbtn cancelInput'):'')+'<div class="commandWrap"><div class="entry">'+kind+'<i class="hairline"></i>'+field+screenBtn+'<div id="endButton">'+barAction()+'</div></div></div>'+
  '<div class="assist">'+(s.listening?wave():'')+'<span>'+help+'</span></div>';
}
function deck(){
 const a=$('#deck');
 if(inWork()){
  const pending=s.skin===1&&s.selected&&!dim()?a.querySelector('button.marker.locked[data-v="'+s.selected+'"]'):null;
  const ghost=pending?.querySelector('.sight')?.cloneNode(true);
  labelFlight=s.skin?null:captureLabel(a,selected());
  a.innerHTML=paintStars();
  if(ghost){
    ghost.classList.add('trackingExit');ghost.inert=true;ghost.querySelector('.passage')?.remove();
    ghost.style.left=pending.style.left;ghost.style.top=pending.style.top;
    a.querySelector('.fieldRead')?.append(ghost);
  }
  if(labelFlight)for(const old of labelFlight.other){
   const ghost=document.createElement('span');ghost.className=old.cls+' skyExit';if(s.skin){ghost.style.setProperty('--jelly',old.dim);ghost.dataset.reef=old.tone}ghost.dataset.num=old.n;
   ghost.setAttribute('aria-hidden','true');ghost.inert=true;ghost.innerHTML=old.body;if(s.skin){const el=ghost.querySelector('b');if(el){el.classList.add('inkLive');el.querySelector('canvas')?.remove()}}a.append(ghost)
  }
 }else if(s.place==='island'){
  const lines=s.log.slice(0,12).reverse();
  a.innerHTML=lines.length?
   '<div class="recent">'+lines.map(o=>'<div class="excerpt"><span>'+esc(o.role==='friend'?'灵犀':o.when)+'</span><p>'+esc(o.msg)+'</p></div>').join('')+'</div>':
   '<div class="islandIntro"><div class="islandGlow">'+wave()+'</div><p>我在，随时可以交代。</p></div>';
  const recent=$('.recent');if(recent)recent.scrollTop=recent.scrollHeight;
 }else a.innerHTML='';
}
function layers(){
 highlightTask(null);
 const active=document.activeElement;let target=active?.dataset?.a;let val=active?.dataset?.v;
 const old=$('.paneScroll'),same=old&&old.dataset.for===s.page&&old.dataset.part===(s.section||'');
 const top=old?.scrollTop||0;
 root.classList.toggle('reading',!!s.page);
 ui.inert=!!s.page;
 goal=s.page&&inWork()&&!s.selected?(innerWidth>=860?Math.min(.21,224/innerWidth):.04):0;
 if(s.page){
  over.innerHTML=s.page==='progress'?'<div class="veil tideShade" data-a="dismiss"></div>'+progressView(ctx):(!detached?'<div class="veil" data-a="dismiss"></div>':'')+paneView(ctx);
  const section=$('.paneScroll');
  if(same&&section){section.scrollTop=top;$('.pane')?.classList.add('existing')}
 }else if(s.menu){
  const m=s.menu;
  over.innerHTML='<div class="cover" data-a="closeMenu"></div>'+menuView(ctx,m);
  const container=$('.chooser'),hot=$('[data-a=menu][data-v='+m+']');
  if(container&&hot){
   const pos=hot.getBoundingClientRect(),bw=container.offsetWidth;
   const left=Math.max(12,Math.min(innerWidth-bw-12,pos.x+(m==='mode'?0:1)));
   const bottom=Math.min(innerHeight-container.offsetHeight-9,innerHeight-pos.top+12);
   container.style.left=left+'px';container.style.bottom=Math.max(10,bottom)+'px';
  }
 }else over.innerHTML='';
 if(target&&over.children.length){
  let ref=$$('button',over).find(b=>b.dataset.a===target&&b.dataset.v===val);
  if(ref&&document.activeElement!==ref)ref.focus({preventScroll:true,focusVisible:false});
 }
 if(s.menu&&!inspect)$('.chooser button')?.focus({preventScroll:true,focusVisible:false});
 wake();
}
function render(){
 stopDwell();
 root.classList.toggle('entering',inWork()&&s.composing);root.classList.toggle('zoomed',inWork()&&!!s.selected);
 root.classList.toggle('quiet',inWork()&&!orbiting());
 
 root.dataset.place=s.place;
 root.classList.toggle("cruising",inWork()&&s.skin===2&&s.life);root.classList.toggle("explore",inWork()&&!s.scope&&!s.life);
 root.classList.toggle('noMotion',dim());
 root.classList.toggle('stillLine',!s.beacon);
 root.classList.toggle('human',s.listening);
 if(s.place!=='edge'&&!detached)viewBar();
 $('#desktopHint small').textContent=s.hover?'把鼠标移到上沿的亮线，展开灵犀':'点按上沿的亮线，展开灵犀';
 controlBar();deck();inputBar();layers();
 makeStage();wake();
 if(failed&&inWork())$('#gl').dataset.problem='此浏览器无法渲染三维场景，请使用桌面样片或开启图形加速。';
}
// This is an input-to-view hint for an offline concept. It does not decide or execute an action.
function detectIntent(sentence){
 const x=sentence.toLowerCase().trim();
 const text=x.replace(/\s/g,'');
 if(/^(算了|不想|不需要|别|不必|不要|不用|先不|取消|停止|暂停|请别|请不要)/.test(text))return 'brief';
 if(/^(随便聊|我觉得|我想知道|聊聊|什么是|讲讲|你说|怎么|如何|你能不能告诉我)/.test(text))return 'brief';
 const simple=/^(帮我|请你?|麻烦|给我)?(打开|启动|播放|切到|关闭|收起|看一?下|搜一?下|搜索|查一?下|读一?下|显示|看看|提醒我)|^把.+(打开|关掉)$/.test(text);
 if(simple&&!/(然后|接着|并且|再|顺便|同时|还要|并|[，,。])/.test(text)&&!/(启动.{0,14}项目)/.test(text))return 'brief';
 if(/立(一?个)?项|(启动|创建|新建|建|开|筹备|发起|成立|建立|组建|开始|做).{0,22}(项目|工程|课题|专项)|新项目|^project/i.test(text))return 'new';
 if(/(生成|整理|汇总|设计|开发|重构|制作|做出|做[一个几份套]|做好|搞[个一]|弄一|拟[一个]|画[个张一]|起草|撰写|编写|绘制|剪辑|改写|出一|搭[一建]|规划|安排|筹备|策划|分配|委派|调研|研究一下|分析一下|新建任务|跑一|做对比|写[一个份]|建个|帮我.{0,9}(写|做|画|改|汇|排|建|测试)|导出|对比.{1,18}(并|再)|制订|制定|做成|输出|汇成|^任务|^测试|^task|^create|^make|^build|^write)/.test(text))return 'make';
 if(/(方案|计划|清单|排期|文稿|文档|日程|手册|报告|周报|演示稿|海报|样片|画册|设计稿|图纸|短片|短视频|表格|脚本|pptx?|xlsx?|docx?|简报|网站|预算表|邀请函|纪要|模板|素材|课件|行程表|对比表|流程图|提案|排班表|总结|行程|攻略|大纲)/.test(text)&&/(我要|我想要|需要|请|给我|帮忙|麻烦|一[份张个套版篇]|来[份张个套版篇]|准备)/.test(text))return 'make';
 return 'brief'
}
function addTask(name,ty){
 const perch=selected();
 const taken=s.queue.slice(0,2).map(q=>q.reef);
 const reef=perch?.idle?[1,0,2][-perch.id-1]:[0,1,2].find(c=>!taken.includes(c));
 const item={reef,id:++s.id,name,original:name,brief:name,belongs:ty==='new'?'项目':'任务',phase:'noted',result:'',when:getTime(),events:[{when:eventTime(),title:'记录原话',msg:name}]};
 s.queue.unshift(item);s.focusId=item.id;s.group=0;s.scope=true;s.selected=0;s.branch=-1;map?.selectLink(-1);return item;
}
function submit(){
 captureInput();let msg=s.draft.trim();
 if(!msg){focusCmd();return}
 const requested=s.intent;let kind=requested==='auto'?detectIntent(msg):requested;
 s.draft='';s.intent='auto';s.composing=false;s.listening=false;clearTimeout(listenTimer);s.menu='';
 const revising=catalogue().find(o=>o.id===s.revising);s.revising=0;
 if(kind==='change'&&revising){
  revising.name=msg;revising.brief=msg;revising.events.unshift({when:eventTime(),title:'改口',msg});
  saveLog(msg,'change',revising.id);s.focusId=revising.id;
  render();remember();pulse=.91;notify('已保留改口和原话');return;
 }
 if(kind==='finish'&&revising){
  revising.result=msg;revising.phase='done';revising.events.unshift({when:eventTime(),title:'标记完成',msg});
  saveLog('标记完成 · '+revising.name+'：'+msg,'user',revising.id);s.focusId=revising.id;
  render();remember();pulse=.91;notify('已记录成果并标记完成');return;
 }
 function runBridgePrompt(promptText,linkedTask){
  if(bridge.isVoiceActive()){
   bridge.executeVoiceCommand(promptText);
   notify(bridge.getVoiceMode()==='work'?'已通过静默工作模式发送执行…':'已通过陪聊模式发送…',2200);
   return;
  }
  bridge.sendPrompt(promptText).then(res=>{
   const reply=res?.ok?(res.assistantText||'执行完成'):('调用失败：'+(res?.error||'unknown'));
   saveLog(reply,'friend',linkedTask?.id||0);
   if(linkedTask)linkedTask.events.unshift({when:eventTime(),title:res?.ok?'灵犀回复':'执行异常',msg:reply});
   render();notify(reply,3400);wake();
  });
 }
 if(kind==='new'||kind==='make'){
  const fromInside=inWork()&&selected()?.idle;
  const item=addTask(msg,kind);saveLog(msg,'user',item.id);
  if(fromInside){s.selected=item.id;map?.selectLink(-1);bx=by=push=0}
  if(s.place!=='work'&&(s.auto||requested!=='auto'))go('work');else{if(inWork()&&s.life)changeLife(false);else render()}
  notify('已交给灵犀执行…',2100);
  runBridgePrompt(msg,item);
 }else{
  saveLog(msg);
  render();notify('已交给灵犀执行…',2100);
  runBridgePrompt(msg,null);
 }
 pulse=1;focusCmd();wake();
}
function toggleListening(){
 if(s.draft.trim()){submit();return}
 if(bridge.isVoiceActive()){
  bridge.stopVoice();clearTimeout(listenTimer);s.listening=false;render();focusCmd();return;
 }
 if(!inspect&&bridge.isVoiceAvailable()){
  clearTimeout(listenTimer);s.listening=true;pulse=1;render();focusCmd();
  notify(bridge.isLocalAsrAvailable()?'正在开启本机 SenseVoice 离线语音…':'正在开启语音转写…',2200);
  bridge.startVoice();
  return;
 }
 s.listening=!s.listening;clearTimeout(listenTimer);
 if(s.listening&&!inspect)listenTimer=setTimeout(()=>{s.listening=false;render()},5600);
 pulse=1;render();focusCmd();
}

function setState(id,phase){
 const q=catalogue().find(a=>a.id===id);
 if(!q||!Object.hasOwn(stages,phase))return;
 s.focusId=id;q.phase=phase;q.events.unshift({when:eventTime(),title:stages[phase],msg:'手动切换 · 交互示意'});render()
}
function changePref(k){
 if(!Object.hasOwn(pref,k)||typeof pref[k]!=='boolean')return;
 s[k]=!s[k];
 if(k==='bubbles'&&!inspect)ear(s.bubbles,s.bubbles);
 if(k==='follow')applySkin(s.skin);
 if(k==='motion'&&!s.motion){forgetGaze();gazeX=gazeY=px=py=0}
 if(k==='remember'&&!s.remember)try{localStorage.removeItem('lingxdive.city.core065.session.v1')}catch{}
 store();render();
}
function showInline(text){
 s.draft=text;s.composing=inWork();render();focusCmd();
}
function changeIntent(k){
 s.intent=k;s.menu='';s.composing=inWork();if(k!=='change')s.revising=0;
 render();focusCmd()
}
function act(a,v,ev){
 captureInput();
 switch(a){
 case 'quit': if(isNative)native.close();break;
 case 'work':case 'island':case 'edge':
   if(a==='island'&&inWork()&&s.revising){s.intent='auto';s.revising=0}
   go(a,true);break;
 case 'seeProgress':seekProgress(+v);break;
 case 'moment':moment(+v);break;
 case 'returnTrail':moment(-1);break;
 case 'brand': if(s.place==='island')go('work');else if(s.skin===2){if(s.life)changeLife(false);else act('startTour','',ev)}else changeLife();break;
 case 'resetCity':map?.move('reset');wake();break;
 case 'resetSpace':map?.resetView?.();wake();break;
 case 'startTour':
   map?.move('tour');changeLife(true);
   if(dim())act('runTour','',ev);
   break;
 case 'leaveTour':changeLife(false);break;
 case 'runTour':{
   map?.move('pause');
   const p=$('.playTour'),paused=map?.state().halt;
   if(p){p.innerHTML=ico(paused?'play':'pause',18);p.setAttribute('aria-label',paused?'继续巡航':'暂停巡航')}
   wake();break
 }
 case 'cityTime':setBranch(0,ev.target.closest('button'));moment(+v);break;
 case 'cityBack':if(!(ev.detail>1))cityReturn();break;
 case 'cityCore':setBranch(4,ev.target.closest('button'));break;
 case 'sheetStep':rotateSheet(+v);break;
 case 'cityTrace':{const [id,n]=v.split('.').map(Number);seekProgress(id,n);break}
 case 'pageGroup':stepGroup(+v);break;
 case 'overview':outOfOrbit();break;
 case 'branch':setBranch(+v,ev.target.closest('button'));break;
 case 'returnNode':setBranch(-1);break;
 case 'sibling':selectSibling(+v);break;
 case 'scope':toggleScope();break;
 case 'cancelInput':s.intent='auto';s.draft='';s.revising=0;s.composing=false;render();break;
 case 'delay':s.delay=+v;store();render();break;
 case 'page':page(v);break;
 case 'dismiss':closePages();break;
 case 'back':back();break;
 case 'menu':s.menu=s.menu===v?'':v;layers();break;
 case 'closeMenu':s.menu='';layers();focusCmd();break;
 case 'mode':s.mute=v==='mute';s.menu='';bridge.setVoiceMode(s.mute?'work':'chat');store();render();notify(s.mute?'静默工作模式 · 不抢话回嘴':'陪聊模式 · 语音/文字对话');break;
 case 'life':changeLife();break;
 case 'say':submit();break;
 case 'listen':toggleListening();break;
 case 'screen':
   if(bridge.isScreenActive())bridge.stopScreenShare('user');
   else bridge.startScreenShare();
   break;
 case 'intent':changeIntent(v);break;
 case 'new':if(s.branch>=0)setBranch(-1);closePages();changeIntent(v||'make');break;
 case 'skin':{
   const next=+v;
   if(next===3){
     if(navigating)break;
     navigating=true;
     bridge.setTheme('sound-sculpture').finally(()=>{location.href='/?theme=sound-sculpture&place=work'});
     break;
   }
   s.follow=false;applySkin(next);bridge.setTheme(THEME_ID_BY_INDEX[next]);
   try{history.replaceState(null,'','/?theme='+THEME_ID_BY_INDEX[next]+'&place=work')}catch{}
   if(s.place!=='work')go('work',true);else{render();wake()}
   break;
 }
 case 'bridgeDesktopControl':{
   const next=!bridge.isDesktopControlEnabled();
   bridge.setDesktopControl(next).then(r=>{
     if(r?.ok){
       notify(r.fullDesktopControl?'已开启桌面总控制授权（任意窗口常规操控直接放行）':'已关闭桌面总控制授权（恢复白名单校验）',2600);
       if(s.page==='settings'||s.page==='setting')layers();
     }else notify('切换授权失败',2200);
   });
   break;
 }
 case 'bridgeCycleModel':{
   const list=['auto/deepseek-v4.1-flash','workbuddy/hy4.1-flash','auto/glm-5.3-flash','trae-cn/glm-5.3-flash-max'];
   const cur=bridge.getStatus()?.llm?.model||list[0];
   const idx=list.indexOf(cur);
   const next=list[(idx+1)%list.length];
   bridge.setLlmModel(next).then(r=>{
     if(r?.ok){
       notify('主力模型已切换为 '+r.model,2400);
       if(s.page==='settings'||s.page==='setting')layers();
     }else notify('切换模型失败',2200);
   });
   break;
 }
 case 'bridgeObserve':
   bridge.observe('list-windows',[]).then(r=>{
     const raw=r?.details?.result?.data;
     const count=Array.isArray(raw)?raw.length:(raw?.windows?.length??0);
     notify('只读枚举完成：发现 '+count+' 个窗口',2800);
     bridge.refreshStatus();
   });
   break;
 case 'orchProbe':
   bridge.probeOrchestratorAdapters().then(()=>{
     if(s.page==='progress')bridge.patchOrchestratorPanel(over,{projects:s.queue,attr:'data-a'});
     notify('已完成多代理只读探测',2000);
   });
   break;
 case 'orchDelete':
   if(v)bridge.deleteOrchestratorTask(v).then(r=>{notify(r?.ok?'已删除编排卡片':bridge.formatOrchestratorError(r),1800)});
   break;
 case 'orchDispatch':
   if(v)bridge.openOrchestratorDispatchPreview(v).then(r=>{if(!r?.ok)notify(bridge.formatOrchestratorError(r),3000)});
   break;
 case 'orchCancel':
   if(v)bridge.cancelOrchestratorTask(v).then(r=>{notify(r?.cancelled?'已中止外部助手运行':'当前没有运行中的任务',2200)});
   break;
 case 'orchApprove':
   if(v)bridge.updateOrchestratorTask(v,{status:'done'}).then(r=>{notify(r?.ok?'已验收通过':'操作失败',1800)});
   break;
 case 'orchReject':
   if(v)bridge.updateOrchestratorTask(v,{status:'queued'}).then(r=>{notify(r?.ok?'已打回待办':'操作失败',1800)});
   break;
 case 'orchCleanup':
   if(v)bridge.cleanupOrchestratorRun(v).then(r=>{notify(r?.ok?'已清理隔离分支':'分支清理跳过',2000)});
   break;
 case 'orchFilter':
   bridge.setOrchestratorFilter(v||'all');
   break;
 case 'orchClearError':
   bridge.clearOrchestratorError();
   break;
 case 'toggle':changePref(v);break;
 case 'filter':s.filter=v;layers();break;
 case 'setting':page('setting',v);break;
 case 'open':if(!inWork())go('work');centerOn(+v);break;
 case 'state':setState(s.focusId,v);break;
 case 'edit':
  if(!task())break;
  s.branch=-1;map?.selectLink(-1);s.revising=s.focusId;s.draft=(s.skin===2&&heldRevision?.id===s.focusId)?heldRevision.value:task().name;
  if(heldRevision?.id===s.focusId)heldRevision=null;s.intent='change';s.composing=true;closePages();render();focusCmd();$('#instruction')?.select();break;
 case 'finish':
  if(!task())break;
  s.branch=-1;map?.selectLink(-1);s.revising=s.focusId;s.draft=task().result||'';
  s.intent='finish';s.composing=true;closePages();render();focusCmd();break;
 case 'use':{
  const entry=s.log[+v];
  if(!entry||detached)return;
  closePages();s.intent='auto';showInline(entry.msg);break
 }
 case 'detach':
  if(!isNative||detached)break;
  native.detach();storeLog();closePages();break;
 }
 remember()
}
function remember(){
 if(detached||inspect)return;
 bridge.saveSharedProjects(s.queue);
 bridge.saveSharedLogs(s.log);
 if(!s.remember)return;
 try{localStorage.setItem('lingxdive.city.core065.session.v1',JSON.stringify({log:s.log,queue:s.queue,id:s.id,focusId:s.focusId}))}catch{}
}
function restore(){
 if(detached||inspect)return;
 const sharedProjects=bridge.loadSharedProjects();
 const sharedLogs=bridge.loadSharedLogs();
 if(sharedProjects.length||sharedLogs.length){
  s.queue=sharedProjects;s.log=sharedLogs;
  s.id=sharedProjects.reduce((m,q)=>Math.max(m,q.id||0),0);
  if(sharedProjects[0])s.focusId=sharedProjects[0].id;
  return;
 }
 if(!s.remember)return;
 try{
  const z=JSON.parse(localStorage.getItem('lingxdive.city.core065.session.v1')||'{}');
  if(Array.isArray(z.log)&&Array.isArray(z.queue)&&Number.isInteger(z.id)&&Number.isInteger(z.focusId)){
   for(const row of z.log){if(typeof row.msg!=='string'||typeof row.when!=='string')return}
   for(const q of z.queue){if(!Number.isInteger(q.id)||typeof q.name!=='string'||!Array.isArray(q.events)||!stages[q.phase])return}
   for(const key of ['log','queue','id','focusId'])s[key]=z[key];
  }
 }catch{}
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-a]');
 if(!b||b.disabled||portalClosing)return;
 if(s.skin===2&&e.detail>0&&b.matches('button.cityHot')&&!e.target.closest('.cityInfo')){
   const box=b.getBoundingClientRect();
   if(Math.hypot(e.clientX-box.left-box.width*.5,e.clientY-box.top-box.height*.5)>box.width*.5+1)return
 }
 if(s.skin===1&&b.matches('button.marker')&&e.detail>0&&!e.target.closest('.locatorInfo')){
   // An optically transparent route keeps hover while travelling to the callout.
   // Clicking along the route must not navigate.
   const box=b.getBoundingClientRect();
   if(Math.hypot(e.clientX-box.left-box.width*.5,e.clientY-box.top-box.height*.5)>box.width*.5+1)return
 }
 act(b.dataset.a,b.dataset.v||'',e)
});
document.addEventListener('input',e=>{
 if(e.target.id==='uxSeek'){map?.move('seek',e.target.value);wake();return}
 if(e.target.id==='instruction'){
  const was=!!s.draft.trim();
  captureInput();if(was!==!!s.draft.trim())$('#endButton').innerHTML=barAction();
  if(!dim()){pulse=.35;wake()}
 }
});
document.addEventListener('submit',e=>{
 if(!e.target.matches?.('.lx-orch-form'))return;
 e.preventDefault();
 const form=e.target;
 const titleEl=form.querySelector('[name="title"]');
 const title=String(titleEl?.value||'').trim();
 if(!title)return;
 const assignee=String(form.querySelector('[name="assignee"]')?.value||'lingxi');
 const projectId=String(form.querySelector('[name="projectId"]')?.value||'default');
 bridge.createOrchestratorTask({title,assignee,projectId}).then(res=>{
  if(res?.ok){if(titleEl)titleEl.value='';notify('已新建编排任务',1800)}
  else notify(bridge.formatOrchestratorError(res),3000);
 });
});
document.addEventListener('change',e=>{
 if(!e.target.matches?.('.lx-orch-status-select'))return;
 const id=e.target.dataset.taskId;
 const status=e.target.value;
 if(!id||!status)return;
 bridge.updateOrchestratorTask(id,{status}).then(res=>{
  if(!res?.ok){
   notify(bridge.formatOrchestratorError(res),2800);
   if(s.page==='progress')bridge.patchOrchestratorPanel(over,{projects:s.queue,attr:'data-a'});
  }
 });
});
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229)return;
 if(s.skin===2&&s.life&&!s.page&&!s.menu&&inWork()&&e.target.id!=='instruction'&&e.target.id!=='uxSeek'){
  if(e.key===' '&&e.target.tagName!=='BUTTON'){e.preventDefault();act('runTour','',e);return}
  if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();map?.move('seek',(stats?.clock||0)+(e.key==='ArrowLeft'?-2:2));wake();return}
 }
 if(e.key==='Escape'){
  e.preventDefault();
  if(e.repeat)return;
  if(bridge.isVoiceActive())bridge.interruptVoice('ui_escape');
  else if(bridge.isPromptActive())bridge.interrupt('ui_escape');
  if(s.place==='work'){go('island',true);return}
  if(s.menu||s.page){closePages();return}
  if(s.listening){s.listening=false;clearTimeout(listenTimer);render();return}
  if(s.place==='edge'){go('island',true);return}
  return
 }
 if(s.skin===2&&inWork()&&s.selected&&s.branch>=0&&!s.page&&!s.menu&&!s.composing&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&['ArrowLeft','ArrowRight'].includes(e.key)&&!e.target.closest('input,textarea,[contenteditable]')){
  if(!window.getSelection()?.isCollapsed)return;
  e.preventDefault();rotateSheet(e.key==='ArrowRight'?1:-1);return
 }
 if(e.key==='Tab'&&(s.page||s.menu)){
  const all=$$('button:enabled,input,textarea,select:enabled,[tabindex="0"]',over).filter(x=>x.getClientRects().length);
  let ix=all.indexOf(document.activeElement);
  if(all.length&&(ix<0||!e.shiftKey&&ix===all.length-1||e.shiftKey&&ix===0)){e.preventDefault();all[e.shiftKey?all.length-1:0].focus()}
 }
 if(detached)return;
 if(e.key==='Enter'&&e.target.id==='instruction'){
  e.preventDefault();submit();return
 }
 if(e.key==='/'&&!s.page&&!s.menu&&e.target.id!=='instruction'&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
  e.preventDefault();if(!inWork()&&s.place!=='island')go('island',true);if(inWork()){s.composing=true;render()}focusCmd()
 }
 if(inWork()&&s.selected&&s.branch<0&&!s.page&&!s.menu&&e.target.id!=='instruction'&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();selectSibling(e.key==='ArrowLeft'?-1:1);return}
 if(!s.page&&!s.menu&&e.target.id!=='instruction'&&inWork()&&s.life&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
  e.preventDefault();swimGoal+=e.key==='ArrowLeft'?-.52:.52;wake()
 }
});
let pull=null;
document.addEventListener('pointerdown',e=>{
 if(e.button!==0||s.page||s.menu||s.place==='work'||detached||!e.target.closest('#lip,#bar .identity,.handle'))return;
 pull={start:e.clientY,place:s.place};clearTimeout(hoverTimer)
});
document.addEventListener('pointermove',e=>{
 if(!pull||e.buttons!==1)return;const diff=e.clientY-pull.start;
 if(diff>3&&s.place==='edge'){go('island',true);pull=null}
 if(diff<-18&&s.place==='island'){go('edge');pull=null}
});
document.addEventListener('pointerup',()=>pull=null);
document.addEventListener('pointercancel',()=>pull=null);
window.addEventListener('blur',()=>{drag=null;pull=null;rightClickStart=null;map?.setDragging?.(false);root.classList.remove('orbitingSpace')});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)wake()});
window.addEventListener('resize',()=>{if(inWork())refreshPositions();if(s.page)goal=innerWidth>=860&&inWork()&&!s.selected?Math.min(.21,224/innerWidth):0;wake()});
reduced.addEventListener('change',()=>render());
const lightPref=matchMedia('(prefers-color-scheme: light)');
lightPref.addEventListener('change',m=>{if(s.follow){applySkin(s.skin);render()}});
if(detached){
 native.onLog(rows=>{s.log=rows;layers()});
 native.requestLog();
}
if(isNative&&!detached)native.onRaise(()=>{if(s.place==='edge')go('island',true)});
function init(){
 root.classList.toggle('native',isNative);root.classList.toggle('inspect',inspect);
 mount();restore();applySkin(s.skin);
 render();storeLog()
}
init();
if(inspect){
 const initial=JSON.parse(JSON.stringify(s));let last='';let serial=0;
 function at(o={}){
  const {skin=2,t=1.7,life=0,flare=0,yaw=0,x=0,y=0,place='work',page='',section='',menu='',draft='',line='',items=[],listen=false,chat=false,clean=false,camera:cam,compact=false}=o;
  const args=JSON.stringify([skin,life>.5,place,page,section,menu,draft,line,items,listen,chat,clean,compact,o.focus,o.events,o.view,o.draftMode,o.selected,o.branch,o.moment]);
  if(args!==last||o.reset){
   last=args;Object.assign(s,JSON.parse(JSON.stringify(initial)));s.place=place;s.life=life>.5;s.page=page;s.section=section;s.draft=draft;s.menu=menu;s.listening=listen;s.mute=!chat;
   for(let v of items){let item=addTask(v.name,v.ty||'make');if(stages[v.phase])item.phase=v.phase;saveLog(item.name,'user',item.id)}
   if(o.focus)s.focusId=o.focus;
   s.scope=o.view!=='cosmos';s.composing=!!(o.draftMode||draft||listen);s.selected=o.selected??0;s.branch=o.branch??-1;s.moment=o.moment??-1;map?.selectLink(s.branch);if(s.selected)s.focusId=s.selected;
   if(o.events&&task())task().events=o.events;
   if(line)saveLog(line);
   root.classList.toggle('compact',compact);root.classList.toggle('clean',clean);
   applySkin(skin);notify('');render();serial++;
  }
  if(stage&&inWork()){
   typePreview={pose:o.pose,tour:o.tour,hover:o.hover??-2,gain:o.gain??1,signal:o.signal??-1,heart:o.heart,signalGain:o.signalGain??1};
   camera=cam??goal;
   orbitFrame(t,o.progress===undefined?6:0,o.progress!==undefined,o.progress,o.turn);stage.render({t,life,flare,x,y,yaw,phase:o.phase||0});
  }
  if(mist&&place==='island')mist.draw(t,x,y,flare);
  if(mini&&place!=='edge'){
   if(o.markSize){const el=$('#mark');el.style.width=o.markSize[0]+'px';el.style.height=o.markSize[1]+'px';mini.resize(o.markScale||1)}
   mini.render({t,life:1,yaw:o.logoYaw??-.23,x:skin===2?x:.1,y:skin===2?y:0});
   if(o.markSize)window.logoFrame=$('#mark').toDataURL('image/png')
  }
  return serial;
 }
 window.studio={at,prepare:()=>true,status:()=>({main:stage?.status(),mini:mini?.status(),orbit:stats}),state:()=>JSON.parse(JSON.stringify(s)),detect:detectIntent,render,wake};
}
