// The text remains selectable by assistive technology. Visible strokes are sampled from
// local font contours and are made of individually addressed grains.
const cap=x=>Math.max(0,Math.min(x,1));
export const ease=(a,b,x)=>{const u=cap((x-a)/(b-a));return u*u*(3-2*u)};
export function seedOf(n){
 let v=n|0;
 return ()=>((v=Math.imul(v,1664525)+1013904223>>>0)/4294967296)
}
export const canvasOf=(w,h,d=2)=>{
 const c=document.createElement('canvas');c.width=Math.ceil(d*w);c.height=Math.ceil(d*h);
 const ctx=c.getContext('2d');ctx.setTransform(d,0,0,d,0,0);
 c.style.width=w+'px';c.style.height=h+'px';c.setAttribute('aria-hidden','true');return {c,ctx,w,h}
};
export const fonts='"DengXian","等线","Microsoft YaHei UI",sans-serif';
const palette=['#70f8ff','#5aefff','#83c9ff','#9e9aff','#ba95ff','#ed9dff','#ff8ae4','#ffd0ee'];
export function gradient(ctx,x,y,w,h,cols=palette){
 const g=ctx.createLinearGradient(x,y,x+w,y+h*.32);
 for(let i=0;i<cols.length;i++)g.addColorStop(i/(cols.length-1),cols[i]);return g
}
export function ink(ctx,source,size,weight,gap,x,y,align='left'){
 ctx.font=weight+' '+size+'px '+fonts;ctx.textBaseline='middle';ctx.textAlign=align;
 ctx.letterSpacing=gap+'px';ctx.fillText(source,x,y);
}
export function specimen(label,size,gap,weight='500',type=0,scale=2){
 const w=Math.ceil([...label].length*(size+gap)+12),h=Math.ceil(size*1.46+6);
 const {c,ctx}=canvasOf(w,h,scale);
 const rand=seedOf(84231+label.length*453+type);
 let cols=type===0?palette:type===1?['#70eeff','#8ed2ff','#c6b9ff','#fd9ce5']:type===3?['#ffa3ef','#fba1ec','#c2aaff','#8ce9ff']:['#7decff','#b1d6ff','#d7baff','#ffafe9'];
 ctx.fillStyle=gradient(ctx,3,0,w-6,h,cols);ink(ctx,label,size,weight,gap,w/2,h/2,'center');
 const m=ctx.getImageData(0,0,c.width,c.height),dots=[],strays=[];
 const pitch=1;
 for(let y=0;y<m.height;y+=pitch)for(let x=0;x<m.width;x+=pitch){
  const index=4*(x+m.width*y),a=m.data[index+3]/255;
  if(a<.05)continue;
  const edge=x>0&&x<m.width-1&&y>0&&y<m.height-1&&(m.data[index-1]<50||m.data[index+7]<50||m.data[index+3-4*m.width]<50||m.data[index+3+4*m.width]<50);
  const p={x:(x+.5)/scale,y:(y+.5)/scale,p:rand(),u:rand(),r:rand(),a,edge,tint:rand()<.13?'#f7ffff':cols[Math.min(cols.length-1,Math.floor(x*cols.length/m.width))]};
  if(edge&&rand()<.35)strays.push({...p,span:1.4+rand()**2*12.3,axis:rand()*6.2832});
  if(rand()<(edge?.61:.49))dots.push(p)
 }
 const base=canvasOf(w+26,h+24);
 base.ctx.globalAlpha=type===0?.71:type===1?.79:.84;
 base.ctx.drawImage(c,13,12,w,h);
 const sheets=Array.from({length:4},()=>canvasOf(w+26,h+24));
 for(const p of dots){
  const k=sheets[Math.floor(p.r*4)].ctx;
  const r=.36+.85*p.u;
  k.fillStyle=p.tint;k.globalAlpha=Math.min(1,p.a*(.72+.75*p.p));
  k.fillRect(13+p.x-r/2,12+p.y-r/2,r,r)
 }
 return {dots,strays,c,w,h,sheets,base,cols}
}
export function illuminate(ctx,stamp,x,y,t,power=0,strength=1,drift=1){
 if(strength<.001)return;
 ctx.save();ctx.translate(x,y);ctx.globalAlpha=strength;
 ctx.globalCompositeOperation='source-over';
 const b=stamp.base;ctx.drawImage(b.c,-13,-12,b.w,b.h);
 ctx.globalCompositeOperation='source-over';
 let i=0;
 for(const sheet of stamp.sheets){
  ctx.globalAlpha=strength*Math.min(1,.82+.132*Math.sin(t*2.1+1.7*i)+.23*power);
  ctx.drawImage(sheet.c,-13,-12,sheet.w,sheet.h);i++
 }
 ctx.globalCompositeOperation='lighter';
 for(let n=0;n<stamp.dots.length;n+=5){
    const p=stamp.dots[n],g=Math.pow(.5+.5*Math.cos(p.p*6.28+t*1.58+4.3*p.x/stamp.w),4);
    ctx.globalAlpha=strength*(.16+.82*g)*p.a;
    ctx.fillStyle=p.r<.5?p.tint:'#e4f2ff';
    ctx.fillRect(p.x-.44,p.y-.47,.6+.63*p.u,.67+.69*p.u)
 }
 for(const p of stamp.strays){
  const m=.5+.5*Math.sin(t*(1.4+p.r)+p.axis+3.2*p.x/stamp.w);
  const d=(1.-.42*power)*p.span*(.08+.98*m)*drift,dx=Math.cos(p.axis)*d;
  const r=.39+.72*p.p;
  ctx.globalAlpha=strength*cap((.27+.84*p.u)*(.52+.48*Math.sin(p.p*7.+t*2.6))*(1.-.34*m));
  ctx.fillStyle=p.tint;
  ctx.fillRect(p.x+dx-r/2,p.y+Math.sin(p.axis)*d-.14*d-r/2,r,r)
 }
 ctx.restore()
}
const records=new WeakMap();
function renderWord(el,t,power){
 if(!el.clientWidth||!el.clientHeight)return;
 let state=records.get(el);
 const label=el.textContent.trim();
 if(!label||label.length>18)return;
 if(!state||label!==state.label||state.tw!==el.clientWidth||state.th!==el.clientHeight){
   state?.c.remove();const st=getComputedStyle(el);
   const tw=el.clientWidth,th=el.clientHeight;
   const type=el.matches('.type b')?0:el.matches('h1')?1:el.matches('h2')?3:2;
   const size=parseFloat(st.fontSize),gap=parseFloat(st.letterSpacing)||.08*size;
   const f=specimen(label,size,gap,type===0?'700':type===1?'400':'500',type);
   const pic=canvasOf(tw+42,th+34);
   pic.c.className='livingLetters';el.classList.add('inked');el.appendChild(pic.c);
   state={tw,th,f,type,label,...pic};records.set(el,state);
 }
 const {tw,th,f,type,c,ctx,w,h}=state;
 ctx.clearRect(0,0,w,h);illuminate(ctx,f,(w-f.w)/2,(h-f.h)/2,t+type*.88,power,1,type===0?1.3:type===1?1:.66)
}
let lastUpdate=-1,previous;
export function brand(t,power,force){
 const token=document.querySelector('.type b');
 if(!force&&token===previous&&Math.abs(t-lastUpdate)<1/30)return;
 lastUpdate=t;previous=token;
 for(const el of document.querySelectorAll('.type b,.mark h1,#sheet .sheetHeading h2,.now b,.upper button span'))renderWord(el,t,power)
 for(const el of document.querySelectorAll('.upper,.low,.end,#sheet,#sheet .sectionNav'))ripple(el,t,power);
}

