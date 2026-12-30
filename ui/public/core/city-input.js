// These gestures belong to the city scene alone. A click is a complete primary
// press + release on the same unoccupied layer, never just a pointer-down.
const hardware='button, a, input, select, textarea, [contenteditable=true], [role=button], [data-a], [data-stop], .cityPanel, #overlays, .uxTicket, nav, .commandWrap';
export function cityInput(s,close){
 let press=null,release=null;
 const reset=()=>{press=release=null};
 const layer=()=>s.skin===2&&s.place==='work'&&s.selected&&s.branch>=0&&!s.page&&!s.menu&&!s.composing&&!s.life
   ? document.querySelector('.cityField.inspecting > .cityPanel:not(.leaving)'):null;
 const blank=t=>!!t&&!t.closest(hardware);
 const exceeds=(e,p)=>Math.hypot(e.clientX-p.x,e.clientY-p.y)>p.limit;
 const mark=e=>{
  reset();
  if(e.isPrimary===false||e.button!==0||e.buttons!==1||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||!blank(e.target))return;
  const sheet=layer();
  if(sheet)press={sheet,key:e.pointerId,x:e.clientX,y:e.clientY,limit:e.pointerType==='touch'?11:6}
 };
 document.addEventListener('pointerdown',mark,true);
 document.addEventListener('pointermove',e=>{
  if(!press||press.key!==e.pointerId)return;
  // A fast excursion and return may arrive as one move whose last sample
  // is exactly at pointerdown. Look at the actual path, not just its end.
  if(exceeds(e,press)||e.getCoalescedEvents?.().some(sample=>exceeds(sample,press)))reset()
 },true);
 document.addEventListener('pointerup',e=>{
  const p=press;reset();
  if(!p||e.button!==0||p.key!==e.pointerId||exceeds(e,p)||p.sheet!==layer())return;
  if(!blank(e.target)||!blank(document.elementFromPoint(e.clientX,e.clientY)))return;
  release=p
 },true);
 document.addEventListener('click',e=>{
  const p=release;reset();
  if(!p||!e.detail||e.button!==0||e.defaultPrevented||!blank(e.target)||p.sheet!==layer()||exceeds(e,p))return;
  // Consume just this gesture, before a newly revealed button can receive it.
  e.preventDefault();e.stopPropagation();close()
 },true);
 for(const event of ['pointercancel','wheel','contextmenu','keydown','dragstart','visibilitychange'])document.addEventListener(event,reset,{capture:true,passive:true});
 window.addEventListener('blur',reset);
}
// Inert controls are restored only once they are visible again.
const backTo=new WeakMap();
export function deferReturn(host,source){
 if(source?.isConnected)backTo.set(host,source)
}
export function returnWhenReady(host,slide,live){
 const src=backTo.get(host);if(!src)return;
 if(!live||!src.isConnected||host.classList.contains('inspecting')){backTo.delete(host);return}
 if(slide>.06)return;
 backTo.delete(host);
 if(document.activeElement!==document.body&&document.activeElement!==src)return;
 if(!src.hidden&&!src.disabled&&src.getClientRects().length)src.focus({preventScroll:true})
}