// One decision for the label, pointer activation and Escape.
// Keep the exit in the same place at every depth; never send an app-quit.
export const door='<svg aria-hidden="true" viewBox="0 0 28 26" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M11 6.2V3.5H24v19H11v-2.7" stroke-width="1.6" opacity=".78"/><path class="leaveMark" d="M17.8 13H2.9m5.9-5.7L2.8 13l6 5.7" stroke-width="2.1"/></svg>';
const destinations={
 trail:'回到记录列表',sheet:'收起信息栏，回到地标近景',
 tower:'回到浦江俯瞰',city:'回到助理',
 cruise:'结束巡航，回到俯瞰',view:'恢复指挥中心的标记',compose:'收起输入并保留草稿'
};
export function backStep(s){
 if(s.composing)return 'compose';
 if(s.life)return 'cruise';
 if(!s.scope)return 'view';
 if(s.selected&&s.branch>=0)return s.moment>=0?'trail':'sheet';
 return s.selected?'tower':'city'
}
export function exitControl(s,btn){
 const step=backStep(s);
 return btn('cityBack',door+'<span class="gateName">返回</span>','返回','riseBack boardReturn','',
  'data-step="'+step+'" aria-description="'+destinations[step]+'" aria-keyshortcuts="Escape"')
}
export function syncExit(s){
 const el=document.querySelector('.boardReturn');if(!el)return;
 const key=backStep(s);if(el.dataset.step===key)return;
 el.dataset.step=key;el.setAttribute('aria-description',destinations[key])
}
