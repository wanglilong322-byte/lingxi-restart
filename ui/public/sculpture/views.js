import {ico} from './icons.js';
export const html=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export const two=n=>String(n).padStart(2,'0');
export const stamp=()=>new Date().toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit'});
export const chapters=[{name:'项目 01',lead:'空闲 · 可新建项目',kind:'项目',idle:true}];
export const parts=[['项目总览','orbit'],['当前进展','activity'],['任务要求','file-text'],['修改记录','history'],['成果','folder-open']];
export function sections(q){
 const kind=q.idle?'交互样片':q.kind;
 const labels=q.idle?['听见花心的脉动','声场与镜头','花蕾的展开方式','本次设计变化','本地交互样片']:
   [q.name,states[q.phase],q.brief,q.events.length+' 条变化',q.result?'已记录成果':'尚未记录'];
 return parts.map(([name],i)=>({name,sub:labels[i],kind:i===0?kind:kind+'　'+two(i)}))
}
const label=(op,name)=>' data-do="'+op+'" aria-label="'+html(name)+'"';
export const button=(op,name,glyph='',cls='',value='',size=18)=>'<button type="button"'+label(op,name)+' class="'+cls+'" data-v="'+html(value)+'">'+(glyph?ico(glyph,size):'')+'<span>'+html(name)+'</span></button>';
export const tool=(op,name,glyph,cls='',val='',size=18)=>'<button type="button"'+label(op,name)+' data-hint="'+html(name)+'" class="solo '+cls+'" data-v="'+html(val)+'">'+ico(glyph,size)+'</button>';
export const states=['已记录','已暂停','已完成'];
export const title=q=>q?.idle?q.lead:states[q?.phase||0];
const hair='<i class="hair" aria-hidden="true"></i>';
const door='<svg aria-hidden="true" viewBox="0 0 28 26" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M11 6.2V3.5H24v19H11v-2.7" stroke-width="1.6" opacity=".78"/><path class="leaveMark" d="M17.8 13H2.9m5.9-5.7L2.8 13l6 5.7" stroke-width="2.1"/></svg>';
export const emblem='<button id="emblem" type="button" data-do="reset" data-hint="复位视角" aria-label="复位视角"><span class="signholder"></span></button>';
const homePoint=(q,k)=>'<button type="button" class="point launch" data-do="land" data-v="'+k+'" data-name="'+html(q.name)+'" data-sub="'+html(q.sub)+'" data-kind="'+html(q.kind)+'" aria-label="'+html(q.name)+'"></button>';
export function header(){
 return '<header class="top"><div class="mark">'+emblem+'<div class="type"><b>灵犀</b><small>Lingxdive</small></div><i></i><h1>指挥中心</h1></div><nav class="upper">'+button('work','工作进展','panels-top-left','',0,19)+hair+'<button type="button" data-do="back" aria-label="返回" aria-keyshortcuts="Escape" class="back" data-v="">'+door+'<span>返回</span></button></nav></header>';
}
export function mainView(items){
 return header()+'<div class="haze"></div><div id="points">'+items.map(homePoint).join('')+'</div><div id="halo" role="group" aria-label="核心内层">'+
 '<button type="button" class="point source" data-do="inspect" aria-label="重新打开信息"></button></div><div id="bar"></div><div id="aside"></div>'
}
export function foot(s,q,total){
 const {active,mic,paused,group,open}=s;
 const name=active?parts[s.index][0]:q.name;
 const detail=active?'轻点中心查看　·　拖动环绕':open?'花心看总览　·　四周看细节':'轻点花蕾展开　·　拖动环绕';
 const intro='<div class="now"><div><i></i><b>'+html(name)+'</b></div><small>'+detail+'</small></div>';
 const meters='<span class="meters" aria-hidden="true">'+Array.from({length:7},()=>'<i></i>').join('')+'</span>';
 const sound='<button type="button" data-do="mic" class="startMic '+(mic?'on':'')+'" aria-label="'+(mic?'停止拾音':s.waiting?'取消启用':'开启麦克风')+'">'+(mic?meters:ico('mic',18))+'<span>'+(mic?'停止拾音':s.waiting?'取消启用':'开启麦克风')+'</span></button>';
 if(s.clean)return (mic?'<nav class="low capsule startOnly">'+sound+'</nav>':'')+tool('clean','恢复界面','scan-line','restore');
 const pages=total>1&&!active?'<div class="pages capsule">'+tool('prev-set','上一项','chevron-left')+two(group+1)+' / '+two(total)+tool('next-set','下一项','chevron-right')+'</div>':'';
 const nav=active?tool('previous','上一处','chevron-left')+hair+tool('next','下一处','chevron-right'):tool('reset','恢复视角','focus');
 const demo='<button type="button" class="testSound" data-do="try" aria-label="按住模拟声波" data-hint="按住鼠标或空格，不会发声">'+ico('audio-lines',18)+'<span>按住体验</span><kbd>空格</kbd></button>';
 const options=nav+tool('freeze',paused?'恢复呼吸':'定格呼吸',paused?'play':'pause')+tool('clean','沉浸观赏','scan-line');
 return intro+pages+'<nav class="low capsule">'+sound+(mic?'':hair+demo)+'</nav><nav class="end capsule">'+options+hair+tool('add','新任务','plus','',0)+tool('add','新项目','folder-plus','',1)+'</nav>'
}
const row=(glyph,caption,value)=>'<div class="reading">'+ico(glyph,17)+'<div><small>'+html(caption)+'</small><p>'+html(value)+'</p></div></div>';
const cta=(op,n,g='',v='')=>button(op,n,g,'solid',v);
const text=(s,cls='')=>'<p class="bodyText '+cls+'">'+html(s)+'</p>';
export function showRows(logs,empty){
 return logs.length?'<ol class="changes">'+logs.map(e=>'<li><small>'+html(e.when)+'　'+html(e.role)+'</small>'+text(e.msg)+'</li>').join('')+'</ol>':text(empty,'dim')
}
const editForm=(s,q)=>{
 let make=s.panel==='create',out=s.panel==='finish',newKind=s.addKind===1?'项目':'任务',word=make?newKind:q.kind;
 return '<form id="entry"><label for="notes">'+(out?'完成了什么':word+'内容')+'</label><textarea id="notes" rows="6" maxlength="1200" aria-label="'+(out?'成果说明':'交代内容')+'" placeholder="'+(out?'留下成果说明，方便之后回看':'直接写下想做的事…')+'">'+html(make?s.draft:out?q.result||'':q.brief)+'</textarea>'+
 '<small class="helper">'+(out?'这会把本条标为本人确认完成。':'仅保留在本次样片窗口，可修改、暂停或标记完成。')+'</small><button type="submit" class="solid">'+(out?'确认完成':make?'放入声场':'保存修改')+ico('arrow-right',16)+'</button></form>'
};
const ORCH_STATUS_LABEL={queued:'待办',running:'执行中',blocked:'阻塞',done:'已完成'};
const ORCH_NEXT_STATUS={queued:'running',running:'done',blocked:'running',done:'queued'};
function orchestratorPanel(bridge){
 const st=bridge?.getOrchestratorState?.()||{tasks:[],counts:{queued:0,running:0,blocked:0,done:0},adapters:[]};
 const c=st.counts||{queued:0,running:0,blocked:0,done:0};
 const chips=(st.adapters||[]).map(a=>'<span class="lx-orch-chip" data-health="'+html(a.health||'standby')+'" title="'+html(a.detail||'')+'"><i class="lx-orch-dot" aria-hidden="true"></i><b>'+html(a.name||a.id)+'</b><em>'+(a.readOnly?'只读':'')+'</em></span>').join('');
 const rows=(st.tasks||[]).slice(0,6).map(t=>{
  const next=ORCH_NEXT_STATUS[t.status]||'running';
  return '<div class="lx-orch-task"><span class="lx-orch-status" data-status="'+html(t.status)+'">'+html(ORCH_STATUS_LABEL[t.status]||t.status)+'</span><span class="lx-orch-task-copy"><b>'+html(t.title)+'</b><small>'+html(t.assignee||'unassigned')+(t.summary?' · '+html(t.summary):'')+'</small></span><button type="button" class="lx-orch-step" data-do="orch-advance" data-v="'+html(t.id+'|'+next)+'">→ '+html(ORCH_STATUS_LABEL[next])+'</button></div>';
 }).join('');
 return '<section class="lx-orch-panel" aria-label="多代理编排看板"><div class="lx-orch-head"><strong>多代理编排</strong><span>'+c.queued+' 待办 · '+c.running+' 运行 · '+c.done+' 完成</span><button type="button" class="lx-orch-probe" data-do="orch-probe">探测</button></div><div class="lx-orch-adapters">'+(chips||'<p class="lx-orch-empty">等待 adapter 探测…</p>')+'</div>'+(rows?'<div class="lx-orch-tasks">'+rows+'</div>':'<p class="lx-orch-empty">暂无编排卡片（Codex / Antigravity / DSH 默认只读探测）</p>')+'</section>';
}
function body(s,q,items,bridge){
 if(['create','edit','finish'].includes(s.panel))return editForm(s,q);
 if(s.panel==='all'){
   const list=items.length?'<div class="queue">'+items.map((v,i)=>'<button data-do="jump" data-v="'+i+'"><small>'+html(v.kind)+' · '+states[v.phase]+'</small><b>'+html(v.name)+'</b>'+ico('arrow-up-right',18)+'</button>').join('')+'</div>':row('waves','当前声场','每朵花只呈现一个项目。轻点花蕾，花心查看总览，四周分别查看进展、要求、记录和成果。');
   return '<div class="pair">'+button('add','新任务','plus','simple','0')+button('add','新项目','folder-plus','simple','1')+'</div>'+list+orchestratorPanel(bridge)
 }
 if(s.panel==='sound')return row('audio-lines','声音互动','低音舒展轮廓，人声带出涟漪，高音扬起细小的光点。只在本机分析音量和频率，不保存或上传声音。')+
 row('keyboard','无声体验','也可以关上此栏，按住空格，松手后看余波散去。')+
 cta('mic',s.mic?'停止拾音':'启用本机麦克风',s.mic?'mic-off':'mic')+text('仅演示声音驱动的动效。样片不识别语音指令。','dim');
 const part=s.sub-1;
 let copy='';
 if(q.idle){
  if(part===-1)copy=row('orbit','交互样片','一朵花里，藏着一个项目。')+text('花心看全貌，周围的四颗小核分别通往进展、要求、记录和成果。')+cta('listen','声音互动','audio-lines');
  if(part===0)copy=row('activity','样片进展','花蕾展开、局部推进和逐层返回已接入。')+row('clock-3','等待体验','请试试四个入口的间距和推进的手感。');
  if(part===1)copy=row('file-text','这一版的要求','远看是一朵完整的花蕾，靠近后才能分辨花心和四颗小核。')+text('让信息彼此留出空间。再点一颗，只看它的微观世界。');
  if(part===2)copy=showRows([{when:'本版',role:'内容',msg:'花心汇总同一项目，进展、要求、记录和成果各有独立入口。'},{when:'本版',role:'镜头',msg:'先展开完整花蕾，再进入局部特写。'},{when:'前版',role:'反馈',msg:'分开的个体缺少整体感。'}],'');
  if(part===3)copy=row('folder-open','交互样片','声音雕塑 · 花蕾')+text('当前展示的是可操作的界面样片。按住空格可以无声体验粒子的起伏。')+cta('echo','感受余波','waves');
  return copy+'<div class="bottomNote">'+button('add','新建自己的项目','folder-plus','simple','1')+'</div>'
 }
 if(part===-1)copy=row('activity','当前进展',states[q.phase])+row('file-text','任务要求',q.brief)+row('history','修改记录',q.events.length+' 条，最近一次在 '+q.events[0].when)+row('folder-open','成果',q.result||'尚未记录');
 if(part===0)copy=row('activity',states[q.phase],q.events[0].msg)+row('clock-3','最近一次变更',q.events[0].when);
 if(part===1)copy=text(q.brief,'brief')+button('edit','修改要求','square-pen','simple');
 if(part===2)copy=showRows(q.events,'还没有修改记录。');
 if(part===3)copy=q.result?row('file-text','本人填写',q.result):text('还没有记录成果。');
 if(part===0||part===3)copy+='<div class="bottomNote">'+(q.phase===2?button('hold','重新打开','rotate-ccw','simple'):cta('finish','标记完成','check')+button('hold',q.phase?'继续':'暂停',q.phase?'play':'pause','simple'))+'</div>';
 return copy
}
export function sheet(s,q,items,bridge){
 const detail=s.panel==='detail';
 const name=detail?parts[s.sub][0]:({all:'工作进展',create:s.addKind?'新项目':'新任务',edit:'修改要求',finish:'记录成果',sound:'声音互动'})[s.panel];
 const subtitle=detail?html(q.name):'声音雕塑';
 const nav=detail?'<div class="sectionNav">'+parts.map(([n,ic],i)=>tool('detail',n,ic,i===s.sub?'chosen':'',i)).join('')+'</div>':'';
 return '<aside id="sheet" data-layer="'+html(s.panel)+'" aria-label="'+html(name)+'"><div class="cap"><small><i></i>'+subtitle+'</small>'+tool('undock','收起','x')+'</div>'+
 '<div class="sheetHeading"><h2>'+html(name)+'</h2>'+(detail?'<span>'+(s.sub?two(s.sub)+' / 04':'花心')+'</span>':'')+'</div><div class="hairline"></div>'+nav+
 '<div class="scroll">'+body(s,q,items,bridge)+'</div><div class="rail"></div></aside>'
}
const bars=()=>'<span class="eq" aria-hidden="true"></span>';
export function ribbon(){
 return '<button id="edge" data-do="pull" aria-label="展开灵犀">'+Array.from({length:31},(_,i)=>'<i style="--i:'+i+'"></i>').join('')+'</button>'
}
export function drawer(s,logs,desktop){
 const options=tool('enter','灵犀指挥中心','orbit','heroNav')+tool('page','聊天记录','history','','history')+tool('page','换肤','palette','','skins')+tool('page','设置','sliders-horizontal','','settings')+hair+tool('fold','收回边缘','chevrons-up')+(desktop?tool('quit','退出样片','x'):'');
 const recent=logs.slice(0,2).reverse();
 const chat=recent.length?'<div class="msg">'+recent.map(r=>'<p><time>'+html(r.when)+'</time>'+html(r.msg)+'</p>').join('')+'</div>':bars()+'<b>我在，随时可以交代。</b>';
 return '<section id="drawer"><div class="dhead"><div class="stamp"><button data-do="enter" aria-label="进入指挥中心" class="signholder"></button><small>v0.7.6</small></div><div class="type"><b>灵犀</b><small><i></i>'+ (s.mic?'声音互动':s.paused?'已定格':'待命中')+'</small></div><div class="opt">'+options+'</div></div>'+
 '<div class="sea"><canvas id="pool"></canvas><div>'+chat+'</div></div>'+
 '<form class="prompt"><button type="button" data-do="select-kind" aria-label="切换到'+(s.addKind?'任务':'项目')+'" data-hint="切换类型">'+ico(s.addKind?'folder-plus':'plus',19)+'<span>'+(s.addKind?'项目':'任务')+'</span></button><input id="line" autocomplete="off" maxlength="1200" aria-label="交代内容" placeholder="写下想交代的事…" value="'+html(s.draft)+'"><button type="submit" id="send" aria-label="提交">'+ico('arrow-up',21)+'</button></form>'+
 '<div class="dbase">'+button('mode',s.quiet?'静音执行':'陪聊模式',s.quiet?'volume-x':'messages-square','quietMode',0,17)+button('enter','灵犀指挥中心','arrow-up-right','centerLink','',16)+'</div></section>'
}
export function subPage(s,logs,desktop,extra={}){
 let {page:p}=s;
 const name={settings:'设置',history:'聊天记录',skins:'换肤'}[p];
 const mark=(key,n,selected)=>button('setting',n,selected?'circle-check':'circle',selected?'enabled':'',key);
 const thumbs=extra.thumbs||[];
 const cards=[
  {id:0,name:'深海回响',img:thumbs[0]||''},
  {id:1,name:'浮游之庭',img:thumbs[1]||''},
  {id:2,name:'城市脉络',img:thumbs[2]||''},
  {id:3,name:'声音雕塑',img:'/sculpture/thumb.jpg'},
 ];
 const status=extra.bridge?.getStatus?.();
 const liveInfo=status?'<small class="helper">Pi + '+(status.hands?.[0]?.handId||'agent-desktop')+' · 审计 '+String(status.recentAudit?.length??0)+' 条 · '+(status.llm?.configured?status.llm.model:'离线 Stub')+'</small>':'';
 const content=p==='history'?showRows(logs,'还没有交代内容。'):p==='skins'?'<small>切换灵犀数字生命外观</small><div class="lx-theme-grid">'+cards.map(c=>'<button type="button" class="lx-theme-card'+(c.id===3?' active':'')+'" data-do="switch-theme" data-v="'+c.id+'">'+(c.img?'<img src="'+c.img+'" alt="'+c.name+'">':'')+'<span>'+c.name+(c.id===3?' ✓':'')+'</span></button>').join('')+'</div><small>声音雕塑 · 局部光色</small><div class="samples">'+['流光','澄碧','琥珀'].map((n,i)=>'<button class="'+(s.finish===i?'picked':'')+'" data-do="coat" data-v="'+i+'"><span class="chip chip'+i+'"></span>'+n+'</button>').join('')+'</div>':mark('reduce','减少镜头运动',s.reduce)+mark('quiet','静音执行',s.quiet)+mark('stay','移开后保持抽屉',s.stay)+liveInfo;
 return '<section class="sub"><div class="cap"><h2>'+name+'</h2>'+((p==='history'&&desktop)?tool('separate','独立窗口','external-link'):'')+tool('close-page','关闭','x')+'</div><div class="scroll">'+content+'</div><small>灵犀就是 Pi · 四套外观已联通后端闸门</small></section>'
}