// Bioluminescent labels. In the idle population no x/y coordinate comes from a glyph.
// A raster of each local name supplies only the destinations of the swimming cells.
import {rng} from './current.js';
const {sin,cos,min,max,floor,ceil,PI,pow,sqrt,abs}=Math,TAU=PI*2;
const memory=new WeakMap();
const clip=x=>min(1,max(0,x)),mix=(a,b,u)=>a+(b-a)*u;
const smooth=x=>{x=clip(x);return x*x*(3-2*x)};
const palettes=[
 ['#56c4e8','#8de5ef','#dcfffd','#8df7ec','#bcf0ff','#eefeff'],
 ['#859eed','#acb9ff','#d3f3fc','#c9b9ff','#f5dbff','#faf8ff'],
 ['#e289aa','#ffa6bd','#ffdcd5','#f3bce4','#ffe7cb','#fff6e9'],
 ['#eca983','#ffb491','#ffe1b6','#ffc7b8','#ffe1cb','#fff7ed']
];
const lettersOf=txt=>typeof Intl.Segmenter==='function'?[...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(txt)].map(x=>x.segment):Array.from(txt);
function inkFor(word,focus,isPoint,index,color){
 const overview=!focus&&!isPoint;
 const style=getComputedStyle(word),size=parseFloat(style.fontSize);
 const height=max(ceil(size*1.54),word.clientHeight),width=word.clientWidth;
 if(!width||!height||!word.textContent)return;
 const R=2,boxW=ceil(max(isPoint?60:137,width)+(isPoint?66:126)),boxH=ceil(height+(isPoint?54:116));
 const make=()=>{const c=document.createElement('canvas');c.width=boxW*R;c.height=boxH*R;return c};
 const mask=make(),ink=make();
 const mx=boxW*.5,my=boxH*.5;
 const off=mask.getContext('2d',{willReadFrequently:true});off.scale(R,R);
 const chars=lettersOf(word.textContent),limit=width+2;
 const light=size>=20&&!isPoint;
 off.font=(light?'300 ':'400 ')+size+'px "Microsoft YaHei UI","Microsoft YaHei","DengXian","PingFang SC",sans-serif';
 off.textAlign='center';off.textBaseline='middle';
 const step=min(size*.193,max(.95,parseFloat(style.letterSpacing)||1.6));
 const measure=ch=>off.measureText(ch).width;
 const span=a=>a.reduce((x,ch)=>x+measure(ch),0)+step*(a.length-1);
 if(span(chars)>limit+1){while(chars.length>1&&span(chars)+measure('…')+step>limit+1)chars.pop();chars.push('…')}
 const length=span(chars);
 const bend=isPoint?.72:min(size*.124,length*.014);
 let at=(boxW-length)/2;
 // Typeset on the crest of a small wave. The baseline moves with the organism.
 off.fillStyle='white';
 if(!overview)for(const ch of chars){
   const w=measure(ch),a=at+w/2,frac=(a-mx)/max(1,length*.5),dy=bend*(frac*frac-.385);
   off.save();off.translate(a,my+.15+dy);off.rotate(3.1*bend*frac/max(40,length));
   off.fillText(ch,0,0);
   off.restore();at+=w+step;
 }
 const pixels=overview?null:off.getImageData(0,0,mask.width,mask.height).data;
 const seed=25183+(index+2)*18761+color*953;
 const r=rng(seed),scatter=rng(seed+14391);
 const pools=[[],[],[],[]],pop=[];
 const pitch=isPoint?1.085:1.26+clip((size-16)/14)*.35;
 const range=max(isPoint?39:75,length*.486);
 const colorway=palettes[color]||palettes[0];
 // Endogenous motes have a separate, unstructured distribution. The same reef has
 // the same idle population even when the name or the number of characters changes.
 for(let i=0;i<(isPoint?10:focus?50:38);i++){
   const h=scatter(),phase=scatter()*TAU;
   const w=min(isPoint?53:focus?154:118,boxW*.5-23);
   pop.push({a:phase,b:scatter()*TAU,x:(scatter()-.5)*w*1.51,y:(scatter()-.5)*(isPoint?18:47),dx:5+scatter()*11,dy:4+scatter()*9,
    k:.48+.67*scatter(),sz:h<.71?.44+.57*scatter():h<.92?1.04+.41*scatter():1.42+.68*scatter(),h})
 }
 if(!overview)for(let j=0,y=my-height/2-4;y<my+height/2+5;y+=pitch*.9,j++){
  for(let x=mx-length/2-2+(j%2)*pitch*.54;x<mx+length/2+3;x+=pitch){
   const xx=x+(r()-.5)*pitch*.49,yy=y+(r()-.5)*pitch*.39;
   const alpha=pixels[4*(floor(yy*R)*mask.width+floor(xx*R))+3]/255;
   if(alpha<.105)continue;
   let hue=floor(r()*4);
   const a=r()*TAU,d=pow(r(),.568),b=r()*TAU;
   pools[hue].push({x:xx,y:yy,x0:mx+cos(a)*d*range*1.04,y0:my+sin(a)*d*(isPoint?24:47),
    s:r()*TAU,twist:9+13*r(),b,sz:(.32+r()*.46)*(.66+.39*alpha),lag:r()*.195+(xx-mx)/length*.09,f:1+r()*.85});
  }
 }
 ink.className='aureliaInk';ink.setAttribute('aria-hidden','true');
 ink.style.cssText='position:absolute;left:50%;top:50%;translate:-50% -50%;pointer-events:none;width:'+boxW+'px;height:'+boxH+'px';
 word.querySelector('canvas')?.remove();word.append(ink);word.classList.add('inkLive');
 const lit=make(),foil=lit.getContext('2d');foil.scale(R,R);
 const ctx=ink.getContext('2d',{alpha:true});ctx.scale(R,R);
 function pearl(i,j,k){
  const c=document.createElement('canvas');c.width=c.height=52;
  const b=c.getContext('2d');b.translate(26,26);const fill=b.createRadialGradient(0,0,0,0,0,26);
  for(const [x,c] of [[0,i],[.11,k+'ef'],[.17,j+'9a'],[.28,j+'3e'],[.53,j+'19'],[1,j+'00']])fill.addColorStop(x,c);
  b.fillStyle=fill;b.fillRect(-26,-26,52,52);
  return c;
 }
 const sprite=pearl(colorway[5],colorway[0],colorway[2]);
 const tint=foil.createLinearGradient(0,my-size*.65,0,my+size*.64);
 for(const [a,i] of [[0,1],[.24,2],[.41,5],[.66,4],[.91,3],[1,0]])tint.addColorStop(a,colorway[i]);
 const flare=foil.createLinearGradient(0,0,58,0);
 for(const [x,a] of [[0,0],[.36,.13],[.5,.31],[.55,.27],[1,0]])flare.addColorStop(x,'rgba(243,255,255,'+a+')');
 const stamp=(src,target,dy=0)=>target.drawImage(src,0,dy,boxW,boxH);
 const disc=(x,y,z)=>{ctx.moveTo(x+z,y);ctx.arc(x,y,z,0,TAU)};
 let value=clip(+(word.dataset.firstGather||0)),tick=-10;
 function draw(t,dt,target,still,preview){
   const old=value;
   if(preview||still)value=target;
   else value=target>old?min(target,old+dt/(overview?.285:isPoint?.295:.465)):max(target,old-dt/(overview?.206:isPoint?.42:.715));
   if(!preview&&old===value&&t>=tick&&t-tick<.032)return;
   tick=t;
   const clock=t*.975+index*.881;
   const gathered=still?value:smooth(value);
   const body=overview?0:smooth((value-.4)/.453);
   word.dataset.gather=String(value.toFixed(3));
   word.dataset.condensed=body>.995?'1':'0';
   word.dataset.glyph=String(body.toFixed(3));
   ctx.clearRect(0,0,boxW,boxH);
   if(isPoint&&value===0)return;
   if(body>0){
     // Colour changes within each stroke only. No rectangular or dark backing layer.
     foil.clearRect(0,0,boxW,boxH);
     foil.globalCompositeOperation='source-over';foil.fillStyle=tint;foil.fillRect(0,0,boxW,boxH);
     foil.save();
     foil.translate(-68+((clock*.198%1+1)%1)*(boxW+110),0);foil.transform(1,0,-.33,1,0,0);
     foil.fillStyle=flare;foil.fillRect(0,0,58,boxH);foil.restore();
     foil.globalCompositeOperation='destination-in';stamp(mask,foil);
     const high=(1.-body)*2.1+.53*sin(clock*.87);
     ctx.save();ctx.globalAlpha=.83*body;ctx.shadowBlur=(isPoint?7:10)*R;
     ctx.shadowColor=colorway[0];stamp(lit,ctx,high);ctx.shadowBlur=0;
     ctx.globalAlpha=body*.94;stamp(lit,ctx,high);
     ctx.restore()
   }
   if(!overview&&value>.001&&value<.999&&!still){
    const glow=sin(value*PI);
    for(let i=0;i<4;i++){
     const colors=[1,3,2,4];ctx.fillStyle=colorway[colors[i]];
     ctx.globalAlpha=(.053+.661*glow*glow)*smooth(value*4.22)*(1.-smooth((value-.68)*3.125));
     ctx.beginPath();
     for(const p of pools[i]){
       const a=smooth((value-p.lag)*1.317),lift=sin(a*PI);
       const h=clock*p.f+p.s,dis=1-a;
       const x=mix(p.x0,p.x,a)+dis*9*sin(h*.6)+.45*lift*p.twist*cos(p.b);
       const y=mix(p.y0,p.y,a)+dis*8*cos(h*.93)+.56*lift*p.twist*sin(p.b);
       disc(x,y,p.sz*(.91+.12*sin(h)));
     }
     ctx.fill();
    }
   }
   for(let i=0;i<pop.length;i++){
    const p=pop[i],t0=p.a+clock*p.k,b=p.b+clock*.52;
    const shine=(.5+.5*cos(p.b+t0*2.07))**2;
    const r=p.sz*(.8+.24*shine);
    const px=mx+p.x+sin(t0*.8)*p.dx+7*cos(b*.93);
    const py=my+p.y+cos(t0*.88)*p.dy+sin(b+px*.012)*7;
    const sign=p.x<0?-1:1;
    let k=gathered*1.27;
    const aimX=mx+(p.x/range)*length*.32+sign*min(22,length*.19)*sin(t0);
    const aimY=my+cos(t0+p.a)*size*.68;
    const x=mix(px,aimX,gathered)+sin(k*2.48)*sign*8;
    const y=mix(py,aimY,gathered)+cos(t0)*k;
    let alpha=(.28+.59*shine)*(p.h>.84?.92:.71)*(1-gathered*(overview?.69:.92));
    if(isPoint)alpha*=4*value*(1.-value);
    if(alpha<.036)continue;
    if(p.h>.66){
     const dx=cos(t0*.8)*p.dx*.8,dy=-sin(t0*.88)*p.dy*.88;
     ctx.save();ctx.translate(x,y);ctx.rotate(Math.atan2(dy,dx));ctx.globalAlpha=alpha*.48;ctx.lineWidth=.58;
     ctx.strokeStyle=colorway[1];ctx.beginPath();
     ctx.moveTo(-r*.85,0);ctx.quadraticCurveTo(-r*3,.57+r*sin(b*2),-r*5,r*cos(t0));ctx.stroke();
     ctx.globalAlpha=alpha*.57;ctx.beginPath();ctx.ellipse(.15,0,r*1.24,r*.78,.13,0,TAU);ctx.stroke();
     ctx.restore();
    }
    const scale=r*(p.h>.8?6.56:4.42);
    ctx.globalAlpha=alpha;ctx.drawImage(sprite,x-scale,y-scale,scale*2,scale*2);
    ctx.globalAlpha=min(1,.99*alpha);ctx.fillStyle=colorway[(i%2)?2:4];ctx.beginPath();disc(x,y,r*.72);ctx.fill()
   }
   if(body>.03){
    // Two little ellipses peel off on the swell. They are not a caption frame.
    for(let q of [-1,1]){
      let x=mx+(length*.5+(isPoint?5:10)+2.4*sin(clock+q))*q,y=my-.35+2.3*sin(clock*1.6+q);
      ctx.globalAlpha=body*(.42+.18*cos(clock*2-q));ctx.drawImage(sprite,x-7,y-7,14,14);
      if(!isPoint){ctx.globalAlpha=.52*body;ctx.fillStyle=colorway[1];ctx.beginPath();disc(x+q*4,y+2.1,.73);ctx.fill()}
    }
   }
   ctx.globalAlpha=1;
 }
 return {draw,full:word.textContent,width,color,size}
}
export function aliveType(container,t,dt,still,manual=false,hover=-2,alpha=0,signal=-1,signalGain=1,allowLock=true){
 const set=container.querySelectorAll('button.marker .starCopy b,.focusCap:not(.unassigned) h1,.routeNode.optic .nodeLabel');
 for(const word of set){
   const marker=word.closest('button.marker'),point=word.closest('button.optic'),focus=!marker&&!point,host=point||marker||word.parentNode;
   const index=marker?Number(marker.dataset.num):point?Number(point.dataset.v):-1;
   const color=point?(index%2?3:0):Number(host.dataset.reef||0);
   let q=memory.get(word);
   if(!q||!word.querySelector('canvas')||q.full!==word.textContent||q.width!==word.clientWidth||q.color!==color){
     q=inkFor(word,focus,!!point,index,color);
     if(!q)continue;
     memory.set(word,q);
   }
   const chosen=host.matches(':focus-visible,.indexHover,.dwelling')||container.classList.contains('aimReady')&&(host.matches(':hover')||focus&&host.parentNode.matches('.atBell'));
   const natural=(!marker||allowLock)&&chosen&&(!point||(!point.disabled&&host.parentNode.matches('.active')))?1:0;
   const value=manual?(point?signal===index?signalGain:0:index===hover?alpha:0):natural;
   q.draw(t,dt,clip(value),still,manual);
 }
}