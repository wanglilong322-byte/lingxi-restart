import {brand} from './luminous.js';
import {nomenclature,witness} from './strands.js';
import {miniature} from './seeds.js';
import {theatre} from './theatre.js';
import {sites,clamp,ease,soft,mix,gate} from './lens.js';
import {localSound,soundTrail} from './sound.js';
import {liveMark} from './sign.js';
import {parts,sections,chapters,states,foot,sheet,mainView,html,button,tool,stamp,drawer,subPage,ribbon,showRows} from './views.js';
import {createLingxiBridge,THEME_ID_BY_INDEX} from '/bridge.js';
import {thumbs} from '/core/thumbs.js';
let navigating=false;
const bridge=createLingxiBridge({
 onStatusChange:()=>{if(s.page==='settings')sub()},
 onThemeChanged:(themeId)=>{
  if(navigating||themeId==='sound-sculpture')return;
  navigating=true;
  location.href='/?theme='+encodeURIComponent(themeId)+'&place='+encodeURIComponent(s.mode);
 },
 onOrchestratorChange:()=>{
  if(s.panel==='all'&&!bridge.patchOrchestratorPanel($('#aside'),{projects:tasks,attr:'data-do'}))show('all');
  bridge.patchProjectBoardSummaries(document);
 },
 onDispatchResult:(r)=>{if(r?.message)note(r.message)},
 onVoiceStateChange:(v)=>{
  if(v.event==='ready'){
   note('实时双工语音已连接 · 可随时打断');
  }else if(v.event==='user_transcript'&&v.isFinal&&v.text){
   logs.unshift({when:stamp(),role:'user',msg:v.text});syncShared();
  }else if(v.event==='assistant_transcript_done'&&v.text){
   logs.unshift({when:stamp(),role:'friend',msg:v.text});syncShared();note(v.text);
  }else if(v.event==='tool_call_start'){
   note('正在调用 '+String(v.name||'')+'…');
  }else if(v.event==='tool_call_end'){
   note(v.blocked?'硬闸门已拦截：'+String(v.name||''):'已完成：'+String(v.name||''));
  }else if(v.event==='interrupt'){
   note('已打断播报');
  }else if(v.event==='error'&&v.message){
   note('语音通道：'+v.message);
  }
 },
 onScreenStateChange:(st)=>{
  s.screen=Boolean(st.active);
  if(st.event==='started')note('已开启屏幕共享（关键帧去重）');
  else if(st.event==='stopped')note('已停止屏幕共享');
  else if(st.event==='error'&&st.message)note('屏幕共享：'+st.message);
  if(s.mode==='work')bar();
  else if(s.mode==='island')showDrawer();
 }
});
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],root=document.body,web=window.lxShell;
const lab=location.hash==='#lab',desktop=!!web,record=web?.role==='records';
const shell=$('#shell'),float=$('#float'),scene=$('#scene'),status=$('#toast');
let view,mark,profile,frameId=0,popId=0,backId=0,offId=0,hover=-1,drag=null,queue=null,openTime=0,scale=1;
const tasks=[],logs=[],prefs=matchMedia('(prefers-reduced-motion:reduce)');
function hydrateShared(){
 const shared=bridge.loadSharedProjects();
 for(const p of shared){
  tasks.push({
   id:p.id,
   brief:p.brief||p.original||p.name,
   name:p.name,
   kind:p.belongs==='任务'?'任务':'项目',
   phase:p.phase==='done'?2:(p.phase==='pause'||p.phase==='hold'?1:0),
   result:p.result||'',
   events:(p.events||[]).map(e=>({when:e.when||stamp(),role:e.title||'记录',msg:e.msg||''}))
  });
 }
 const sharedLogs=bridge.loadSharedLogs();
 for(const r of sharedLogs){
  logs.push({when:r.when||stamp(),role:r.role||'user',msg:r.msg||''});
 }
}
function syncShared(){
 bridge.saveSharedProjects(tasks.map((q,i)=>({
  id:q.id||(tasks.length-i),
  name:q.name,
  original:q.brief,
  brief:q.brief,
  belongs:q.kind==='任务'?'任务':'项目',
  phase:q.phase===2?'done':q.phase===1?'pause':'noted',
  result:q.result||'',
  when:q.events[0]?.when||stamp(),
  events:q.events.map(e=>({when:e.when,title:e.role,msg:e.msg}))
 })));
 bridge.saveSharedLogs(logs.map(r=>({when:r.when,role:r.role,msg:r.msg,id:0})));
}
hydrateShared();
const s={mode:record?'records':'work',page:'',open:false,active:false,index:0,group:0,sub:0,panel:'',clean:false,waiting:false,paused:false,mic:false,screen:false,space:false,addKind:0,draft:'',stay:false,quiet:true,reduce:prefs.matches,finish:0};
const P={t:24.69,clock:0,bloom:0,focus:0,index:s.index,begin:0,history:soundTrail(),slide:0,near:[0,0,0,0,0],gesture:{x:0,z:0,a:0},volume:0,offsetX:0,offsetY:0,zoom:0,finish:0};
// One object. The centre and four inner sites are only available once the
// first camera move resolves. Their signatures are different under the lens.
P.flex=[0,0,0,0,0];
const weightOf=i=>parts.map((_,j)=>+(j===i));
let transfer=null;
function selectInside(i){
 if(!s.active||i===s.index||!parts[i])return;
 const wasOpen=s.panel==='detail';
 const from=P.weights||weightOf(s.index);
 transfer=s.reduce?null:{from,at:0};P.weights=transfer?from:null;
 s.index=P.index=i;s.sub=i;inspectOnArrival=false;
 if(wasOpen)show('detail',i);else{clearHand();bar()}
}
let inspectOnArrival=false,exitAfterFold=false;
function greet(dt){
 for(let i=0;i<5;i++){
   const near=!s.active?i===hover:(i===s.index&&P.focus<.69);
   const on=near&&!s.panel&&!s.clean&&!s.paused&&!s.reduce;
   if(!s.paused)P.flex[i]=s.reduce?0:clamp(P.flex[i]+dt*(on?1/.82:-1/.91))
 }
}
const desired={gesture:null,offsetX:0,offsetY:0,zoom:0,x:0,y:0};
let raw=0,age=0,last=0,manual=false,trial=0,swirl=0,signAt=0;
let pointerTime=performance.now(),lastHit=null,bodyClick=0,userTurn=0,userLift=0,macro=0,pressedTry=false,lastGlow=0;
const clearTimer=()=>{clearTimeout(offId);clearTimeout(backId)};
function wake(){pointerTime=performance.now();root.classList.remove('zen')}
const delta=(a,b,k)=>Math.abs(a-b)<.0001?b:mix(a,b,k);
const capacity=()=>Math.max(1,tasks.length);
const task=()=>tasks[s.group]||chapters[0];
const items=()=>sections(task());
const pickable=()=>!s.active&&!s.panel&&!queue&&!s.clean&&P.focus<=.03&&(s.open?P.bloom>=.96:P.bloom<=.035);
function note(txt){
 status.textContent=txt;status.classList.add('visible');clearTimeout(popId);
 popId=setTimeout(()=>status.classList.remove('visible'),2400)
}
function notify(action,txt){logs.unshift({when:stamp(),role:action,msg:txt});web?.log(logs)}
const mic=localSound((a,warn)=>{
 s.mic=a;s.waiting=mic.pending;if(!a&&!s.waiting)web?.micOff();root.classList.toggle('hasMic',a);wake();
 if(warn)note(warn);
 if(a){
  if(s.panel==='sound')dismiss();
  if(s.paused)s.paused=false;
  if(bridge.isVoiceAvailable()&&!bridge.isVoiceActive()){
   note(bridge.isLocalAsrAvailable()?'正在开启本机离线语音…':'正在连接实时双工语音…');
   bridge.startVoice().catch(()=>{});
  }else note('正在拾音　·　仅在本机分析，不保存声音');
 }
 if(s.mode==='work')bar()
});
function stopSound(){mic.stop();if(bridge.isScreenActive())bridge.stopScreenShare('stop_sound');if(bridge.isVoiceActive())bridge.stopVoice();s.space=false;pressedTry=false;P.volume=0;trial=0;root.classList.remove('testing')}
function sub(){float.innerHTML=s.page?subPage(s,logs,desktop,{thumbs,bridge}):''}
function getPrefs(){
 try{let values=JSON.parse(localStorage.getItem('lxSculpture-076')||'{}');
 for(let k of ['reduce','stay','quiet'])if(typeof values[k]==='boolean')s[k]=values[k];
 s.reduce=s.reduce||prefs.matches;if([0,1,2].includes(values.finish))s.finish=values.finish
 }catch(_){}
}
function persist(){
 try{localStorage.setItem('lxSculpture-076',JSON.stringify({reduce:s.reduce,stay:s.stay,quiet:s.quiet,finish:s.finish}))}catch(_){}
}
function sceneSize(){
 if(!view||s.mode!=='work')return;
 const w=innerWidth,h=innerHeight;if(w<320||h<200)return;
 let d=clamp(devicePixelRatio,1,1.75);
 const high=Math.min(d*(w*h<1810000?1.22:1),Math.sqrt(2592000/(w*h)));
 view.resize(w,h,high*scale)
}
function logo(){
 if(!$('.signholder'))return;
 if(!mark)mark=liveMark();
 mark.mount($('.signholder'))
}
function bar(){
 root.classList.toggle('isClean',s.clean);
 root.classList.toggle('inset',!!s.panel);
 root.classList.toggle('focused',s.active);
 if(s.mode!=='work'||!$('#bar'))return;
 // Publish the hit targets and their visible state in the same event, even
 // if the compositor is still drawing the inspector's exit animation.
 const H=$('#halo'),dots=$('#points');
 if(H)H.inert=!!s.panel||!s.active||s.clean||P.focus<.88;
 if(dots)dots.inert=!pickable();
 root.classList.toggle('blooming',s.open);
 $('#bar').innerHTML=foot(s,task(),tasks.length)
}
function makeWork(){
 if(!view)view=theatre(scene);
 shell.innerHTML=mainView(items());
 s.active=!!s.active;bar();logo();sceneSize()
}
function refill(){
 const p=$('#points');
 if(!p)return;
 const node=document.createElement('template');node.innerHTML=mainView(items());
 p.innerHTML=node.content.querySelector('#points').innerHTML;bar();
}
function clearHand(){desired.gesture=null;hover=-1;drag=null;s.space=false;pressedTry=false;lastHit=null;root.classList.remove('testing')}
function to(mode){
 if(s.mode===mode&&shell.firstChild)return;
 if(mode!=='work'){stopSound();s.active=s.open=inspectOnArrival=exitAfterFold=false;transfer=P.weights=null;P.bloom=0;P.flex.fill(0);P.near.fill(0);s.index=P.index=0;s.panel='';s.clean=false;clearHand();P.focus=0;P.history.reset();view?.reset();P.slide=0;raw=0;queue=null;userTurn=userLift=macro=0}
 clearTimeout(backId);clearTimeout(offId);clearTimeout(popId);status.classList.remove('visible');
 float.innerHTML='';s.page='';s.mode=mode;root.dataset.mode=mode;wake();
 if(web&&!record)web.view(mode);
 shell.innerHTML='';profile=null;
 if(mode==='work'){
   root.classList.remove('inset');P.begin=s.reduce?1:0;age=0;makeWork()
 }else if(mode==='edge')shell.innerHTML=ribbon();
 else if(mode==='island'){s.addKind=0;s.draft='';showDrawer()}
 else if(mode==='records'){recordList();web?.requestLog()}
}
function showDrawer(){shell.innerHTML=drawer(s,logs,desktop);profile=null;logo()}
function recordList(){shell.innerHTML='<div class="history"><div class="cap"><h2>聊天记录</h2>'+tool('quit','关闭','x')+'</div><div class="scroll">'+showRows(logs,'还没有交代内容。')+'</div></div>'}
function dismiss(){
 if(!s.panel)return;wake();
 const box=$('#sheet');s.panel='';root.classList.remove('inset');
 if(box){box.classList.add('retiring');box.inert=true;setTimeout(()=>{if(box.parentElement)box.remove()},s.reduce?0:370)}
 $$('.bud').forEach(x=>x.classList.remove('lit'));bar();clearHand()
}
function show(layer,sub=s.index){
 wake();inspectOnArrival=exitAfterFold=false;
 s.clean=false;clearHand();
 const same=!!s.panel;
 if(layer==='detail')s.sub=sub;
 s.panel=layer;
 $('#aside').innerHTML=sheet(s,task(),tasks,bridge);bar();
 if(same)$('#sheet').classList.add('opened');
 $$('.bud').forEach((x,i)=>x.classList.toggle('lit',layer==='detail'&&s.sub===i));
 if($('#notes')){
  const field=$('#notes');
  field.focus({preventScroll:true});field.setSelectionRange(field.value.length,field.value.length);
 }
}
function impulse(x,z,strength=1){
 if(s.reduce||s.mode!=='work'||!view)return;
 if(s.paused){s.paused=false;bar()}
 view.pulse({x,z},P.clock,strength)
}
function home(){
 userTurn=userLift=macro=0;
 if(s.active||queue)overview();
 Object.assign(desired,{offsetX:0,offsetY:0,zoom:0});
 if(s.reduce)Object.assign(P,{offsetX:0,offsetY:0,zoom:0})
}
function unfurl(open){
 if(s.panel)dismiss();
 s.open=open;s.active=false;queue=null;inspectOnArrival=exitAfterFold=false;
 clearHand();s.clean=false;if(!raw)s.index=P.index=0;userTurn=userLift=macro=0;
 // A held mouse over the bud must not count as another click on its heart.
 bar();
}
function land(i){
 if(!Number.isInteger(i)||i<0||i>4)return;
 if(!s.open){if(!i&&!s.active&&P.bloom<=.04)unfurl(true);return}
 if(P.bloom<.955)return;
 if(s.panel==='detail'&&i===s.index)return;
 if(s.panel)dismiss();
 if(s.active&&i===s.index&&raw>.92){show('detail',i);return}
 clearHand();s.clean=false;
 if((s.active||raw>.001)&&s.index!==i){
  queue={i};s.active=false;inspectOnArrival=false;bar();return
 }
 queue=null;s.index=P.index=i;s.sub=i;s.active=true;inspectOnArrival=true;
 userTurn=userLift=macro=0;hover=-1;bar()
}
function jump(absolute){
 if(absolute<0||absolute>=tasks.length)return;
 if(s.panel)dismiss();
 const changed=s.group!==absolute;
 s.group=absolute;refill();
 if(changed||!s.open||s.active)unfurl(false);
}
function overview(){
 if(s.panel)dismiss();
 s.active=false;inspectOnArrival=false;clearHand();queue=null;bar()
}
function back(){
 if(record){web?.close();return}
 if(s.page){s.page='';sub();return}
 if(s.mode==='island'){to('edge');return}
 if(s.mode==='edge')return;
 if(s.panel){dismiss();return}
 if(s.clean){s.clean=false;bar();return}
 if(s.active||queue!==null){overview();return}
 if(s.open){unfurl(false);return}
 if(P.bloom>0||raw>0){exitAfterFold=true;return}
 to('island')
}
function amend(q,role,msg){
 q.events.unshift({msg,when:stamp(),role});notify(role,msg);
 if(!s.quiet)logs.unshift({msg:role+' · '+q.name,when:stamp(),role:'样片'});
 syncShared();web?.log(logs);refill()
}
function commit(content){
 let val=content.trim();
 if(!val){note('先写一点内容');return}
 if(s.mode==='island'||s.panel==='create'){
  let kind=s.addKind?'项目':'任务',name=val.split(/[\n。？！]/)[0].slice(0,32)||val.slice(0,32);
  const q={id:tasks.reduce((m,x)=>Math.max(m,x.id||0),0)+1,brief:val,name,kind,phase:0,result:'',events:[]};
  tasks.unshift(q);
  s.draft='';if(s.mode==='island')to('work');
  s.group=0;amend(q,'已记录'+kind,val);if(s.panel)dismiss();
  unfurl(false);note('已交给灵犀执行…');
  bridge.sendPrompt(val).then(res=>{
   const reply=res?.ok?(res.assistantText||'执行完成'):('调用失败：'+(res?.error||'unknown'));
   amend(q,res?.ok?'灵犀回复':'执行异常',reply);
   note(reply);
   if(s.mode==='island')showDrawer();
  });
 }else if(s.panel==='edit'){
  const q=task();if(q.idle)return;
  if(q.brief!==val){q.brief=val;q.name=val.split(/[\n。？！]/)[0].slice(0,32)||val.slice(0,32);q.phase=0;q.result='';amend(q,'修改要求',val)}
  show('detail',2)
 }else if(s.panel==='finish'){
  const q=task();if(q.idle)return;
  q.phase=2;q.result=val;amend(q,'本人标记完成',val);dismiss();trial=.52
 }
}
function step(d){
 if(!s.active||queue||P.focus<.93)return;
 selectInside((s.index+d+parts.length)%parts.length)
}
function act(op,v){
 switch(op){
 case 'back':back();break;
 case 'undock':dismiss();break;
 case 'clean':s.clean=!s.clean;inspectOnArrival=false;hover=-1;bar();break;
 case 'reset':home();break;
 case 'freeze':if(s.mic&&!s.paused)stopSound();s.paused=!s.paused;bar();if(s.paused)note('已定格，仍可调整视角');break;
 case 'land':land(+v);break;
 case 'next':step(1);break;
 case 'previous':step(-1);break;
 case 'next-set':case 'prev-set':jump((s.group+capacity()+(op==='next-set'?1:-1))%capacity());break;
 case 'detail':selectInside(+v);break;
 case 'inspect':if(s.active&&P.focus>=.91)show('detail',s.index);break;
 case 'work':if(s.panel==='all')dismiss();else show('all');break;
 case 'add':s.addKind=+v;s.draft='';show('create');break;
 case 'edit':case 'finish':show(op);break;
 case 'hold':{let q=task();if(q.idle)return;q.phase=q.phase===0?1:0;amend(q,q.phase?'暂停':'重新打开',q.name);show('detail');break}
 case 'jump':jump(+v);break;
 case 'sound':if(s.mic)stopSound();else if(s.panel==='sound')dismiss();else show('sound');break;
 case 'listen':show('sound');break;
 case 'mic':if(s.mic||mic.pending)stopSound();else mic.start();break;
 case 'screen':if(bridge.isScreenActive())bridge.stopScreenShare('user');else bridge.startScreenShare();break;
 case 'try':if(!pressedTry&&performance.now()-bodyClick>265)trial=.26;break;
 case 'echo':dismiss();trial=.48;s.paused=false;bar();break;
 case 'splash':dismiss();impulse(sites[s.index][0],sites[s.index][1],1);break;
 case 'enter':to('work');break;
 case 'mode':s.quiet=!s.quiet;bridge.setVoiceMode(s.quiet?'work':'chat');persist();showDrawer();note(s.quiet?'静默工作模式':'陪聊模式');break;
 case 'select-kind':s.addKind=+!s.addKind;showDrawer();$('#line').focus();break;
 case 'close-page':s.page='';sub();break;
 case 'page':s.page=v;sub();break;
 case 'coat':s.finish=+v;persist();sub();break;
 case 'switch-theme':{
  const idx=+v;
  if(idx===3){
   s.page='';sub();to('work');
   break;
  }
  if(THEME_ID_BY_INDEX[idx]){
   if(navigating)break;
   navigating=true;
   const nextId=THEME_ID_BY_INDEX[idx];
   bridge.setTheme(nextId).finally(()=>{location.href='/?theme='+encodeURIComponent(nextId)+'&place=work'});
  }
  break;
 }
 case 'desktop-control':{
  const next=!bridge.isDesktopControlEnabled();
  bridge.setDesktopControl(next).then(r=>{
   if(r?.ok){note(r.fullDesktopControl?'已开启桌面总控制授权':'已关闭桌面总控制授权');sub()}
   else note('切换授权失败');
  });
  break;
 }
 case 'cycle-model':{
  const list=['auto/deepseek-v4.1-flash','workbuddy/hy4.1-flash','auto/glm-5.3-flash','trae-cn/glm-5.3-flash-max'];
  const cur=bridge.getStatus()?.llm?.model||list[0];
  const next=list[(list.indexOf(cur)+1)%list.length];
  bridge.setLlmModel(next).then(r=>{
   if(r?.ok){note('主力模型：'+r.model);sub()}
   else note('切换模型失败');
  });
  break;
 }
 case 'setting':s[v]=!s[v];persist();showDrawer();sub();break;
 case 'separate':web?.detach();break;
 case 'orch-probe':
  bridge.probeOrchestratorAdapters().then(()=>{if(s.panel==='all')bridge.patchOrchestratorPanel($('#aside'),{projects:tasks,attr:'data-do'});note('已完成多代理只读探测')});
  break;
 case 'orch-delete':
  if(v)bridge.deleteOrchestratorTask(v).then(r=>{note(r?.ok?'已删除编排卡片':bridge.formatOrchestratorError(r))});
  break;
 case 'orch-dispatch':
  if(v)bridge.openOrchestratorDispatchPreview(v).then(r=>{if(!r?.ok)note(bridge.formatOrchestratorError(r))});
  break;
 case 'orch-cancel':
  if(v)bridge.cancelOrchestratorTask(v).then(r=>{note(r?.cancelled?'已中止外部助手运行':'当前没有运行中的任务')});
  break;
 case 'orch-approve':
  if(v)bridge.updateOrchestratorTask(v,{status:'done'}).then(r=>{note(r?.ok?'已验收通过':'操作失败')});
  break;
 case 'orch-reject':
  if(v)bridge.updateOrchestratorTask(v,{status:'queued'}).then(r=>{note(r?.ok?'已打回待办':'操作失败')});
  break;
 case 'orch-cleanup':
  if(v)bridge.cleanupOrchestratorRun(v).then(r=>{note(r?.ok?'已清理隔离分支':'分支清理跳过')});
  break;
 case 'orch-filter':
  bridge.setOrchestratorFilter(v||'all');
  break;
 case 'orch-clear-error':
  bridge.clearOrchestratorError();
  break;
 case 'fold':to('edge');break;
 case 'pull':to('island');break;
 case 'quit':web?.close();break;
 }
}
let sampleSent=false,statsFPS=0,framesSeen=0,panelShift=0,slideOrigin=0,slideTravel=0,lastFrame,frames=0,waited=0,slowSamples=0,ready=false,paintAt=0;
function mirrors(frame){
 const w=innerWidth,h=innerHeight,R=$('#points'),H=$('#halo');
 const amt=1-ease(.045,.37,P.focus);
 const opened=P.bloom>.87;
 R.hidden=s.clean||amt<.002;R.inert=!pickable();R.style.opacity=amt;
 R.dataset.stage=s.active?'inside':s.open?(P.bloom<.96?'opening':'revealed'):(P.bloom>.035?'closing':'bud');
 if(!R.hidden){
  for(let i=0;i<5;i++){
   const k=R.children[i],p=frame.spots[i];
   const primary=i===0;
   if(primary){
    const q=task();
    const wanted=opened?'summary':'flower';
    if(k.dataset.stage!==wanted){
     k.dataset.stage=wanted;
     k.dataset.name=opened?'项目总览':q.name;
     k.dataset.sub=opened?(q.idle?'听见花心的脉动':q.name):'轻点展开';
     k.dataset.kind=q.idle?'交互样片':q.kind;
     k.setAttribute('aria-label',opened?'项目总览':'展开花蕾，'+q.name)
    }
   }
   k.dataset.radius=frame.radii[i].toFixed(3);
   const box=Math.max(40,frame.radii[i]*(primary?1.41:1.67));
   k.style.width=box+'px';k.style.height=(primary&&!opened?box*1.15:box)+'px';
   k.style.left=p.x+'px';k.style.top=p.y+'px';
   k.hidden=(!primary&&!opened)||p.x<19||p.x>w-19||p.y<h*.102||p.y>h*.876;
   k.classList.toggle('aimed',hover===i&&pickable())
  }
 }
 const v=frame.opening;
 H.hidden=s.clean||v<.001;H.inert=!!s.panel||v<.94||!s.active;
 if(!H.hidden){
  const node=frame.spots[s.index],a=Math.min(w*.49,h*.409);
  const source=H.querySelector('.source');
  source.style.width=source.style.height=(frame.radii[s.index]*1.33)+'px';
  source.setAttribute('aria-label','查看'+parts[s.index][0]);
  H.style.left=node.x+'px';H.style.top=node.y+'px';H.style.opacity=v;
  H.style.setProperty('--wide',a+'px');
 }
 if(s.mic)$$('.meters i').forEach((node,i)=>node.style.transform='scaleY('+(Math.min(.99,.15+.84*(i%3===0?P.history.low:i%3===1?P.history.mid:P.history.air)+.12*P.history.level))+')');
}
let tBefore=0;
function titles(){
 const time=performance.now()*.001,dt=Math.min(.054,Math.max(.005,time-tBefore));tBefore=time;
 const on=s.mode==='work'&&!s.clean&&!P.hush&&!root.classList.contains('zen');
 const list=[];
 if(on&&!s.panel){
  if(pickable()&&hover>=0){
   const b=$('#points')?.children[hover];if(b&&!b.hidden)list.push(b)
  }
 }
 const rise=s.reduce?0:P.clock;
 if(on)brand(rise,P.history.level,manual);
 nomenclature(rise,P.history.level,s.reduce,manual,!on,dt,list,s.active)
}
function paint(){
 P.hush=!!s.clean||root.classList.contains('pure');
 P.reduced=s.reduce;
 lastFrame=view.draw(P);mirrors(lastFrame);titles();
 if(!ready&&P.begin>.66&&framesSeen>3){ready=true;web?.ready?.({dots:lastFrame.count,width:scene.width,height:scene.height,hdr:lastFrame.hdr})}
 return lastFrame
}
function panelSlide(){
 const el=$('#sheet');
 return s.panel&&el&&innerWidth>704?Math.min(.55,(el.offsetWidth+innerWidth*.036)/innerWidth):0
}
function timeStep(dt,ms){
 const smooth=s.reduce?1:1-Math.exp(-dt*10);
 age+=dt;P.begin=s.reduce?1:soft(0,1.18,age);
 if(queue&&raw===0){let q=queue;queue=null;land(q.i)}
 // Retain the current lens and its address until the microscopic leg has
 // returned. A second Back is allowed during that leg and schedules folding.
 const opened=s.open||raw>0?1:0;
 P.bloom=s.reduce?opened:clamp(P.bloom+dt*(opened?1/1.89:-1/1.49));
 const wanted=s.active&&P.bloom===1?1:0;
 raw=s.reduce?wanted:clamp(raw+dt*(wanted?1/1.59:-1/1.28));
 if(!s.open&&!raw)s.index=0;
 if(!raw&&!P.bloom&&exitAfterFold){exitAfterFold=false;to('island');return}
 P.focus=raw;P.index=s.index;P.finish=s.finish;
 if(raw>=.91&&s.active&&inspectOnArrival&&!s.panel&&!s.clean){
    inspectOnArrival=false;show('detail',s.index)
 }
 if(transfer){
   transfer.at=Math.min(1,transfer.at+dt/.74);
   const v=soft(0,1,transfer.at);
   P.weights=transfer.from.map((x,i)=>mix(x,+(i===s.index),v));
   if(transfer.at>=1||s.reduce||!s.active&&raw<.33)transfer=P.weights=null
 }
 const aim=panelSlide();
 if(Math.abs(aim-panelShift)>.0005){slideOrigin=P.slide;slideTravel=0;panelShift=aim}
 slideTravel=Math.min(1,slideTravel+dt/.493);
 P.slide=s.reduce?aim:mix(slideOrigin,panelShift,soft(0,1,slideTravel));
 for(const k of ['offsetX','offsetY','zoom'])P[k]=delta(P[k],desired[k],smooth);
 P.orbitX=delta(P.orbitX||0,userTurn,smooth);
 P.orbitY=delta(P.orbitY||0,userLift,smooth);P.macro=delta(P.macro||0,macro,smooth);
 const g=P.gesture,hand=desired.gesture;
 if(hand){g.x=delta(g.x,hand.x,smooth);g.z=delta(g.z,hand.z,smooth)}
 g.a=delta(g.a,hand&&!drag&&!s.paused&&!s.reduce&&!s.panel?1:0,smooth*.93);
 greet(dt);
 const threads=hover>=0?$('#points')?.children[hover]?.querySelector('.threads'):null;
 const grip=threads&&!s.paused&&!s.reduce?soft(0,.48,+threads.dataset.phase):0;
 for(let i=0;i<5;i++)P.near[i]=delta(P.near[i],i===hover?grip:0,smooth);
 const preview=(s.space||pressedTry||trial>0)?1:0;trial=Math.max(0,trial-dt);
 root.classList.toggle('testing',!!preview&&!s.mic);
 if(!s.paused){
   const input=s.mic?mic.read(dt):null;
   P.history.tick(dt,input,preview);
   if(!s.reduce)P.t+=dt*(.64+P.history.level*.46)*(1-.23*P.focus);
   P.clock+=dt;
   if(input?.onset>.69&&P.clock-lastGlow>.375&&!s.reduce){lastGlow=P.clock;view.pulse({x:0,z:0},P.clock,.23*input.onset)}
 }
 const sleepHUD=ms-pointerTime>6800&&!s.panel&&hover<0&&!drag&&!s.paused&&!document.activeElement?.matches(':focus-visible')&&!preview;
 root.classList.toggle('zen',sleepHUD);
}
function animate(ms){
 frameId=requestAnimationFrame(animate);
 if(manual||record||document.hidden&&!lab&&ready)return;
 let dt=last?Math.max(0,(ms-last)*.001):.01667;
 if(s.mode==='edge'||(s.mode==='island'&&dt<.039))return;
 last=ms;
 if(s.mode==='work'){
  // Measure only in-view work. Opening, resizing and separate windows never
  // count against the interactive frame budget.
  framesSeen++;
  if(age>1.4&&dt<.25){
   frames++;waited+=dt;
   if(waited>=2.8){
     const rate=frames/waited;statsFPS=rate;
     if(!sampleSent){web?.sample?.({frames,seconds:+waited.toFixed(3),fps:+rate.toFixed(2)});sampleSent=true}
     frames=0;waited=0;
     if(!lab&&rate<44&&scale>.775){
      slowSamples++;if(slowSamples>=2){scale=Math.max(.77,scale*.88);sceneSize();slowSamples=0}
     }else slowSamples=0
   }
  }
  timeStep(Math.min(.068,dt),ms);if(s.mode!=='work')return;paint();
 }else if(s.mode==='island')pond(ms);
 if(mark?.canvas.isConnected&&ms-signAt>50&&!s.paused&&!s.reduce&&!root.classList.contains('zen')){
   mark.draw(1.892+ms*.00085,desired.x*.18,-desired.y*.22,P.history.level);signAt=ms
 }
}
function pond(ms){
 const el=$('#pool');if(!el)return;
 if(!profile){
  el.width=Math.max(2,el.clientWidth*2);el.height=Math.max(2,el.clientHeight*2);
  profile=el.getContext('2d')
 }
 miniature(el,profile,s.paused||s.reduce?1:ms*.001);brand(s.reduce?0:ms*.001,0,manual);
}
function beginTrial(){
 if(s.mic||s.mode!=='work'||s.panel)return;
 if(s.paused){s.paused=false;bar()}
 trial=.15;wake();impulse(sites[s.index][0],lastFrame?.spots[s.index].wy||0,.67)
}
function nudge(e){
 const {clientX:x,clientY:y}=e;
 const nx=x*2/innerWidth-1,ny=1-y*2/innerHeight;
 desired.x=nx;desired.y=ny;
 if(e.target===scene&&!s.panel&&!s.paused&&!drag&&hover<0){
  desired.gesture={x:nx,z:ny};
  if(!s.reduce&&lastHit){
   const dist=Math.hypot(x-lastHit.x,y-lastHit.y);
   if(dist>16&&P.clock-swirl>.147){
    const v=view.hit(x,y);view.pulse(v,P.clock,Math.min(.36,.07+dist*.00073));swirl=P.clock;lastHit=null
   }
  }
  if(!lastHit)lastHit={x,y}
 }else{desired.gesture=null;lastHit=null}
}
let rightBack=null,suppressRightUntil=0;
function isBlankRightTarget(target){
 if(!target?.closest)return false;
 if(target.closest('button,a,input,textarea,select,[contenteditable],#sheet,.top,.low,.end,.pages,.sub,.lx-modal-card,#toast'))return false;
 return s.mode==='work'||!!s.page;
}
function track(e){
 if(s.panel||s.mode!=='work'||e.target!==scene)return;
 if(e.button!==0)return;
 drag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false,sx:s.active?userTurn:desired.offsetX,sy:s.active?userLift:desired.offsetY,active:s.active,button:e.button};
 scene.setPointerCapture(e.pointerId);nudge(e)
}
function travel(e){
 witness(e);wake();if(s.mode!=='work')return;
 if(drag&&e.pointerId===drag.id&&!s.panel){
   let dx=e.clientX-drag.x,dy=e.clientY-drag.y;
   if(!drag.moved&&Math.hypot(dx,dy)>5)drag.moved=true;
   if(drag.moved){
    const turn=dx*2.54/innerWidth,pitch=dy*1.85/innerHeight;
    if(drag.active){
     userTurn=clamp(drag.sx-turn,-1.23,1.23);userLift=clamp(drag.sy+pitch,-.64,.57)
    }else{
     desired.offsetX=clamp(drag.sx-turn,-1.18,1.18);desired.offsetY=clamp(drag.sy+pitch,-.91,.91)
    }
   }
 }
 nudge(e)
}
function release(e){
 if(e.button===2){
  const start=rightBack;rightBack=null;
  if(start&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<6&&isBlankRightTarget(e.target)){
   suppressRightUntil=performance.now()+450;
   back();
  }
  return;
 }
 if(pressedTry){pressedTry=false;bodyClick=performance.now()}
 if(!drag||e.pointerId!==drag.id)return;
 const m=drag;drag=null;
 if(scene.hasPointerCapture(e.pointerId))scene.releasePointerCapture(e.pointerId);
 if(m.moved||e.type!=='pointerup'||m.button!==0||s.panel)return;
 const {clientX:x,clientY:y}=e;
 if(s.clean){s.clean=false;bar();return}
 const p=view.hit(x,y);
 // A click anywhere else disturbs only the grains. It never picks a nearby job.
 impulse(p.x,p.z,.69)
}
function handover(e){
 if(e.button===2){
  if(isBlankRightTarget(e.target)){
   rightBack={x:e.clientX,y:e.clientY};
   suppressRightUntil=performance.now()+450;
  }
  return;
 }
 const target=e.target.closest?.('[data-do]');
 if(target?.classList.contains('point')&&e.button===0)target.setPointerCapture(e.pointerId);
 if(target?.dataset.do==='try'&&e.button===0){
  pressedTry=true;beginTrial();bodyClick=performance.now();
  if(target.isConnected)target.setPointerCapture(e.pointerId);return
 }
 if(s.mode==='work'&&s.panel&&!e.target.closest('#sheet,.top,.low,.end,.pages,#toast')){
  // The up event must not hit the scene exposed by closing the inspector.
  dismiss();e.preventDefault();e.stopPropagation();return
 }
 if(s.mode==='island'&&s.page&&!e.target.closest('.sub')){s.page='';sub();return}
 track(e)
}
function aim(e){
 if(e.clientX!=null)witness(e);
 const point=e.target.closest?.('.launch');
 if(point&&pickable()){
  hover=+point.dataset.v;
 }else if(e.pointerType!=='touch')hover=-1
}
function glide(){
 clearTimer();
 if(s.mode==='edge'&&performance.now()-openTime>340)backId=setTimeout(()=>{if(s.mode==='edge')to('island')},135)
}
function leave(){
 clearTimer();hover=-1;desired.gesture=null;lastHit=null;
 if(s.mode==='island'&&!s.stay&&!s.page&&!$('#line')?.matches(':focus')&&!$('#line')?.value){
  offId=setTimeout(()=>{if(s.mode==='island'&&!s.stay&&!s.page&&!$('#line')?.matches(':focus')&&!$('#line')?.value){openTime=performance.now();to('edge')}},920)
 }
}
document.addEventListener('pointerdown',e=>{wake();handover(e)},true);
document.addEventListener('pointermove',travel);
document.addEventListener('pointerover',e=>{wake();aim(e)});
document.addEventListener('pointerout',e=>{if(e.target.closest?.('.launch')&&!e.relatedTarget?.closest?.('.launch'))hover=-1});
document.addEventListener('focusin',e=>{wake();if(e.target?.matches(':focus-visible'))aim(e)});
document.addEventListener('focusout',()=>{hover=-1});
document.addEventListener('pointerup',release);
document.addEventListener('pointercancel',e=>{rightBack=null;release(e)});
document.addEventListener('contextmenu',e=>{if(performance.now()<suppressRightUntil||isBlankRightTarget(e.target))e.preventDefault()});
scene.addEventListener('contextmenu',e=>e.preventDefault());
scene.addEventListener('wheel',e=>{
 if(s.mode!=='work'||s.panel||!e.deltaY)return;
 e.preventDefault();wake();
 const wheel=clamp(e.deltaY*(e.deltaMode===1?14:1),-170,170);
 if(s.active)macro=clamp(macro+wheel*.0049,-1.98,3.15);
 else desired.zoom=clamp(desired.zoom+wheel*.0096,-5.1,4.55)
},{passive:false});
root.addEventListener('click',e=>{
 const node=e.target.closest?.('[data-do]');
 if(!node)return;
 if(node.disabled||node.closest('[inert]'))return;
 let {do:op,v}=node.dataset;
 if(op==='fold')openTime=performance.now();
 wake();act(op,v)
});
root.addEventListener('submit',e=>{
 e.preventDefault();
 if(e.target.matches('.lx-orch-form')){
  const form=e.target;
  const titleEl=form.querySelector('[name="title"]');
  const title=String(titleEl?.value||'').trim();
  if(!title)return;
  const assignee=String(form.querySelector('[name="assignee"]')?.value||'lingxi');
  const projectId=String(form.querySelector('[name="projectId"]')?.value||'default');
  bridge.createOrchestratorTask({title,assignee,projectId}).then(res=>{
   if(res?.ok){if(titleEl)titleEl.value='';note('已新建编排任务')}
   else note(bridge.formatOrchestratorError(res));
  });
  return;
 }
 if(e.target.matches('.prompt,#entry'))commit(e.target.querySelector('input,textarea').value)
});
root.addEventListener('change',e=>{
 if(!e.target.matches?.('.lx-orch-status-select'))return;
 const id=e.target.dataset.taskId;
 const status=e.target.value;
 if(!id||!status)return;
 bridge.updateOrchestratorTask(id,{status}).then(res=>{
  if(!res?.ok){
   note(bridge.formatOrchestratorError(res));
   if(s.panel==='all')bridge.patchOrchestratorPanel($('#aside'),{projects:tasks,attr:'data-do'});
  }
 });
});
root.addEventListener('input',e=>{if(e.target.matches('#line')||e.target.matches('#notes')&&s.panel==='create')s.draft=e.target.value});
root.addEventListener('pointerenter',glide);
root.addEventListener('pointerleave',leave);
window.addEventListener('resize',()=>{profile=null;sceneSize()});
window.addEventListener('blur',()=>{clearHand();rightBack=null;P.lock=null});
window.addEventListener('keydown',e=>{
 if(e.isComposing)return;
 wake();
 if(e.key==='Escape'){
  e.preventDefault();
  if(e.repeat)return;
  if(bridge.isVoiceActive())bridge.interruptVoice('ui_escape');
  else if(bridge.isPromptActive())bridge.interrupt('ui_escape');
  openTime=performance.now();
  if(s.mode==='work'){to('island');return}
  if(s.page){s.page='';sub();return}
  if(s.mode==='edge'){to('island');return}
  return
 }
 if(e.target.closest?.('input,textarea,select,[contenteditable]')||e.ctrlKey||e.altKey||e.metaKey)return;
 if(s.mode!=='work'||s.panel)return;
 if(e.code==='Space'&&!e.target.matches('button:focus-visible')){
   e.preventDefault();if(!e.repeat&&!s.mic){s.space=true;beginTrial()}return
 }
 if(e.repeat)return;
 if(e.key==='ArrowRight'&&s.active)step(1);
 if(e.key==='ArrowLeft'&&s.active)step(-1);
 if(/^[0-4]$/.test(e.key)&&pickable())land(s.open?Number(e.key):0);
 if(e.code==='KeyH')act('clean');
 if(e.code==='KeyR')act('reset');
 if(e.code==='KeyP')act('freeze');
});
window.addEventListener('keyup',e=>{if(e.code==='Space')s.space=false});
document.addEventListener('visibilitychange',()=>{last=0;if(document.hidden){if(s.mic||mic.pending)stopSound();clearHand()}});
window.addEventListener('pagehide',stopSound);
web?.onRaise(()=>{if(!record)to('work')});
web?.onLog(data=>{if(record){logs.splice(0,logs.length,...data);recordList()}});
const qPlace=new URLSearchParams(location.search).get('place');
getPrefs();to(record?'records':(qPlace==='island'||qPlace==='edge'||qPlace==='work'?qPlace:'work'));
if(!record){if(!lab)frameId=requestAnimationFrame(animate);else manual=true}
if(lab&&!record){
 function at(k){
  manual=true;clearHand();wake();
  const mode=k.mode||'work';if(mode!==s.mode)to(mode);
  if(mode==='island'){s.page=k.page||'';sub();pond((k.t||1.7)*1000)}
  if(mode!=='work')return {mode};
  const f=k.focus??0,i=k.index??0,b=k.bloom??(f>0?1:0);queue=null;inspectOnArrival=false;
  if(s.panel)dismiss();
  Object.assign(s,{index:i,sub:i,open:b>0,active:f>=.01,paused:false,clean:!!k.clean,panel:'',mic:false,quiet:true,finish:k.finish||0});
  transfer=P.weights=null;P.flex=k.flex||[0,0,0,0,0];
  raw=f;P.history.reset();view.reset();hover=k.near?.findIndex(a=>a>.3)??-1;
  if(k.try)for(let n=0;n<k.try;n++)P.history.tick(1/60,null,n<(k.hold||17)?1:0);
  if(k.voices)for(const a of k.voices)P.history.tick(1/60,{...a,bands:new Float32Array(32).fill(a.band||0)});
  if(k.wave)view.pulse(k.wave,k.clock-k.wave.age,k.wave.strength);
  Object.assign(P,{t:k.t??24.69,clock:k.clock??1.5,focus:f,bloom:b,begin:k.begin??1,index:i,near:k.near||[0,0,0,0,0],lock:null,slide:0,level:1,volume:0,finish:0,orbitX:0,orbitY:0,macro:0,offsetX:0,offsetY:0,zoom:0,gesture:{x:0,z:0,a:0},...k});
  bar();if(k.panel){show(k.panel,k.sub??i);$('#sheet').classList.add('opened');P.slide=panelSlide()}
  if(k.zen)root.classList.add('zen');
  root.classList.toggle('pure',!!k.pure);
  const res=paint();return {dots:res.count,spots:res.spots,hdr:res.hdr,slide:P.slide}
 }
 const stats=()=>({mode:s.mode,panel:s.panel,sub:s.sub,mic:s.mic,wait:s.waiting,active:s.active,open:s.open,bloom:P.bloom,hover,group:s.group,index:s.index,raw,Pclock:P.clock,t:P.t,paused:s.paused,clean:s.clean,amp:P.history.level,try:s.space||pressedTry,rate:statsFPS,side:P.slide,tasks:tasks.length,turn:P.offsetX,macro:P.macro,weights:P.weights||[],flex:P.flex.slice(),inside:P.near.slice()});
 window.kinetic={at,stats,still:(...args)=>mark.still(...args),frame:k=>{at(k);return scene.toDataURL('image/jpeg',.95).split(',')[1]},run:()=>{manual=false;last=0;root.classList.remove('pure');if(!frameId)frameId=requestAnimationFrame(animate)}};
 at({})
}