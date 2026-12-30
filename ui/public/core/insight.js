// Read-only views of the user's own entries. There is no timer-based progress or sample workload.
import {exitControl,door} from './city-return.js';
const graph='<svg class="thread" width="48" height="28" viewBox="0 0 48 28" fill="none" aria-hidden="true"><path d="M1 21 C10 21 10 14 18 14 S28 19 34 12 Q39 6 47 6" stroke="currentColor" stroke-width="1.1"/><path d="M4 22 C12 21 17 19 21 13 S30 5 34 6 Q41 7 46 4" stroke="currentColor" stroke-opacity=".32" stroke-width=".8"/><g fill="currentColor"><circle cx="6" cy="20" r="1.85"/><circle cx="18" cy="14" r="2.1"/><circle cx="34" cy="12" r="2.1"/><circle cx="45" cy="6" r="1.7"/></g></svg>';
const contents=(q,n=0)=>q.events.slice(n).find(o=>o.title==='改口'||o.title==='记录原话')?.msg||q.original;
export function workNav({s,esc,btn,ico,stages}){
 const queue=s.queue, ongoing=queue.filter(p=>p.phase==='run').length;
 const item=queue.find(p=>p.id===s.selected);
 const hint=item?(item.phase==='run'?'预览中':stages[item.phase]):(ongoing?ongoing+' 项预览中':queue.length?queue.length+' 项':'');
 const caption=hint?'<em>'+esc(hint)+'</em>':'';
 const trend='<svg aria-hidden="true" viewBox="0 0 28 26" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3.5v19h22" stroke-width="1.6" opacity=".78"/><path class="progressMark" d="M7 16.3l5.5-6 4 3.1L24 5.5M18.4 5.5H24V11" stroke-width="2.1"/></svg>';
 const summary=btn('page',ico('panels-top-left',19)+'<span>工作进展</span>'+caption,'工作进展','signalAccess','progress','aria-haspopup="dialog"');
 const back=s.skin===2?exitControl(s,btn):btn('island',door+'<span class="gateName">返回</span>','返回','riseBack','','aria-keyshortcuts="Escape"');
 return '<nav class="workNav'+(s.skin===2?' commandKeys':'')+'" aria-label="工作概览">'+summary+'<i></i>'+back+'</nav>'
}
const ORCH_STATUS_LABEL={queued:'待办',running:'执行中',blocked:'阻塞',done:'已完成'};
const ORCH_NEXT_STATUS={queued:'running',running:'done',blocked:'running',done:'queued'};
function orchestratorPanel(bridge,esc){
 const st=bridge?.getOrchestratorState?.()||{tasks:[],counts:{queued:0,running:0,blocked:0,done:0},adapters:[]};
 const c=st.counts||{queued:0,running:0,blocked:0,done:0};
 const chips=(st.adapters||[]).map(a=>'<span class="lx-orch-chip" data-health="'+esc(a.health||'standby')+'" title="'+esc(a.detail||'')+'"><i class="lx-orch-dot" aria-hidden="true"></i><b>'+esc(a.name||a.id)+'</b><em>'+(a.readOnly?'只读':'')+'</em></span>').join('');
 const rows=(st.tasks||[]).slice(0,6).map(t=>{
  const next=ORCH_NEXT_STATUS[t.status]||'running';
  return '<div class="lx-orch-task"><span class="lx-orch-status" data-status="'+esc(t.status)+'">'+esc(ORCH_STATUS_LABEL[t.status]||t.status)+'</span><span class="lx-orch-task-copy"><b>'+esc(t.title)+'</b><small>'+esc(t.assignee||'unassigned')+(t.summary?' · '+esc(t.summary):'')+'</small></span><button type="button" class="lx-orch-step" data-a="orchAdvance" data-v="'+esc(t.id+'|'+next)+'">→ '+esc(ORCH_STATUS_LABEL[next])+'</button></div>';
 }).join('');
 return '<section class="lx-orch-panel" aria-label="多代理编排看板"><div class="lx-orch-head"><strong>多代理编排</strong><span>'+c.queued+' 待办 · '+c.running+' 运行 · '+c.done+' 完成</span><button type="button" class="lx-orch-probe" data-a="orchProbe">探测</button></div><div class="lx-orch-adapters">'+(chips||'<p class="lx-orch-empty">等待 adapter 探测…</p>')+'</div>'+(rows?'<div class="lx-orch-tasks">'+rows+'</div>':'<p class="lx-orch-empty">暂无编排卡片（Codex / Antigravity / DSH 默认只读探测）</p>')+'</section>';
}
export function progressView({s,esc,btn,ico,stages,bridge}){
 const list=s.queue;
 const rows=list.map((q,i)=>{
  const state=stages[q.phase],last=q.events[0],label=q.phase==='run'?'进行中 · 预览':state;
  const body='<i class="signalStar" aria-hidden="true"></i><span class="lineCopy">'+
   '<span class="indexPhase"><strong>'+esc(label)+'</strong><span>'+esc(q.belongs)+'</span><time>'+esc(last?.when||q.when)+'</time></span>'+
   '<b>'+esc(q.name)+'</b></span>'+ico('chevron-right',17);
  return btn('seeProgress',body,'查看进展 · '+q.name,'indexItem',q.id,'data-phase="'+esc(q.phase)+'"'+(q.id===s.selected?' aria-current="true"':''))
 }).join('');
 const empty='<div class="emptyLog"><p>还没有工作记录</p><span>添加一件事后，在这里看它的进展和每次变化。</span>'+
  btn('new',ico('plus',17)+'新任务','新任务','seedButton','make')+'</div>';
 return '<section class="flightLog" role="dialog" aria-modal="true" aria-label="工作进展">'+
  '<header><h1>工作进展</h1>'+btn('dismiss',ico('x',21),'关闭工作进展','iconbtn back')+'</header>'+
  (list.length?'<div class="indexNotes paneScroll" data-for="progress" data-part="">'+rows+'</div><p class="sampleCap">状态来自本次记录和手动预览</p>':empty)+orchestratorPanel(bridge,esc)+'</section>'
}
export function changeEntries(q,k,{btn,esc,ico}){
 const show=q.events.map((e,i)=>({e,i})).filter(({e})=>k===0||e.title==='改口'||e.title==='记录原话'||e.title==='标记完成');
 return '<div class="trail">'+show.map(({e,i})=>{
  const text=e.title==='记录原话'||e.title==='改口'?e.msg:contents(q,i);
  const title=e.title==='进行中'?'进行中 · 预览':e.title;
  return btn('moment','<i></i><span class="momentRow"><span class="momentTime">'+esc(e.when)+'<b>'+esc(title)+'</b></span><span class="description">'+esc(text)+'</span></span>'+ico('chevron-right',16),'查看这次变化 · '+e.title,'trace',i)
 }).join('')+'</div>'
}
export function momentView(q,i,branch,{esc,ico}){
 const entry=q.events[i];if(!entry)return '';
 const revision=entry.title==='改口',first=entry.title==='记录原话';
 const fmt=(l,x)=>'<div class="datum"><h4>'+esc(l)+'</h4><p>'+esc(x)+'</p></div>';
 let memo=revision?fmt('改口前',contents(q,i+1))+fmt('改口后',entry.msg):first?fmt('最初的要求',entry.msg):fmt('当时的要求',contents(q,i))+fmt('状态来源',entry.msg+'。没有触发实际操作。');
 return '<button class="backpath" data-a="returnTrail">'+ico('arrow-left',15)+'返回'+esc(branch)+'</button>'+
   '<div class="momentDetail"><div class="traceMeta"><span>'+esc(q.belongs)+'</span><i></i>'+esc(branch)+'<i></i><time>'+esc(entry.when)+'</time></div>'+
   '<h2>'+esc(revision?'这次改口':entry.title)+'</h2><div class="nodeText">'+memo+'</div></div>'
}
