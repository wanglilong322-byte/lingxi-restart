const label={
 board:'灵犀指挥中心',detail:'这件事',settings:'设置',history:'聊天记录',skin:'换肤',setting:'偏好',proof:'交付与依据'
};
function panels(c){
 const {s,esc,ico,I,btn,skins,thumbs,heart,stages,task,short,detached,native}=c;
 const side=(key,ic,title,desc)=>btn('setting',ico(ic,20)+'<span class="label"><strong>'+title+'</strong>'+(desc?'<em>'+desc+'</em>':'')+'</span>'+ico('chevron-right',16),title,'row to',key);
 const sw=(key,title,desc='')=>btn('toggle','<span class="label"><strong>'+title+'</strong>'+(desc?'<em>'+desc+'</em>':'')+'</span><i class="toggle"><i></i></i>',title,'row sw',key,'role="switch" aria-checked="'+s[key]+'"');
 const info=(title,text)=>'<div class="row i"><span class="label"><strong>'+title+'</strong><em>'+text+'</em></span></div>';
 const cap=t=>'<h3>'+esc(t)+'</h3>';
 const foot=t=>'<p class="note">'+t+'</p>';
 const go=(page,ic,title,desc='')=>btn('page',ico(ic,20)+'<span class="label"><strong>'+title+'</strong>'+(desc?'<em>'+desc+'</em>':'')+'</span>'+ico('chevron-right',16),title,'row to',page);
 const pill=(what,val,ic,text,cls='soft')=>btn(what,(ic?ico(ic,16):'')+text,text,cls,val);
 const blank=(icon,t,m)=>'<div class="none">'+ico(icon,31)+'<h4>'+t+'</h4><p>'+m+'</p></div>';
 const aim=()=>s.skin?'':sw('hoverAim','停留后聚焦','停在项目或支路上片刻，镜头会靠近。也可以直接点击。')+(s.hoverAim?'<div class="tabs delay">'+[1000,2000,3000].map(t=>btn('delay',t/1000+' 秒',t/1000+' 秒','tab',t,'aria-pressed="'+(s.delay===t)+'"')).join('')+'</div>':'');
 const off=(heading,caption='未连接')=>'<div class="readPref"><span>'+esc(heading)+'</span><em>'+esc(caption)+'</em></div>';
 const locked=text=>'<p class="noAccount">'+ico('lock-keyhole',14)+'<span>'+esc(text)+'</span></p>';
 const recordList=()=>s.queue.length?'<div class="taskNames">'+s.queue.map(q=>btn('open',ico('folder',15)+'<span>'+esc(short(q.name,26))+'</span>'+ico('chevron-right',15),q.name,'recentItem',q.id)).join('')+'</div>':foot('新建的项目和任务会出现在这里。');
 const desktopGranted=Boolean(c.bridge?.getStatus()?.policy?.fullDesktopControl);
 const desktopToggle=()=>btn('bridgeDesktopControl','<span class="label"><strong>桌面总控制授权</strong><em>'+(desktopGranted?'已全开 · 任意窗口操控与关闭直接放行（仅拦密钥/删除）':'已关闭 · 仅限白名单窗口操控')+'</em></span><i class="toggle"><i></i></i>','桌面总控制授权','row sw','desktop-control','role="switch" aria-checked="'+desktopGranted+'"');
 const activeModel=c.bridge?.getStatus()?.llm?.model||'auto/deepseek-v4.1-flash';
 const modelRow=()=>btn('bridgeCycleModel','<span class="label"><strong>主力模型</strong><em>'+esc(activeModel)+(/deepseek-v4\.1-flash/i.test(activeModel)?' · 高速快脑':/hy4\.1-flash/i.test(activeModel)?' · 免费':'')+'（点击切换）</em></span>'+ico('chevron-right',16),'主力模型','row to','cycle-model');
 const prefs={
  auto:['自动行为',sw('hover','悬停展开抽屉','关闭后可以点按光带。')+sw('auto','按任务打开指挥中心','制作成果或立项时自动进入。')+sw('beacon','边缘流光')+aim()+
   cap('系统')+off('Windows 登录时启动','未启用')+locked('样片不会修改这台电脑的启动项。')],
  appearance:['外观与动作',go('skin','palette','换肤',skins[s.skin].name)+sw('follow','跟随系统明暗','浅色环境下增强文字和图标的对比度，保持当前皮肤。')+
    sw('still','减少动态效果','停止循环光效和游动，切换视角无需等待。')+sw('motion',s.skin===2?'抽屉光影跟随':'随指针轻轻转向',s.skin===2?'移动指针照亮沿江楼宇。全景中可按住鼠标拖动。':'移动鼠标时，视角会轻轻跟随。')],
  voice:['语音与回应',cap('如何回应你')+['mute','friend'].map((k,i)=>btn('mode','<span class="label"><strong>'+(i?'陪聊模式':'静音执行')+'</strong><em>'+(i?'预览朋友式的文字接话。':'保留原话，不逐句回复。')+'</em></span>'+(s.mute!==!!i?ico('check',18):''),i?'陪聊模式':'静音执行','row sw',k,'aria-pressed="'+(s.mute!==!!i)+'"')).join('')+
   cap('声音')+(s.skin===1?sw('bubbles','水滴提示音','靠近核心、点亮信号或展开详情时轻响。'):'')+off('本地离线语音',c.bridge?.getStatus()?.localAsr?.available?'SenseVoice-Small (int8) + Silero VAD':'未就绪')+off('默认音色','未连接')+off('任务完成时语音播报','关闭')+off('麦克风','点击顶部「语音」开启')],
  records:['记录与隐私',sw('remember','在本机记住内容','开启后保留这份样片里的任务和对话，关闭即清除存档。')+go('history','history','聊天记录')+off('共享画面','关闭')+locked('默认只在本次打开时保留内容，不读取桌面或旧记录。')],
  project:['项目与目录',go('board','orbit','灵犀指挥中心')+cap('本次项目与任务')+recordList()+cap('项目白名单')+off('当前目录','未连接')+off('添加目录、切换或移除','正式接入后可用')+locked('本次只调整显示，不访问真实项目。')],
  env:['环境体检',desktopToggle()+off('显示范围',String(innerWidth)+' × '+String(innerHeight))+off('界面',native?'独立桌面窗口':'灵犀 · 数字生命')+off('三维绘制',document.querySelector('#gl.unavailable')?'当前不可用':s.place==='work'?'已进入指挥中心':'进入指挥中心时检查')+off('主力右手',c.bridge?.getStatus()?.hands?.find(h=>h.role==='primary')?.handId||'agent-desktop')+off('闸门审计记录',String(c.bridge?.getStatus()?.recentAudit?.length??0)+' 条')+off('已挂载工具',(c.bridge?.getStatus()?.activeTools||[]).join(', ')||'desktop_observe, desktop_act')+'<div class="lx-action-row">'+btn('bridgeObserve','无害观察 Snapshot','无害观察 Snapshot','lx-btn')+'</div>'+
   cap('使用指引')+info('进入指挥中心',s.skin===2?'点击抽屉的第一枚图标。悬停光点看地标，点击后推进。拖动空白处转向，滚轮推近。右下可开始巡航。':s.skin?'点击抽屉的第一枚图标。拖动空白水域环顾，靠近核心识别，点击核心或小窗才会推进。':'点击抽屉的第一枚图标。悬停或点击项目进入近景，查看进展和依据。')+info('收回','按 Esc 逐步退回，或点击上沿的双箭头。')],
  engine:['模型与用量',cap('当前通道')+off('运行模式',c.bridge?.getStatus()?.llm?.configured?'真实模型 (.env.local)':'离线 Stub 回放')+off('模型名称',c.bridge?.getStatus()?.llm?.model||'lingxi-offline-stub')+off('提供方',c.bridge?.getStatus()?.llm?.provider||'openai-compatible')+locked('API Key 仅保存在本项目 .env.local，绝不发送到前端或写入日志。')],
  keys:['快捷键',off('全局唤醒热键','未注册')+cap('窗口内可用')+off('输入要求','/')+off('提交文字','Enter')+off('退回灵犀抽屉','Esc')+off(s.skin===2?'切换项目或快进快退':'切换项目或转动海豚','←   →')+off('切换操作焦点','Tab')+foot('中文输入法选词时不会提交。')],
  about:['关于灵犀',info('灵犀　Lingxdive',skins[s.skin].name+' · 0.6.5 桌面交互样片')+(s.skin===2?info('浦江巡航','悬停锁定，点击俯冲。点击左上角海豚开始巡航。进入地标后，点橙色核心看进展，点周围的小光点或时间查看详情。点窗外空白收起，左右键切换内容。未建立任务时，发光路线用于城市导览。')+info('地图数据','© OpenStreetMap contributors · ODbL 1.0 · openstreetmap.org/copyright。楼高、灯光与车流含艺术化估算。'):info('试试这些操作','点左上角的海豚，查看游动的身影。左右拖动可以换个方向看。'))+info('使用范围','这是离线交互样片。指令和状态仅用于界面预览，不收音、不录屏、不联网，不执行实际任务。')+(native?pill('quit','','power','关闭样片'):'')]
 };
 const settings=()=>'<div class="quickStyle">'+btn('page',ico('palette',19)+'<span>换肤</span><em>'+skins[s.skin].name+'</em>','换肤','quick','skin')+btn('setting',ico('audio-lines',19)+'<span>回应</span><em>'+(s.mute?'静音执行':'陪聊模式')+'</em>','语音与回应','quick','voice')+'</div>'+desktopToggle()+modelRow()+
   side('auto','sliders-horizontal','自动行为')+side('appearance','sun-moon','外观与动作')+side('records','history','记录与隐私')+
   side('project','folder','项目与目录')+side('engine','activity','模型与用量')+side('env','monitor','环境体检')+side('keys','keyboard','快捷键')+side('about','info','关于灵犀');
 const skin=()=>{
  const allSkins=[...skins.map((p,i)=>({i,name:p.name,detail:p.detail,img:thumbs[i]||''})),{i:3,name:'声音雕塑',detail:'声波与花蕾 · 0.7.6',img:'/sculpture/thumb.jpg'}];
  return '<div class="chooseSea" role="group" aria-label="切换皮肤">'+allSkins.map(p=>btn('skin',
   '<span class="skinLens">'+(p.img?'<img src="'+p.img+'" draggable="false" alt="">':'')+'</span><span class="themeLine"><b>'+p.name+'</b>'+(s.skin===p.i?ico('check',16):'')+'</span>',p.name,'seaChoice'+(s.skin===p.i?' activeSkin':''),p.i,'aria-pressed="'+(s.skin===p.i)+'"')).join('')+'</div><div class="seaNext"><span>'+esc(skins[s.skin]?.detail||'声波与花蕾')+'</span>'+btn('work','进入指挥中心 '+ico('arrow-up-right',14),'进入指挥中心','openSea')+'</div>';
 };
 const history=()=>{
  if(!s.log.length)return blank('messages-square','这里会留下你的话','输入后可以回来翻看。');
  return '<div class="journal">'+s.log.map((o,i)=>'<article><div class="meta">'+esc(o.role==='friend'?'灵犀':o.role==='change'?'你的改口':'你')+'<i>·</i>'+esc(o.when)+'</div><p>'+esc(o.msg)+'</p>'+(detached?'':(o.id&&s.queue.some(q=>q.id===o.id)?pill('open',o.id,'arrow-up-right','看任务','thin'):o.role==='friend'?'':pill('use',i,'corner-up-right','放回输入框','thin')))+'</article>').join('')+'</div>'+foot(s.remember?'仅在本机留存。':'默认仅在本次打开期间保留。');
 };
 return {settings,skin,history,setting:()=>prefs[s.section]?.[1]||'',title:prefs[s.section]?.[0]}
}
export function paneView(c){
 const {s,I,detached,native}=c,ps=panels(c);
 const title=s.page==='setting'?ps.title:label[s.page];
 const back=s.back.length>0?I('back','chevron-left','上一级','iconbtn back'):'';
 const actions=s.page==='history'&&native&&!detached?I('detach','external-link','分离聊天记录'):'';
 const x=I('dismiss','x',detached?'关闭记录':s.back.length?'关闭全部层级':'关闭','iconbtn'+(back?'':' back'));
 return '<section class="pane '+(s.back.length?'deep':'')+'" role="dialog" aria-modal="true" aria-label="'+title+'"><header>'+back+'<h1>'+title+'</h1>'+actions+x+'</header><div class="paneScroll" data-for="'+s.page+'" data-part="'+(s.section||'')+'">'+(ps[s.page]?.()||'')+'</div></section>'
}
export function menuView(c,name){
 const {s,btn,ico}=c;
 const option=(a,id,ic,title,subtitle,selected)=>btn(a,ico(ic,18)+'<span class="label"><strong>'+title+'</strong>'+(subtitle?'<em>'+subtitle+'</em>':'')+'</span>'+(selected?ico('check',16):''),title,'row select',id,'aria-pressed="'+selected+'"');
 const block=name==='mode'?option('mode','mute','volume-x','静音执行','不逐句回复',s.mute)+option('mode','friend','message-circle','陪聊模式','预览朋友式的文字接话',!s.mute):
 [['auto','sparkles','自动识别'],['brief','arrow-right','日常指令'],['make','list-checks','新建任务'],['new','folder-plus','新建项目']].map(([k,ic,t])=>option('intent',k,ic,t,'',s.intent===k)).join('');
 return '<div class="chooser '+name+'" role="group" aria-label="'+(name==='mode'?'回应方式':'指令类型')+'">'+block+'</div>'
}
