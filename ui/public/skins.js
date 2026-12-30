// Extracted read-only from LX-B1 换肤.html (procedural 2D Canvas 9-skin engine, zero external deps).
'use strict';
// A small orthographic underwater scene. All coordinates are in logical drawer pixels.
// The camera follows the school, cancelling only its mean upwards drift.
(()=>{
  const TAU=2*Math.PI,{sin,cos,abs,pow}=Math;
  const shoal=[
    {x:326,y:154,r:10,angle:.19,tilt:.23,period:3.34,phase:.36,squeeze:.254,depth:.27,salt:53},
    {x:136,y:92,r:14,angle:-.41,tilt:.15,period:2.46,phase:.83,squeeze:.202,depth:.45,salt:19},
    {x:69,y:151,r:27,angle:-.36,tilt:.20,period:2.81,phase:.062,squeeze:.214,depth:.74,salt:22},
    {x:233,y:134,r:48,angle:.405,tilt:.245,period:3.76,phase:.56,squeeze:.227,depth:1,salt:7},
  ];
  function ease(x){return x*x*(3-2*x);}
  function stroke(j,t){
    const u=t-Math.floor(t);
    const pulse=u<=j.squeeze?ease(u/j.squeeze):1-ease((u-j.squeeze)/(1-j.squeeze));
    const jet=ease(Math.min(1,u/(j.squeeze+.19)))-u;
    return {pulse,jet,width:1-.252*pulse,height:.842+.244*pulse};
  }
  function pose(j,t){
    const phase=t/j.period+j.phase;
    const {width,height,pulse,jet}=stroke(j,phase);
    const a=j.angle+.089*sin(t*.654+j.salt)+.105*cos(.346*t-j.phase*4.2);
    const lift=jet*j.r*.56,r=j.r;
    const x=j.x+lift*sin(a)+r*(.21*sin(.41*t+j.salt)+.094*cos(t*.565+j.salt*.57));
    const y=j.y-lift*cos(a)+r*(.126*cos(.56*t+j.salt*.63)-.089*sin(.3*t));
    const tilt=j.tilt+.10*cos(t*.56+j.salt);
    return {x,y,r,phase,pulse,width,height,c:cos(a),s:sin(a),ct:cos(tilt),st:sin(tilt),t,salt:j.salt};
  }
  function world(p,x,y,z){
    const yr=y*p.ct+z*p.st;
    return [p.x+p.r*(x*p.c-yr*p.s),p.y+p.r*(x*p.s+yr*p.c),z*p.ct-y*p.st];
  }
  function bell(p,a,u){
    const k=u*1.616,scallop=.5-.5*cos(a*16);
    const cup=sin(k)*(1.02+.029*sin(2*a+.4*p.t)+.015*cos(9*a+1.2)-.042*scallop);
    const radius=cup*(p.width+.13*p.pulse*(1-u)-.177*p.pulse*pow(u,6));
    const frill=pow(u,6)*(.105*scallop-.052+.026*cos(3*a+p.t*.63)+.025*cos(8*a-p.t*1.5));
    const y=-p.height*cos(k)+frill+.027*sin(2*a+p.t)*u;
    return world(p,radius*cos(a),y,radius*sin(a));
  }
  function filament(j,t,a,v){
    const delay=(.83+.42*(.5+.5*cos(a*5)))*v;
    const p=pose(j,t-delay),root=bell(p,a,1),f=j.salt+3*a;
    if(!v)return [...root,0];
    const span=(1.83+.84*(.5+.5*cos(a*9))+.47*sin(3*a+.15))*v;
    const lag=t-delay;
    const sway=.076*sin(5.8*v+f-1.7*lag)+.053*cos(v*12-.97*lag+a)+.017*sin(v*20-t*1.03+f);
    const pull=.084*sin(2.26*lag+3.1*a)*v+.048*sin(7.1*v+1.43*lag);
    const dx=span*(-.63*p.s+.17*sin(.69*lag+j.phase*3)+sway)-.33*v*cos(a)+pull*v;
    return [root[0]+p.r*dx,root[1]+p.r*span*(.894+.052*sin(4.4*v+f+.98*lag)),
      root[2]*(1-.53*v)+.28*sin(v*6+f)*v,delay];
  }
  // Four oral arms fold into billowing translucent pleats below the bell.
  function arm(j,t,index,v){
    const a=index*1.571+.36,lag=t-v*(1.06+.18*sin(a)),p=pose(j,lag);
    const phase=lag*1.71+2.31*index;
    const sway=.21*sin(7*v-1.8*lag)+.092*sin(v*13.3+phase)+.038*sin(v*21.4-phase);
    const x=(.16+v*.072)*cos(a+v*2.6+.33*sin(phase))+(v*.85+.08)*sway+.08*v*sin(.54*lag+j.salt);
    const y=-.29+(1.87+.27*cos(index*.83)+.2*sin(index*3.2))*v;
    return world(p,x,y,.14*sin(a+v*3.8)+.17*sin(3.3*v+phase));
  }
  function colorStops(g,stops){
    for(const [u,c] of stops)g.addColorStop(u,c);
    return g;
  }
  function halo(c,x,y,r,color,strength){
    const g=colorStops(c.createRadialGradient(x,y,0,x,y,r),[[0,color],[.34,color+'68'],[1,color+'00']]);
    c.globalAlpha=strength;c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);
  }
  function path(points,closed=false){
    const o=new Path2D();
    for(let i=0;i<points.length;i++){
      const [x,y]=points[i];if(!i)o.moveTo(x,y);else o.lineTo(x,y);
    }
    if(closed)o.closePath();
    return o;
  }
  function ink(c,o,color,alpha,width){
    c.globalAlpha=Math.max(0,Math.min(1,alpha));c.strokeStyle=color;c.lineWidth=width;c.stroke(o);
  }
  function wash(c,o,color,alpha){
    c.globalAlpha=alpha;c.fillStyle=color;c.fill(o);
  }
  function mote(c,x,y,r,col,alpha){
    c.globalAlpha=alpha;c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,TAU);c.fill();
  }
  function samples(n,fun){return Array.from({length:n+1},(_,i)=>fun(i/n));}
  function curtains(c,j,p,d){
    const big=j.r>=23;
    for(let i=0;i<(big?4:2);i++){
      const a=i*1.571+.36,k=p.t*2.08+i*1.25;
      const N=big?39:19;
      const arms=samples(N,u=>arm(j,p.t,i,u));
      const glow=colorStops(c.createLinearGradient(p.x,p.y-j.r*.26,arms[N][0],arms[N][1]),[
        [0,'#ffb7a2'],[.19,'#ff7267'],[.50,'#ef8376ad'],[.8,'#f1a8956d'],[1,'#ffb7a200']]);
      const edge=colorStops(c.createLinearGradient(p.x,p.y,...arms[N].slice(0,2)),[
        [0,'#ffe4d7'],[.4,'#ff9086aa'],[.81,'#ffd8bb85'],[1,'#ffc09400']]);
      const strip=side=>samples(N,v=>{
        const q=arms[Math.round(N*v)];
        const w=j.r*(.088+.052*cos(v*10.6-a-k)+.022*cos(v*37+a))*side*(1-.61*v);
        const wave=j.r*(.021*sin(53*v+2*side-k)+.029*cos(22*v+a+k));
        return [q[0]+(w+wave)*p.c,q[1]+(w+wave)*p.s];
      });
      const left=strip(-1),right=strip(1);
      wash(c,path([...left,...right.slice().reverse()],true),glow,.66*d);
      ink(c,path(left),edge,.45*d,.38);ink(c,path(right),edge,.34*d,.46);
      ink(c,path(arms),glow,.18*d,big?1.38:.61);
      if(big){
        for(let n=0;n<N;n++){
          const u=n/N;
          const y=(left[n][1]+right[n][1])*.5;
          const curve=new Path2D();curve.moveTo(...left[n]);
          curve.quadraticCurveTo(arms[n][0],y+(1.2+1.15*sin(u*24+a+k))*(1.-u),...right[n]);
          ink(c,curve,edge,(.115+.073*cos(43*u+a+k))*d,.45);
        }
      }
    }
  }
  function ribbons(c,j,p,d){
    const heavy=j.r>=22,segments=heavy?27:15;
    const n=heavy?23:11;
    for(let i=0;i<n;i++){
      const a=i*TAU/n,q=sin(a);
      const dots=samples(segments,u=>filament(j,p.t,a,u));
      const start=dots[0],end=dots[segments];
      const line=colorStops(c.createLinearGradient(start[0],start[1],end[0],end[1]),
        [[0,'#b9ffff'],[.33,i%4===0?'#ffcfc6b8':'#68dfecbe'],[.86,'#b2fcff60'],[1,'#9bdced00']]);
      ink(c,path(dots),line,(.47+.15*q)*d,heavy?.44:.34);
      if(heavy)for(let n=1;n<segments;n+=2){
        const a=dots[n];
        mote(c,a[0],a[1],.4,'#bbf8ff',d*.57*(1-n/segments));
      }
    }
  }
  function medusa(c,j,t){
    const p=pose(j,t),r=j.r,high=r>20,d=j.depth;
    const crown=bell(p,0,0),inside=world(p,0,-.36,.12);
    const behind=samples(80,k=>bell(p,Math.PI*(1+k),1));
    const rim=samples(80,k=>bell(p,Math.PI*k,1));
    const silhouette=[...samples(28,k=>bell(p,Math.PI,1-k)),...samples(28,k=>bell(p,0,k)),...rim];
    const canopy=path(silhouette,true);
    c.save();c.lineCap='round';c.lineJoin='round';
    c.globalCompositeOperation='lighter';
    halo(c,inside[0],inside[1],1.81*r,'#0087ac',.195*d);
    halo(c,p.x,p.y,r*1.14,'#fc6759',.113*d);
    ink(c,path(behind),'#70ecf9',.39*d,.56);
    for(let i=0;i<11;i++)ink(c,path(samples(15,u=>bell(p,Math.PI*(1+i/10),u))),'#56cddd',.14*d,.5);
    ribbons(c,j,p,d);
    c.globalCompositeOperation='source-over';
    curtains(c,j,p,d);
    const flesh=world(p,0,-.238,.055);
    halo(c,flesh[0],flesh[1],r*.72,'#fe695d',.50*d);
    halo(c,flesh[0],flesh[1],r*.23,'#ffb2a0',.48*d);
    // Scattering under the near side: the coral core remains visible through it.
    const glaze=colorStops(c.createRadialGradient(inside[0],inside[1],0,inside[0],inside[1],r*.96),[
      [0,'#7ae5e921'],[.38,'#9eefef1c'],[.62,'#69bfc73e'],[.88,'#1fb5ca98'],[1,'#5cfdffbd']]);
    wash(c,canopy,glaze,.78*d);
    c.globalCompositeOperation='lighter';
    c.save();c.clip(canopy);
    const diffuse=colorStops(c.createLinearGradient(crown[0],crown[1],p.x,p.y+r*.15),[
      [0,'#a3ffff78'],[.21,'#27c9eb45'],[.54,'#39b7d119'],[.85,'#fa857e35'],[1,'#7bffff49']]);
    wash(c,canopy,diffuse,.63*d);
    const caustic=world(p,-.452,-.615,.2);
    halo(c,caustic[0],caustic[1],r*.54,'#5cedff',.31*d);
    for(let a=0;a<16;a++){
      const phi=Math.PI*(a+.5)/16;
      const u=.41+.09*sin(a*1.21+t*.6);
      const point=bell(p,phi,u);
      if(a%3===0)halo(c,point[0],point[1],.18*r,'#b7f7ff',.108*d);
    }
    c.restore();
    const ribCount=high?24:12;
    for(let a=0;a<=ribCount;a++){
      const phi=Math.PI*a/ribCount;
      const bend=.047*sin(phi*7+p.t*.53);
      const curve=samples(23,u=>bell(p,phi+bend*sin(u*Math.PI),u));
      const q=(cos(phi*3.1+p.t*.43)+1)/2;
      ink(c,path(curve),'#83f8ff',d*(.118+.16*q+(a%3?0:.135)),a%3?.43:.74);
      if(high)for(let i=1;i<curve.length;i+=2){
        const point=curve[i];
        const gleam=.54+.39*sin(13*i+a*3.53+t*1.24);
        mote(c,point[0],point[1],.34+.21*q,'#a7faff',gleam*d*(.22+i/36));
      }
    }
    const hi=path(silhouette.slice(0,58));
    ink(c,hi,'#4aecff',.12*d,high?3.9:1.3);
    ink(c,hi,'#adffff',.80*d,high?.88:.58);
    const second=path(samples(64,u=>bell(p,Math.PI*u,.953)));
    ink(c,second,'#61dffa',.4*d,.74);
    ink(c,path(rim),'#78eeff',.5*d,high?.73:.52);
    for(let i=0;i<rim.length;i+=5){
      const [x,y]=rim[i];mote(c,x,y,high?.84:.37,'#d4feff',.73*d);
      if(high&&i%10===0)halo(c,x,y,4.4,'#6ccdff',.21*d);
    }
    c.restore();
  }
  // Shafts of refracted light on a static depth gradient, computed once per size.
  function water(layer){
    const w=layer.width,h=layer.height,c=layer.getContext('2d');
    const bitmap=c.createImageData(w,h);
    for(let y=0,k=0;y<h;y++){
      const v=y/h;
      for(let x=0;x<w;x++){
        const u=x/w;
        const b=u+.408*v+.006*cos(22*v+u*8.2)+.002*sin(68*v-u*19);
        const rays=.46+.13*cos(b*29)+.09*cos(59*b)+.06*sin(b*101)+.05*sin(b*168)+.021*cos(b*535);
        const grain=1.36*sin(x*41.724+y*66.81+sin(x*1.6+y*2.4)*20.2);
        const drift=.42+.24*cos(u*5+1.75)+.35*sin(7*b-2.1)+.08*cos(14*u+v*10);
        const dye=(rays+.42*drift)*pow(1-v,.88);
        const deep=1-Math.min(.99,1.88*((u-.46)**2+.94*(v-.38)**2));
        bitmap.data[k++]=2.1+4.26*deep+8.4*dye+grain;
        bitmap.data[k++]=9+18*deep+65*dye+grain;
        bitmap.data[k++]=19+19.5*deep+63*dye+grain;
        bitmap.data[k++]=255;
      }
    }
    c.putImageData(bitmap,0,0);
  }
  function create(canvas){
    const c=canvas.getContext('2d',{alpha:false});
    const bg=document.createElement('canvas');
    let dx=0,dy=0,x=0,y=0,prev=-1,w=0,h=0;
    const island=document.getElementById('island')||canvas.parentElement||canvas;
    island.addEventListener('pointermove',e=>{
      if(!canvas.offsetWidth)return;
      const box=island.getBoundingClientRect();
      dx=(e.clientX-box.left)/box.width-.5;dy=(e.clientY-box.top)/box.height-.5;
    });
    island.addEventListener('pointerleave',()=>{dx=dy=0;});
    return (t,still,force=false)=>{
      const width=canvas.clientWidth,height=canvas.clientHeight;
      const dt=Math.max(.016,Math.min(.1,t-prev)),rebuild=force||w!==width||h!==height;
      if(!width||!height||!rebuild&&(still&&t===prev||!still&&t>prev&&t-prev<.031))return;
      if(rebuild){
        w=width;h=height;
        const ratio=w<=400?2:1.45;
        canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
        bg.width=w;bg.height=h;
        water(bg);
      }
      prev=t;
      const unit=w/356;
      x=still?0:x+(dx-x)*(1-Math.exp(-5.4*dt));
      y=still?0:y+(dy-y)*(1-Math.exp(-5.4*dt));
      c.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
      c.globalCompositeOperation='source-over';c.globalAlpha=1;c.drawImage(bg,0,0,w,h);
      c.globalCompositeOperation='lighter';
      for(let i=0;i<165;i++){
        const k=(i*.75482)%1;
        const rx=((i*213.42+t*(.5+.6*k)+6*sin(.193*t+36*i)+8)%w)-x*k*16;
        const ry=((i*337.276-t*(1.8+3.2*k))%h+h)%h-y*k*13;
        const f=.5+.49*sin(6*i+.9*t);
        if(i%29===0)halo(c,rx,ry,3.6,'#7ad5e4',f*.16);
        else mote(c,rx,ry,.26+.54*k,'#b4f7ff',.054+.41*f*k);
      }
      c.save();c.scale(unit,unit);
      for(const j of shoal){
        c.save();c.translate(-x*15*j.depth,-y*11*j.depth);
        medusa(c,j,t);
        c.restore();
      }
      c.restore();c.globalAlpha=1;c.globalCompositeOperation='source-over';
    };
  }
  function sample(canvas,t){
    water(canvas);
    const c=canvas.getContext('2d');
    c.save();c.scale(canvas.width/356,canvas.width/356);
    for(const j of shoal)medusa(c,j,t);
    c.restore();
  }
  const api=Object.freeze({shoal,stroke,pose,bell,filament,arm,create,sample});
  window.LingxiMedusae=api;
})();