// Each menu has its own standing-wave crest. A nearby control raises a local antinode.
const rills=new WeakMap();
function ripple(node,t,power){
 const vertical=node.id==='sheet',strong=node.matches('.low,.sectionNav'),edge=node.matches('.upper');
 const length=vertical?node.clientHeight:node.clientWidth;
 if(length<6)return;
 let data=rills.get(node);
 if(!data||data.length!==length){
   data?.c.remove();
   const a=canvasOf(length+52,vertical?123:52,1.5);
   a.c.className=vertical?'swell bank':'swell';
   if(vertical){a.c.style.top='-26px';a.c.style.left='-49px';a.c.style.transform='rotate(90deg) translateY(-100%)';a.c.style.transformOrigin='0 0'}
   node.appendChild(a.c);
   const next=seedOf(65827+length);
   const n=Math.floor((vertical?2.40:strong?2.65:1.83)*length);
   const dots=Array.from({length:n},(_,i)=>({x:next(),a:next(),b:next(),q:next(),r:next(),s:next(),i}));
   data={...a,dots,length,energy:0,target:.5};rills.set(node,data);
 }
 const {ctx:c,w,h,dots}=data;
 const up=node.querySelector('button:is(:hover,:focus-visible),button.chosen');
 if(up&&!vertical){
    const b=up.getBoundingClientRect(),a=node.getBoundingClientRect();
    data.target=.76*data.target+.24*cap((b.left+b.width*.5-a.left)/length)
 }
 data.energy+=.17*((up?1:0)-data.energy);
 const amp=vertical?10.4:strong?3.6:2.7;
 const d=vertical?1:0;
 const baseline=vertical?63:24;
 const lambda=vertical?14.26:7.93;
 const energy=data.energy;
 c.clearRect(0,0,w,h);c.save();c.translate(26,baseline);
 const g=gradient(c,0,0,length,0,['#69deff0b','#63ecff','#90aaff','#deabff','#ffaae357','#ef96ff03']);
 const landscape=(x,alt)=>amp*(Math.sin(lambda*x+t*.76+alt*1.26+.68*Math.sin(x*7.2-t*.29))*.79+Math.cos(8.7*x-t*.7+alt*3.4)*.48+.26*Math.sin(x*23.6+t*1.41+alt));
 c.globalCompositeOperation='lighter';
 const lift=(x)=>Math.exp(-76*(x-data.target)**2);
 for(let i=0;i<5;i++){
   c.beginPath();c.strokeStyle=g;
   for(let n=0;n<=92;n++){
     const x=n/92;
     const y=landscape(x,i*.41)-2*energy*lift(x)+(i-2)*(.31+1.51*d);
     if(n)c.lineTo(length*x,y);else c.moveTo(0,y)
   }
   c.lineWidth=vertical?1.:.76;
   c.globalAlpha=(vertical?.224:strong?.174:.142)*(1+power*.31);c.stroke();
   c.lineWidth=vertical?6:3;c.globalAlpha=.037;c.stroke()
 }
 const colors=['#45daff','#86f5ff','#9ee6ff','#b79bff','#d2afff','#fbaff1','#f294ed'];
 for(const p of dots){
   const v=2*p.x-1,u=.5+.5*Math.sin(t*1.82+p.a*7.22);
   const gain=energy*lift(p.x);
   const m=1-Math.pow(Math.abs(v),2.8);
   const y=landscape(p.x,p.a*1.47)+(.5-p.s)*(3+(.71+gain*.44+power*.38)*p.r**3*(vertical?87:34))-(2.2+2.6*u)*gain;
   const x=length*p.x+Math.sin(t*1.08+6*p.b)*p.r*4.9;
   const r=.48+1.08*p.q*p.q+.43*gain;
   c.fillStyle=colors[Math.min(6,Math.max(0,Math.floor(p.x*6.2+2*p.a-1)))];
   c.globalAlpha=Math.min(.98,(.065+u*.72)*m*(vertical?.97:strong?.84:.71)*(.84+.63*gain+.36*power));
   c.fillRect(x,y,r,r)
 }
 c.restore()
}
