// The signal inside the chamber is a polar 3D wave projected in perspective.
// Its phase follows the underwater scene; rings mark the selected one of the four orbs.
const {PI,cos,sin,abs,min}=Math,tau=PI*2;
const memory=new WeakMap();
const order=[4,0,1,2,3];
export function glass(k,q,content,detail,titles,ctx){
 const {esc,ico,btn}=ctx;
 const where=q.idle?'项目':q.belongs;
 const back=detail?'返回'+titles[k]:'回到'+where;
 const end=btn('returnNode',ico('x',18),'收回详情','sheetClose');
 const ret=btn(detail?'returnTrail':'returnNode',ico('arrow-left',15)+esc(back),back,'backpath');
 const item=q.idle?'':esc(q.name);
 const label=item?'<span class="traceMeta"><span>'+esc(q.belongs)+'</span><i></i><span>'+item+'</span></span>':'';
 const dial='<canvas class="tideScope" width="800" height="440" aria-hidden="true"></canvas>';
 const names=order.map((key,i)=>btn('branch','<i></i><span>'+titles[key]+'</span>',titles[key],'shelfKey key'+key,key,'aria-pressed="'+(key===k)+'"')).join('');
 const band='<div class="shelfKeys" role="group" aria-label="切换信号">'+names+'</div>';
 const layers='<div class="plane" aria-hidden="true"><i></i><i></i><i></i><i></i></div><i class="fineScale" aria-hidden="true"></i><i class="tideNotch" aria-hidden="true"></i>';
 let body=detail?detail.slice(detail.indexOf('<div class="momentDetail">')):'<div class="readBody"><h2>'+titles[k]+'</h2><div class="nodeText" tabindex="0" role="region" aria-label="'+titles[k]+'内容">'+content+'</div></div>';
 return '<section data-stop data-wave="'+k+'" data-reef="'+(q.reef??1)+'" aria-label="'+titles[k]+'" role="region" class="branchPanel right waterSheet'+(detail?' viewMoment':'')+'">'+layers+
     '<div class="shelfTop">'+ret+end+'</div>'+dial+label+body+band+'</section>'
}
function build(canvas){
 const g=canvas.getContext('2d');
 const s=canvas.closest('.waterSheet');
 const reef=+s.dataset.reef,k=+s.dataset.wave;
 const warm=k===1||k===3;
 let last=-9;
 const ink=reef===1?'#c7b7ff':reef===2?'#ffb3cd':'#81e1ff';
 const accent=warm?'#ffc296':'#7dfffa';
 const sea='#78dbea',white='#e5fffc';
 const line=(fn,color,a,n=90,w=.72,from=0,to=tau)=>{
   g.beginPath();g.globalAlpha=a;g.lineWidth=w;g.strokeStyle=color;
   for(let i=0;i<=n;i++){
    const [x,y]=fn(from+(to-from)*i/n);
    if(i===0)g.moveTo(x,y);else g.lineTo(x,y);
   }
   g.stroke()
 };
 const spot=(x,y,r,color,a=1)=>{
   g.globalAlpha=a;g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,tau);g.fill();
 };
 const line2=(x,y,u,v,c,a=.5,w=.8)=>{g.beginPath();g.moveTo(x,y);g.lineTo(u,v);g.lineWidth=w;g.strokeStyle=c;g.globalAlpha=a;g.stroke()};
 const glow=(x,y,r,col,alpha)=>{
   const grad=g.createRadialGradient(x,y,0,x,y,r);
   grad.addColorStop(0,col);grad.addColorStop(.32,col+'4f');grad.addColorStop(1,col+'00');
   g.fillStyle=grad;g.globalAlpha=alpha;g.fillRect(x-r,y-r,2*r,2*r)
 };
 function draw(t,forced){
   if(!forced&&t>=last&&t-last<.032)return;
   last=t;
   const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
   const ratio=1.8;
   const a=Math.round(w*ratio),b=Math.round(h*ratio);
   if(canvas.width!==a||canvas.height!==b){canvas.width=a;canvas.height=b}
   const scale=min(a/356,b/182);
   g.setTransform(scale,0,0,scale,a*.5,b*.5);
   g.clearRect(-a,-b,a*2,b*2);g.globalCompositeOperation='lighter';
   const tone=(1+sin(1.96*t+.13*k))*.5;
   const sn=sin(t*.34),cs=cos(t*.53);
   const cx=0,cy=3+.94*sn;
   g.translate(cx,cy);
   g.lineCap='round';
   // A translucent projected diffraction pattern, with calibrated partial orbital arcs.
   const rr=(radius,pos=0,d=.45)=>u=>[radius*cos(u),radius*sin(u)*d+pos];
   glow(0,-6,100,sea,.11);glow(0,-4,61,ink,.15);
   const phase=.46*t;
   for(let k=0;k<4;k++){
    const dir=k*PI*.5+.04;
    line(rr(137,1,.377),sea,.33,43,.68,dir,dir+1.48);
    line(rr(135,1,.377),sea,.15,43,.54,dir+.06,dir+.77)
   }
   line(rr(106,8,.418),sea,.27);
   line(rr(98,11,.422),sea,.18);
   for(let i=0;i<144;i++){
    const phi=i*tau/144;
    if(abs(sin(phi))<.11)continue;
    let r=i%12===0?9:i%3===0?4.3:2.2;
    const u=cos(phi),v=sin(phi)*.377,z=128;
    line2(z*u,z*v+1,(z+r)*u,(z+r)*v+1,sea,i%3===0?.4:.17,i%3===0?.84:.61)
   }
   for(let j=0;j<7;j++){
      const angle=phase*(j%2===0?1:-1)+j*1.8;
      const rad=112+4*(j%3),slope=.42+.042*sin(j);
      line(rr(rad,3,slope),j===3?accent:sea,j>2?.35:.74,27,j%3===0?1.26:.78,angle,angle+.16+j*.09);
      spot(rad*cos(angle),rad*sin(angle)*slope+3,j===3?1.82:1.08,j===3?accent:white,.61)
   }
   for(let j of [-1,1]){
     line2(j*103,0,j*155,0,sea,.43);
     line2(j*143,-3.8,j*143,3.8,sea,.4);
     for(let i=0;i<3;i++)spot(j*(161+4*i),0,1-.16*i,sea,.76-.16*i);
     line2(0,53*j,0,76*j,sea,.32);line2(-2.4,68*j,2.4,68*j,sea,.55)
   }
   const lift=.5+.095*sin(t*.47+k),theta=.16*t+.58*k;
   const project=(angle,a)=>{
     const q=angle+theta;
     const r=14+74*sin(a*PI*.59)*(1+.058*sin(q*5+2*t-a*4)+.081*cos(q*3-t));
     const z=sin(q)*r,xx=cos(q)*r;
     const stretch=1./(1.02+z*.0016);
     let yy=26-70*(1-a)**1.74+sin(q*4+a*1.83-t*1.3)*(.5+7*a)+3*cs-6*tone*(1-a);
     const X=xx*stretch+z*.066*sin(t*.47)+4*(1-a)*sn;
     const Y=yy*.975+z*lift*.84+xx*.122*cs;
     return [X,Y];
   };
   // Both longitudes and latitudes share one optical surface. The mesh is open at its underside.
   for(let i=0;i<32;i++){
    let v=i/31;
    line(x=>project(x,v),i%7===0?ink:sea,(i%7===0?.49:.155)+.067*v,97,i%7===0?1.01:.74);
   }
   for(let i=0;i<47;i++)line(v=>project(i/47*tau,v),i%4===2?ink:sea,i%4===2?.31:.146,30,i%4===2?.87:.62,0,1);
   for(let i=0;i<106;i++){
     let a=i*3.8112,v=((t*.125+.737*i)%1+1)%1;
     const [x,y]=project(a,v);let r=sin(v*PI);
     spot(x,y,(i%19?1.:1.6)*r,i%8?white:ink,.68*r);
     if(i%11===0)glow(x,y,6.9,ink,.5*r)
   }
   g.save();g.translate(0,-6+cs);g.rotate(phase*.27);
   for(let i=0;i<4;i++){
     const dir=PI*.5*i;
     line(a=>[(11+1.5*sn)*cos(a)**3,(11+1.5*sn)*sin(a)**3],accent,.72,22,.85,dir,dir+1.5);
   }
   g.restore();
   const rr0=8+tone*7;
   glow(0,-6+cs,rr0+16,ink,.23);glow(0,-6+cs,rr0,accent,.49);spot(0,-6+cs,1.74,white);
   const idx=Math.max(0,order.indexOf(k));
   const beacon=idx/(order.length-1)*1.86-.93;
   const tx=sin(beacon)*116,ty=-cos(beacon)*51;
   glow(tx,ty,14,accent,.59);spot(tx,ty,2.12,white);
   line(a=>[tx+(5+tone)*cos(a),ty+(5+tone)*sin(a)],accent,.78-.42*tone,24,.8);
   for(let i=0;i<3;i++){
    let ph=-1.2+.74*i+t*.114;
    line(rr(81,1,.975),sea,.23,18,.68,ph-PI*.5,ph-PI*.5+.26);
    line(rr(81,1,.975),sea,.165,18,.63,ph+PI*.5,ph+PI*.5+.26)
   }
   g.globalAlpha=1;g.globalCompositeOperation='source-over';
 }
 return draw;
}
export function animateGlass(parent,time,manual){
 const v=parent.querySelector('.tideScope');
 if(!v)return;
 let draw=memory.get(v);
 if(!draw){draw=build(v);memory.set(v,draw)}
 draw(time,manual)
}