'use strict';
// Each illustration is built locally. Static pigments are cached, animated elements
// use elapsed time rather than the number of frames generated by the machine.
(()=>{
  const {sin,cos,abs,PI,exp,sqrt,pow}=Math,T=2*PI,W=356,H=314;
  const mix=(a,b,t)=>a+(b-a)*t;
  function random(s){return ()=>((s=(Math.imul(s,1664525)+1013904223)>>>0)/4294967296);}
  function gradient(c,stops,x=0,y=0,a=0,b=H){
    const g=c.createLinearGradient(x,y,a,b);
    for(const [u,color]of stops)g.addColorStop(u,color);
    return g;
  }
  function polygon(c,points,color,alpha=1){
    c.beginPath();c.moveTo(...points[0]);
    for(let i=1;i<points.length;i++)c.lineTo(...points[i]);
    c.closePath();c.fillStyle=color;c.globalAlpha=alpha;c.fill();
  }
  function dot(c,x,y,r,col,alpha=1){
    c.beginPath();c.arc(x,y,r,0,T);c.fillStyle=col;c.globalAlpha=alpha;c.fill();
  }
  function haze(c,x,y,r,col,alpha=1,aspect=1){
    c.save();c.translate(x,y);c.scale(1,aspect);
    const g=c.createRadialGradient(0,0,0,0,0,r);
    g.addColorStop(0,col);g.addColorStop(.34,col+'6d');g.addColorStop(1,col+'00');
    c.fillStyle=g;c.globalAlpha=alpha;c.fillRect(-r,-r,r*2,r*2);c.restore();
  }
  function line(c,x,y,a,b,col,w,alpha=1){
    c.strokeStyle=col;c.lineWidth=w;c.globalAlpha=alpha;c.beginPath();c.moveTo(x,y);c.lineTo(a,b);c.stroke();
  }
  function sky(c,stops){c.fillStyle=gradient(c,stops);c.globalAlpha=1;c.fillRect(0,0,W,H+160);}
  function stars(c,r,total){
    for(let i=0;i<total;i++){
      const x=r()*W,y=r()*202,z=pow(r(),4);
      if(i%33===0)haze(c,x,y,5,'#81bfff',.31);
      dot(c,x,y,.13+.69*z,r()>.32?'#cde6ff':'#fff2ed',.28+.56*z);
    }
  }
  function profile(seed){
    const r=random(seed);
    const series=Array.from({length:512},()=>r());
    function slope(x){
      const a=Math.floor(x),k=x-a;
      return mix(series[a&511],series[(a+1)&511],k);
    }
    return x=>slope(x)*.45+slope(2.17*x)*.27+slope(4.31*x)*.143+
      slope(8.6*x)*.069+slope(17.53*x)*.04+slope(36.87*x)*.023+slope(76*x)*.005;
  }
  function mountains(c,seed,base,alt,color,diameter=67){
    const wave=profile(seed),points=[[-8,H+100]];
    for(let x=-8;x<W+8;x+=.75){
      const h=wave(x/diameter+30);
      points.push([x,base-alt*h]);
    }
    points.push([W+8,H+100]);polygon(c,points,color);
    return points.slice(1,-1);
  }
  function wood(c,x,y,size,col,alpha,r){
    line(c,x,y,x,y-size,col,.45+.02*size,alpha);
    for(let i=0;i<7;i++){
      const q=i/7,top=y-size*(1-q*.75);
      const half=size*(.052+.14*q);
      polygon(c,[[x,top-size*.12],[x-half*(.58+.54*r()),top+size*.24],[x,top+size*.2],
        [x+half*(.64+.6*r()),top+size*.25]],col,alpha);
    }
  }
  function polar(c,t){
    const r=random(120);
    c.save();c.globalCompositeOperation='lighter';
    haze(c,180,114,205,'#12dcaf',.17,.4);
    for(let n=0;n<3;n++){
      const p=t*(.345+n*.11)+n*2.8;
      for(let x=-4;x<361;x+=.94){
        const u=x/W;
        const sweep=sin(u*8.7+p)*.28+.75*cos(u*5.4-p*.37+n)+.11*cos(u*17+p);
        const root=94+n*13+24*sweep+9*sin(15*u+p*.66)+5*cos(21*u-p);
        const energy=.21+.58*(.5+.5*cos(13*u-p+n))**2;
        const grit=.66+.25*sin(u*111+.57*p+3.7*cos(17*u+p))+.16*sin(u*137+n+p);
        const channel=energy*grit;
        const h=49+38*channel+26*energy;
        const topX=x+(u-.55)*47+14*sin(u*7+p*.34);
        const col=gradient(c,[[0,'#e5a0ff00'],[.31,n===2?'#9982ff42':'#ca83f954'],
          [.64,'#45efa284'],[.89,'#24ffbc'],[.96,'#89ffe8'],[1,'#7affd300']],topX,root-h,x,root);
        line(c,topX,root-h,x,root,col,1.6,(n===2?.57:.48)*channel+.021*r());
      }
    }
    c.restore();
  }
  function ridge(c){
    const r=random(6);
    const snow=gradient(c,[[0,'#8fc4da'],[.42,'#668eaf'],[.57,'#273e69'],[.74,'#111f39']]);
    const pts=mountains(c,139,194,76,snow,46);
    for(const [x,y]of pts){
      if(r()>.43)continue;
      polygon(c,[[x,y+.25],[x-1-r()*2,y+3],[x-11*r(),y+8+r()*10]],'#b3d7eb',.14+r()*.66);
    }
    mountains(c,707,191,48,'#152e4e',68);
    const close=mountains(c,71,194,31,'#081a31',72);
    for(const [x,y]of close)if(r()<.24)wood(c,x,y,4+r()**3*13,'#061329',.95,r);
    const lake=gradient(c,[[0,'#387c87'],[.45,'#193d52'],[1,'#102034']],0,180,0,224);
    c.fillStyle=lake;c.globalAlpha=1;c.fillRect(0,185,W,142);
    for(let i=0;i<600;i++){
      const x=r()*W,y=185+r()**2*44;
      line(c,x,y,x+r()*11,y,'#60bcca',.42,.07+.17*r());
    }
  }
  function shan(c){
    const r=random(613);
    sky(c,[[0,'#d5d9d1'],[.41,'#f6eacf'],[.65,'#e4ddc8'],[1,'#c0cfbb']]);
    haze(c,233,103,103,'#ffd8a4',.53);
    dot(c,233,106,18,'#c85337',.86);
    for(let j=0;j<4;j++){
      const wave=profile(827+j*213),tint=['#7b8e88','#6c7d77','#48595b','#193b3d'][j];
      const g=gradient(c,[[0,tint],[.47,tint+'a6'],[1,'#f4eedb00']],0,87+j*23,0,164+j*11);
      let last=200;
      for(let x=0;x<W;x+=.45){
        const gain=1-.6*exp(-(((x-(205-j*17))/66)**2));
        const n=wave((x+68.5*j)/50+27.1);
        const y=149+j*17-(.27+.75*n)*gain*(112-8*j);
        line(c,x,y,x+.1,220,g,.74,.83);
        if(r()<.64){
          const z=r()**3;
          line(c,x,y+z*5,x+z*(11*r()-4),y+z*11+r()*23,tint,.34+r()*.65,r()*.21);
        }
        line(c,x-.46,last,x,y,tint,.36,.34+r()*.24);last=y;
        if(j>=2&&r()<.084)wood(c,x,y+2,2+r()**2*(j===3?14:6),tint,.64,r);
      }
      for(let k=0;k<14;k++)haze(c,r()*W,123+14*j+r()*21,40+r()*84,'#f8efda',.65,.08+r()*.09);
    }
    for(let i=0;i<430;i++){
      const x=r()*W,y=171+55*r();
      line(c,x,y,x+r()*16,y,'#456460',.55,r()*.19);
    }
    for(const sign of [1,-1]){
      const start=sign>0?0:W,L=sign===1?101:73;
      const points=[[start,262]];
      for(let x=0;x<L;x++){
        const top=202-(L-x)*(.29+.064*sin(x*.13)+.03*r())+56*(x/L)**6;
        points.push([start+sign*x,top]);
        if(r()<.44)wood(c,start+sign*x,top+2,3+26*r()**3*(1-x/L),'#213e3d',.88,r);
      }
      points.push([start+sign*L,257]);
      polygon(c,points,'#223d3c',.86);
    }
    for(let i=0;i<12230;i++){
      c.globalAlpha=r()*.11;c.fillStyle=i%3?'#2f423c':'#fffbea';c.fillRect(r()*W,r()*251,.68,.6);
    }
  }
  function cranes(c,t){
    for(let i=0;i<7;i++){
      const u=(i*11+104+t*5)%460-41,y=92+abs(i-3)*3.55+4*cos(t*.7+i);
      const z=i===3?1.26:.86;
      const a=2.35*sin(i*2.3+t*2.7)-1.3;
      c.strokeStyle='#384744';c.globalAlpha=.79;c.lineWidth=.93*z;
      c.beginPath();c.moveTo(u-z*4,y+a);c.quadraticCurveTo(u-2,y-2,u,y);
      c.quadraticCurveTo(u+1.4,y-2,u+4*z,y+a*.81);c.stroke();
    }
    const x=180+25*sin(t*.133),y=189+.7*sin(t);
    polygon(c,[[x-20,y-2],[x+18,y],[x+23,y-3],[x+17,y+2],[x-12,y+2]],'#384b40');
    line(c,x-4,y-1,x+1,y-11,'#3c4e42',1.8);
    dot(c,x+1,y-12,1.7,'#394539');
    polygon(c,[[x-3,y-11],[x+1,y-14],[x+5,y-11]],'#65402e');
    line(c,x-3,y-9,x+18+sin(t*.8)*5,y+6,'#4d5042',.72);
    for(let i=0;i<5;i++)line(c,x+sin(i*7+t)*7-10,y+4+i,x+12,y+4+i,'#3a594f',.48,.3-.05*i);
  }
  function sunset(c){
    const r=random(68);
    sky(c,[[0,'#3e335d'],[.31,'#e57778'],[.482,'#ffbb72'],[.515,'#fed58a'],[.65,'#a45976'],[1,'#252440']]);
    haze(c,230,130,139,'#ffb760',.94);
    haze(c,230,130,52,'#ffd884',.94);
    dot(c,230,132,25.5,'#fff8c8');
    for(let i=0;i<139;i++){
      const y=58+r()*79,x=(r()-.5)*442+188;
      const v=17+r()**2*68;
      const alpha=r()*.43;
      haze(c,x,y,v,i%3?'#ffca9c':'#9d527d',alpha,.022+.078*r());
    }
    const sea=gradient(c,[[0,'#f38575'],[.28,'#b95967'],[.73,'#58396b'],[1,'#2f2649']],0,157,0,239);
    c.globalAlpha=1;c.fillStyle=sea;c.fillRect(0,157,W,214);
    for(let dir of [1,-1]){
      const width=dir===1?129:73,wave=profile(713+dir);
      for(let x=0;x<=width;x++){
        const y=160-(1-x/width)*(.8+wave(x/20)*57);
        line(c,dir===1?x:W-x,y,dir===1?x:W-x,161,'#594269',1.8,.84);
      }
    }
  }
  function boat(c,t){
    const r=random(75);
    for(let j=0;j<930;j++){
      const v=r()**2,y=158+v*75,x=r()*W+6*sin(t*(.73+v*.63)+j*15);
      const g=exp(-(((x-230)/(8+24*v))**2));
      const flick=.52+.46*sin(x*.29+j+2*t);
      line(c,x,y,x+(1.3+v*4+r()*10),y+.32*v*sin(j+3*t),
        g>.21?'#fff0b1':j%3?'#ffb17e':'#56375c',.47+.55*v,
        g>.21?.34+.61*flick:.09+.48*flick);
    }
    const x=121+21*sin(.146*t),y=179+.9*cos(t*1.3);
    c.save();c.translate(x,y);c.rotate(.067*sin(t*1.31));
    line(c,0,0,0,-47,'#301e3b',1);
    polygon(c,[[-1,-44],[-6,-31],[-16,-15],[-21,-7],[-1,-5]],'#50324b');
    polygon(c,[[2,-38],[19,-5],[3,-6]],'#f7b899');
    polygon(c,[[-24,-4],[24,-3],[19,0],[-18,1]],'#311e39');c.restore();
    for(let j=0;j<28;j++){
      const x0=x+sin(t+j*11)*8+r()*7-3;
      line(c,x0-9,y+2+j*.77,x0+12-j*.24,y+2+j*.77,'#362342',1,.54*(1-j/30));
    }
  }
  function forest(c){
    const r=random(708);
    sky(c,[[0,'#05161c'],[.34,'#1b5756'],[.555,'#549c80'],[.84,'#071d23']]);
    haze(c,196,156,157,'#afefa9',.86,.78);
    for(let i=0;i<4;i++){
      const col=['#285750','#193f40','#0d3434','#062325'][i];
      for(let j=0;j<28-i*4;j++){
        const x=r()*412-20,horizontal=(r()-.5)*26;
        if(abs(x-196)<31+i*21)continue;
        const size=2+i*3+r()**2*(6+4*i);
        polygon(c,[[x-size,210],[x+horizontal,0],[x+size+horizontal,0],[x+size,210]],col,.27+i*.2);
        for(let k=0;k<3;k++){
          const y=50+82*r(),side=r()<.5?-1:1;
          line(c,x+horizontal*(1-y/210),y,x+side*(13+i*6),y-26,col,1.2+i,.46+i*.13);
        }
      }
      for(let n=0;n<620;n++){
        const x=r()*W,y=r()*(47+pow(abs(x-196)/180,2)*89+48*r());
        if(y>122&&abs(x-196)<121)continue;
        dot(c,x,y,1+r()**3*(5+i*1.5),col,.21+.42*r());
      }
      haze(c,196,178,160,'#569774',.49,.27);
    }
    for(let n=0;n<25;n++){
      const x=173+123*r();
      polygon(c,[[x,12],[x+2+5*r(),8],[x-70,207],[x-91-18*r(),207]],'#eaffbe',.024+.042*r());
    }
    for(let i=0;i<3;i++){
      const shade=['#1e5b49','#124135','#06251f'][i];
      for(let j=0;j<200;j++){
        const x=r()*W,y=189+i*14-(abs(x-194)/4)-19*r();
        if(x>129&&x<233)continue;
        dot(c,x,y,1+r()**2*(11+i*3),shade,.78);
      }
    }
    c.globalAlpha=1;c.fillStyle=gradient(c,[[0,'#37745f'],[.4,'#123c31'],[1,'#031819']],0,185,0,223);
    c.fillRect(0,184,W,H);
    for(let j=0;j<500;j++){
      const x=r()*W,y=184+49*r();
      line(c,x,y,x+1+9*r(),y,'#b1dd97',.6,.18*r());
    }
    for(let j=0;j<144;j++){
      const x=r()<.5?r()*143:252+r()*100,y=200+r()*30;
      const h=(.11+.91*r())*(31+52*Math.min(1,abs(x-198)/166));
      const dx=38*(r()-.5),col=j%4?'#062725':'#1a4a35';
      const count=13;
      for(let i=0;i<count;i++){
        const u=i/count,X=x+u*dx,Y=y-u*h,blade=h*.16*sin(PI*u);
        for(const d of [-1,1]){
          const v=X+d*blade;
          polygon(c,[[X,Y],[v,Y-blade*.93],[X+d*blade*.45,Y-blade*.18]],col,.9);
        }
      }
      line(c,x,y,x+dx,y-h,col,.8,.9);
    }
  }
  function flies(c,t){
    const r=random(63);
    c.save();c.globalCompositeOperation='lighter';
    for(let i=0;i<72;i++){
      const z=.17+.83*r(),f=r()*6.2;
      const x=9+340*r()+z*(18*cos(.71*t+f)+8*sin(t*.83+i)),y=85+110*r()+12*z*sin(.86*t+f);
      const glow=z*(.26+.72*(.5+.5*cos(f*6+t*(.96+.94*z)))**2);
      const hue=i%6===0?'#7effaa':'#ffe453';
      haloSpot(c,x,y,(5+z*11),hue,glow);
      dot(c,x,y,.41+z*.75,'#fff7a3',glow);
      if(i%4===0&&y>128)haze(c,x,187+7*z,6,hue,glow*.45,.17);
    }
    c.restore();
  }
  function haloSpot(c,x,y,r,color,gain){
    haze(c,x,y,r,color,.3*gain);haze(c,x,y,r*.35,color,.73*gain);
  }
  function spiral(c,t){
    c.save();c.globalCompositeOperation='lighter';
    c.translate(182,135);c.rotate(-.27+.047*sin(t*.27));
    const r=random(473);
    haze(c,0,0,203,'#653ffe',.54,.36);
    haze(c,0,0,102,'#8853e9',.42,.49);
    haze(c,0,0,66,'#f49368',.65,.43);
    for(let i=0;i<4960;i++){
      const radius=6+212*r()**.83,band=i%3;
      const phi=band*T/3-4.31*Math.log(.55+.015*radius)+t*(.04+2.6/(radius+22))+
        (r()+r()+r()-1.5)*.59;
      const x=radius*cos(phi),y=.33*radius*sin(phi)+(r()+r()+r()-1.5)*(10+radius*.049);
      const col=radius<38?'#ffd9b1':band===0?'#a075ed':i%3===1?'#789eff':'#f49ac9';
      const gain=(.13+.8*pow(r(),3.7))*(1-radius/261);
      c.globalAlpha=gain;c.fillStyle=col;
      const size=.42+1.11*r()**2;
      c.fillRect(x,y,size,size);
      if(i%32===0)haze(c,x,y,size*7,col,gain*.68);
    }
    haze(c,0,0,33,'#f7ad74',.64,.61);
    haze(c,0,0,15,'#fff7d9',.84,.53);
    c.restore();
  }
  // Branches grow around the opening rather than enclosing the dolphin badge.
  function bloom(c){
    const r=random(3457);
    sky(c,[[0,'#9bafd9'],[.29,'#adcaec'],[.48,'#ffdad2'],[.6,'#f5c0ce'],[1,'#969ec3']]);
    haze(c,200,152,123,'#fff4d0',.76);
    for(let k=0;k<53;k++)
      haze(c,r()*W,54+r()*96,12+r()*68,'#fffdf8',.27+r()*.52,.014+r()*.085);
    const rock=gradient(c,[[0,'#8591bf'],[.53,'#ccc2db'],[1,'#f6d5d9']],0,92,0,170);
    const noise=profile(90);
    for(let u=-1;u<1;u+=.004){
      const x=215+150*u,off=noise(8*u+14);
      const y=101+75*(1-exp(-1.94*Math.max(0,abs(u)-.058)))+off*6;
      const snow=abs(u)<.35;
      line(c,x,y,x,173,rock,1.55);
      if(snow)line(c,x,y,x+u*34,y+(1-abs(u)/.35)*(1+16*r()+off*11),'#fff7f5',1.13,.85);
      if(u<0)line(c,x,y,x,174,'#fff3e6',.86,.34);
    }
    haze(c,209,151,165,'#ffede5',.86,.1);
    mountains(c,22,175,22,'#9b96ba',48);
    mountains(c,31,179,19,'#6e6e98',30);
    c.globalAlpha=1;c.fillStyle=gradient(c,[[0,'#e6b2c9'],[.07,'#f6cfcc'],[.48,'#9badd5'],[1,'#767eb1']],0,171,0,231);
    c.fillRect(0,171,W,150);
    for(let i=0;i<760;i++){
      const x=r()*W,y=171+r()**1.7*50;
      line(c,x,y,x+r()*18,y,r()>.45?'#fff7ef':'#768bbc',.5,r()*.62);
    }
    const twig=(x,y,len,angle,width,depth)=>{
      const a=x+len*cos(angle),b=y+len*sin(angle),step=r()-.5;
      c.beginPath();c.moveTo(x,y);
      c.quadraticCurveTo(x+(a-x)*.33+step*len*.38,y+(b-y)*.42,a,b);
      c.globalAlpha=.97;c.strokeStyle=depth>2?'#533247':'#814557';c.lineWidth=width;c.stroke();
      if(depth){
        for(const dir of [-1,1]){
          const branch=angle+dir*(.18+r()*.48)+.035*step;
          twig(a,b,len*(.56+r()*.31),branch,width*.656,depth-1);
        }
      }
      if(depth<=2)for(let j=0;j<27;j++){
        const dx=(r()+r()+r()-1.5)*13,dy=(r()+r()-1)*11;
        const col=['#ca537b','#ee80a1','#f8a9c0','#ffccda','#ffdde4','#ffeff0'][Math.min(5,Math.max(0,Math.floor(3.1-dy*.29+3.7*(r()-.5))))];
        dot(c,a+dx,b+dy,.57+r()**2*2.38,col,.68+.32*r());
      }
    };
    twig(-15,190,50,-1.15,11,5);
    twig(367,27,50,2.08,6.2,4);
    twig(0,24,60,.38,9,5);
    for(let k=0;k<68;k++){
      const x=r()*W,y=71+r()*134;
      dot(c,x,y,.2+r()*.98,'#fffdea',.46);
    }
  }
  function petals(c,t){
    const r=random(375);
    for(let i=0;i<73;i++){
      const scale=.28+r()*.98,phase=6.2*r(),age=t*(.6+scale*.48);
      const u=((r()*423+age*12+16*cos(age*.69+phase))%423)-27;
      const v=(r()*243+age*14+4*sin(age+phase))%243;
      c.save();c.translate(u,v);c.rotate(sin(phase+age*1.1)*1.54+phase);
      c.scale(scale,scale*(.13+.87*abs(sin(age*1.75+phase))));
      c.globalAlpha=.88;c.fillStyle=i%4===0?'#ffeff6':i%3?'#ffb2ce':'#e97397';
      c.beginPath();c.moveTo(-3,0);c.bezierCurveTo(-1,-1.7,1,-2.4,3,-.6);
      c.lineTo(1.9,0);c.lineTo(3,.67);c.bezierCurveTo(1,2.2,-2,1.37,-3,0);c.fill();c.restore();
    }
  }
  // A stylised accretion disc. Back, shadow and foreground have separate depth.
  function gravity(c,t){
    const r=random(5823);
    c.save();c.translate(182,136);c.rotate(-.18+.045*sin(t*.32));
    const inclination=.125+.027*sin(.39*t);
    haze(c,0,0,164,'#f98425',.48,.47);
    haze(c,0,0,92,'#f98425',.58,.93);
    c.globalCompositeOperation='lighter';
    function arc(rx,ry,angle,start,end,tint,weight,alpha){
      c.globalAlpha=alpha;c.strokeStyle=tint;c.lineWidth=weight;
      c.beginPath();c.ellipse(0,0,rx,ry,angle,start,end);c.stroke();
    }
    // Far-side light bends over the upper limb and under the lower one.
    for(const sign of [-1,1]){
      for(let n=0;n<157;n++){
        const q=r()**1.8,base=36+q*21;
        const rr=47+q*(sign>0?4:16);
        const b=38+(sign===-1?1:.35)*q*23;
        const start=PI*(sign>0?0:1)+r()*.41,energy=.4+.6*(.5+.5*sin(13*q-.71*t));
        arc(rr,b,.007*sin(t+n),start,start+PI-.62,n%5?'#e69244':'#ffeebe',
          .33+r()*.8,(1-q)**1.85*energy*(sign===-1?.315:.12));
        if(n%9===1){
          const head=t*(.31+.28*energy)+n;
          arc(base+5,b,.014*cos(n),head,head+.18+r(), '#ffc071',.74,.29);
        }
      }
    }
    c.globalCompositeOperation='source-over';dot(c,0,0,37.3,'#080708');
    c.globalCompositeOperation='lighter';
    for(let n=0;n<5;n++)arc(37.9,37.9,0,0,T,'#ffb555',.65+1.47*n,.78/(1+n*n));
    haze(c,-27,-29,33,'#ff781c',.41);
    haze(c,0,2,195,'#c65f19',.63,.105);
    for(let n=0;n<248;n++){
      const q=r(),near=q*q,spread=9+near*144,z=spread*inclination;
      const h=3+q*q*19;
      const glow=exp(-q*1.51)*(.24+.72*r());
      const y=3+near*h*.79+2.9*(r()-.5);
      const center=1.45*sin(2.4*t+11*q);
      c.beginPath();c.moveTo(-209,-z*.47);
      c.bezierCurveTo(-61-spread,-2+y*.46,-47,y,center,y+.5);
      c.bezierCurveTo(47,y,71+spread,-3+y*.35,209,-z*.4);
      c.globalAlpha=.061*glow;c.lineWidth=.4+r()*1.15;c.strokeStyle=n%7?'#ff8938':'#ffe8ad';c.stroke();
    }
    for(let n=0;n<2030;n++){
      const q=r(),radius=44+177*q,theta=t*(.09+.76*(1-q)**3)+T*r();
      const x=radius*cos(theta),y=inclination*(radius-29)*sin(theta)+(r()+r()-1)*5;
      if(y<0&&abs(x)<42)continue;
      const lf=(1-.88*q)*r()*.87;
      dot(c,x,y,.16+.56*r(),n%4?'#ff943c':'#fff2ab',lf);
    }
    haze(c,-51,0,26,'#ffd67a',.77,.34);haze(c,41,0,24,'#f88819',.85,.27);c.restore();
  }
  function organza(c,t){
    c.save();c.translate(-7,0);
    for(let i=0;i<5;i++){
      const phase=i*1.71+.48*t;
      const main=['#c5fdf9','#b49cfd','#85b1fa','#fcc5eb','#828bd3'][i];
      const shadow=['#8e9be0','#8f80c9','#799ce0','#9979bf','#7f91d2'][i];
      const back=gradient(c,[[0,shadow+'04'],[.23,main+'dd'],[.46,'#fffcff'],[.61,main],[.86,shadow],[1,shadow+'00']],-20,0,394,0);
      const ridge=gradient(c,[[0,main+'00'],[.31,'#ffffff'],[.45,'#ffe5f5'],[.71,'#ffffff'],[1,'#ffffff10']],0,0,376,0);
      const slope=i%2?-1:1;
      // Interpolate cubic curves across the cloth so adjacent threads share a fold.
      for(let j=0;j<142;j++){
        const q=j/141,sweep=sin(q*3.33+.62*sin(phase+.4)),k=q-.5;
        const y=102+17*i+22*sin(phase*.58+i);
        const lift=58+31*i+23*cos(phase+i);
        const start=y+65*k+44*sin(.71*phase);
        const end=y+52*k-29*cos(.47*phase)-14;
        const a=89+74*sin(.8*phase+2*q),b=247+38*cos(.55*phase+2.7*q);
        c.beginPath();c.moveTo(-5,start);
        c.bezierCurveTo(a,y+lift*slope*(1-.71*sweep)+k*30,b,y-(.77+.39*sweep)*lift*slope+k*33,377,end);
        c.globalAlpha=.27+.34*sweep;c.strokeStyle=back;c.lineWidth=1.27;c.stroke();
        const edge=exp(-((q-.06)**2)*1200)+exp(-((q-.97)**2)*510);
        if(j%5===0||edge>.06){
          c.strokeStyle=ridge;c.lineWidth=.5;c.globalAlpha=.19+.57*edge;c.stroke();
        }
      }
    }
    haze(c,235,180,105,'#fff6f9',.8);
    haze(c,102,86,73,'#fbf5fc',.8);
    const r=random(7923);
    for(let i=0;i<76;i++){
      const x=r()*356+7*cos(t*.37+i*3),y=15+r()*195+13*sin(t*.44+i);
      dot(c,x,y,.21+r()**2*1.34,'#ffffff',.52+.42*cos(i+t));
    }
    c.restore();
  }
  const background=(key,c)=>{
    const r=random(88);
    if(key==='aurora'){sky(c,[[0,'#040b24'],[.32,'#1e2357'],[.56,'#2b5378'],[1,'#061025']]);stars(c,r,440);}
    if(key==='sakura')bloom(c);
    if(key==='eclipse'){
      sky(c,[[0,'#090a0c'],[.61,'#160d0a'],[1,'#0f0c0a']]);
      for(let i=0;i<654;i++)dot(c,r()*W,245*r(),.17+.85*r()**7,'#fff4cf',.1+.85*r());
    }
    if(key==='silk')sky(c,[[0,'#f1efff'],[.25,'#becdf7'],[.48,'#bce4ff'],[.62,'#fde8ee'],[1,'#f8faff']]);
    if(key==='dusk')sunset(c);
    if(key==='ink')shan(c);
    if(key==='forest')forest(c);
    if(key==='orbit'){sky(c,[[0,'#080b1b'],[.45,'#120f30'],[.72,'#0a0e21']]);stars(c,r,920);}
  };
  const effects={ink:cranes,dusk:boat,forest:flies,aurora:polar,orbit:spiral,sakura:petals,eclipse:gravity,silk:organza};
  function cache(key,px){
    function layer(fn){
      const f=document.createElement('canvas');f.width=Math.ceil(W*px);f.height=Math.ceil(H*px);
      const c=f.getContext('2d');c.scale(px,px);c.lineCap='round';fn(c);
      return f;
    }
    return {base:layer(c=>background(key,c)),front:key==='aurora'?layer(ridge):null};
  }
  function draw(canvas,key,t,layers,drift=0){
    const {base,front}=layers||cache(key,2);
    const c=canvas.getContext('2d',{alpha:false});
    const s=canvas.width/W;
    c.setTransform(s,0,0,s,0,0);c.save();c.globalAlpha=1;c.fillStyle='#020710';
    c.fillRect(0,0,W,canvas.height/s);
    c.drawImage(base,0,0,W,H);
    c.save();c.translate(drift,0);effects[key](c,t);c.restore();
    if(front)c.drawImage(front,0,0,W,H);
    c.restore();
  }
  function create(canvas){
    let id,dt=-10,scene,w=0,h=0,dx=0,x=0;
    canvas.parentElement.addEventListener('pointermove',e=>{
      if(!canvas.clientWidth)return;
      const b=canvas.getBoundingClientRect();dx=(e.clientX-b.left)/b.width-.5;
    });
    canvas.parentElement.addEventListener('pointerleave',()=>dx=0);
    return (key,t,still,force)=>{
      const width=canvas.clientWidth,height=canvas.clientHeight;
      if(!width||!height)return;
      if(force||id!==key||w!==width||h!==height){
        w=width;h=height;id=key;
        const factor=w>400?1.36:2;
        canvas.width=Math.round(factor*w);canvas.height=Math.round(factor*h);
        scene=cache(id,canvas.width/W);
      }else if(t>=dt&&t-dt<.04)return;
      dt=t;x=still?0:x+(dx-x)*.11;
      draw(canvas,id,t,scene,x*4);
    };
  }
  window.LingxiScenery={create,draw};
})();

'use strict';
(()=>{
  const themes=Object.freeze({
    tide:{name:'深海水母',tone:'#88e9fc',strong:'#effaff',secondary:'#a6c7d6',plate:'#041420',inset:'#0b2231',bubble:'#143951',
      button:'#041c2a',mark:'#3887ae',light:'#a0d5df',wave:'#82baff',surface:'#071827',boardAccent:'#89e8fa',round:19,shift:-6,warning:'#ffb2af'},
    aurora:{name:'极光雪峰',tone:'#86f3dc',strong:'#ebfff9',secondary:'#b5c7dd',plate:'#08152a',inset:'#10273a',bubble:'#233e51',
      button:'#082927',mark:'#36a496',light:'#abdbc9',wave:'#cd9dff',surface:'#071b27',boardAccent:'#8bffce',round:12,shift:-34,warning:'#ffbdca'},
    ink:{name:'烟雨山水',tone:'#7d3025',strong:'#222d2b',secondary:'#414b47',plate:'#f4f0e5',inset:'#e7e6da',bubble:'#dddcc9',
      button:'#fff8f0',mark:'#475c5a',light:'#8e9e8f',wave:'#516b6a',surface:'#1c2424',boardAccent:'#ffdbaf',round:8,shift:135,warning:'#a22f22'},
    forest:{name:'林间流萤',tone:'#cbef86',strong:'#f2f8e6',secondary:'#b7cfb3',plate:'#091d1d',inset:'#15302d',bubble:'#214337',
      button:'#132410',mark:'#71a26e',light:'#cadba2',wave:'#56d2ae',surface:'#0b221e',boardAccent:'#d5fa99',round:23,shift:-100,warning:'#ffb8a2'},
    dusk:{name:'落日风帆',tone:'#ffca9f',strong:'#fff4e9',secondary:'#e6bfc6',plate:'#271c30',inset:'#3d2942',bubble:'#543548',
      button:'#371b25',mark:'#c97964',light:'#f1c09c',wave:'#fb86a6',surface:'#271c2f',boardAccent:'#ffc397',round:16,shift:150,warning:'#ffb9b9'},
    orbit:{name:'星河漫游',tone:'#c9baff',strong:'#f5f1ff',secondary:'#c3bce4',plate:'#100f27',inset:'#211e40',bubble:'#362d58',
      button:'#221942',mark:'#816ed1',light:'#c3bdee',wave:'#8cdaff',surface:'#100f2c',boardAccent:'#d2c1ff',round:14,shift:40,warning:'#ffb6cf'},
    sakura:{name:'樱吹雪',tone:'#913753',strong:'#3b2537',secondary:'#70465c',plate:'#fff3f2',inset:'#f3e1e6',bubble:'#f9d7e1',
      button:'#fff7fd',mark:'#a6557b',light:'#e9aeb7',wave:'#7376a2',surface:'#2d1728',boardAccent:'#ffc5d5',round:21,shift:107,warning:'#a83234'},
    eclipse:{name:'鎏金引力',tone:'#edc483',strong:'#fffaf0',secondary:'#d1c2a9',plate:'#13100f',inset:'#25201b',bubble:'#453424',
      button:'#251707',mark:'#b1874f',light:'#f2cf98',wave:'#df8937',surface:'#15100e',boardAccent:'#ffd58a',round:6,shift:182,warning:'#feac91'},
    silk:{name:'云上流绢',tone:'#3d4d93',strong:'#242747',secondary:'#484e6d',plate:'#f7f8ff',inset:'#e4e8f8',bubble:'#d7dff8',
      button:'#ffffff',mark:'#596bb6',light:'#a09fd8',wave:'#974f85',surface:'#161f3d',boardAccent:'#c7d8ff',round:17,shift:16,warning:'#aa3648'},
  });
  
  let id='tide',rev=0;
  const active=()=>themes[id];
  const daytime=new Set(['ink','sakura','silk']);
  function apply(next){
    if(!Object.hasOwn(themes,next))return false;
    const root=document.body,theme=themes[next];
    id=next;rev++;
    root.dataset.skin=id;
    root.dataset.brightness=daytime.has(id)?'light':'dark';
    const vars={
      tone:theme.tone,plate:theme.plate,secondary:theme.secondary,strong:theme.strong,
      'button-ink':theme.button,bubble:theme.bubble,inset:theme.inset,
      'skin-radius':theme.round+'px',warning:theme.warning,
      'board-base':theme.surface,'board-light':theme.boardAccent,'skin-shift':theme.shift+'deg',
      'alt-beam':theme.wave,
    };
    for(const [name,value]of Object.entries(vars))root.style.setProperty('--'+name,value);
    for(const stop of document.querySelectorAll('#glint stop')){
      const edge=stop.getAttribute('stop-opacity')==='0'||stop.getAttribute('offset')==='.33';
      stop.setAttribute('stop-color',edge||daytime.has(id)?theme.tone:'#ffffff');
    }
    return true;
  }
  function sample(key,canvas,time=2.6){
    if(!Object.hasOwn(themes,key))return;
    const target=document.createElement('canvas');
    target.width=712;target.height=628;
    if(key==='tide')window.LingxiMedusae.sample(target,time);
    else window.LingxiScenery.draw(target,key,time);
    const c=canvas.getContext('2d');
    c.imageSmoothingQuality='high';
    c.drawImage(target,0,117,712,320,0,0,canvas.width,canvas.height);
  }
  function create(canvas){
    const tide=window.LingxiMedusae.create(canvas),view=window.LingxiScenery.create(canvas);
    let previous=-1;
    return (time,still)=>{
      const refresh=previous!==rev;
      previous=rev;
      if(id==='tide')tide(time,still,refresh);
      else view(id,time,still,refresh);
    };
  }
  // A low-intensity second plane behind the topology preserves the silhouettes.
  function panorama(canvas){
    let built=-1;
    return ()=>{
      if(built===rev)return;
      built=rev;canvas.width=1184;canvas.height=532;
      sample(id,canvas,1.1);
    };
  }
  apply('tide');
  window.LingxiSkins={themes,apply,active,create,sample,panorama};
})();

export const SKIN_IDS = Object.freeze([
  "tide",
  "aurora",
  "ink",
  "forest",
  "dusk",
  "orbit",
  "sakura",
  "silk",
  "eclipse",
]);

export const DAYTIME_SKINS = new Set(["ink", "sakura", "silk"]);

export const themes = window.LingxiSkins.themes;

export function applySkin(id) {
  return window.LingxiSkins.apply(id);
}

export function getActiveSkin() {
  return document.body?.dataset?.skin || "tide";
}

export function createSceneRenderer(canvas) {
  return window.LingxiSkins.create(canvas);
}

export function sampleSkinThumbnail(id, canvas, time = 2.6) {
  return window.LingxiSkins.sample(id, canvas, time);
}
