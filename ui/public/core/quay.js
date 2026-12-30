// Line etching for the folded reader. Keep the centre open for a live conversation.
// Unit space spans the 470x362 drawer. Static banks are cached. Ferry and lights move.
export function streetVeil(c){
 const z=c.getContext("2d"),bank=document.createElement("canvas"),g=bank.getContext("2d");
 const width=470,height=362,lights=[],feet=[];
 let n,scale=2;
 const rand=()=>((n=Math.imul(n,1664525)+1013904223>>>0)/4294967296);
 function line(ctx,x,y,a,b,col,v=.75){
   ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.lineWidth=v;ctx.strokeStyle=col;ctx.stroke()
 }
 function glow(ctx,x,y,r,cl,a=1){
   let k=ctx.createRadialGradient(x,y,0,x,y,r);
   k.addColorStop(0,'rgba('+cl+','+a+')');k.addColorStop(.23,'rgba('+cl+','+a*.34+')');k.addColorStop(1,'rgba('+cl+',0)');ctx.fillStyle=k;ctx.fillRect(x-r,y-r,2*r,2*r)
 }
 const ground=(x)=>208+5*Math.sin(x*.008-.3);
 function build(){
  n=90491;lights.length=0;feet.length=0;
  for(const obj of [c,bank]){obj.width=width*scale;obj.height=height*scale}
  g.setTransform(scale,0,0,scale,0,0);z.setTransform(scale,0,0,scale,0,0);
  glow(g,98,195,159,'75,119,177',.36);glow(g,409,193,180,'120,153,181',.25);
  glow(g,431,213,98,'232,139,68',.25);
  for(let j=0;j<110;j++){
    let x=rand()*width,y=rand()*147+69;
    g.fillStyle='rgba(185,219,255,'+(.12+rand()*.36)+')';
    g.fillRect(x,y,.5+.45*rand(),.8);
  }
  function block(x,h,w,ton,mode=0){
   let y=ground(x),t=y-h,d=mode===1?2.8:0;
   const col=ton?'247,185,128':'187,216,255';
   const edge='rgba('+col+','+(mode?.46:.16)+')';
   line(g,x,y,x+d,t,edge);line(g,x+w,y,x+w-d,t+(mode===1?-3:0),edge);
   line(g,x+d,t,x+w-d,t+(mode===1?-3:0),edge,1);
   let off=mode===2?9:1;
   for(let j=off;j<h;j+=mode?2.42:2.85)for(let i=1+d*(1-j/h);i<w-1-(1-j/h)*d;i+=2){
     let a=rand();if(a>.6)continue;
     g.fillStyle='rgba('+col+','+(.08+a*(mode?.88:.48))+')';
     g.fillRect(x+i,t+j,1,.83);if(rand()>.94)lights.push([x+i,t+j,col,rand()*6.28])
   }
   if(mode===2){
     line(g,x,t+1,x+2.8,t+7,edge);line(g,x+w,t+1,x+w-2.8,t+7,edge);
     line(g,x+2.8,t+7,x+w-2.8,t+7,edge)
   }
   if(mode){glow(g,x+w/2,t,12,col,.33);lights.push([x+w/2,t,col,0])}
  }
  for(let i=0;i<2;i++){
   for(let x=-12;x<470;){
    let h=5+rand()**2*50,w=5+rand()*12;
    if(x<163||x>303)block(x,h*(.54+.46*Math.abs((235-x)/235))*(i?.64:1),w,x>270&&rand()>.47);
    x+=w+rand()*4
   }
  }
  const cx=67,y=ground(cx),silver='rgba(204,226,255,.53)';
  line(g,cx,y,cx,113,silver,.82);line(g,cx,159,cx,128,silver,2);
  for(let k of [-1,1]){
   line(g,cx+k*3,y,cx+k*2.2,149,silver,1.25);line(g,cx+k*3,186,cx+k*13,y,silver,1.8)
  }
  for(let [a,r] of [[134,2.2],[151,6.8],[184,9.7]]){
    glow(g,cx,a,r*2.9,'238,168,130',.52);
    for(let j=-r+.5;j<r;j+=1.46){
     let u=Math.sqrt(r*r-j*j);line(g,cx-u,a+j,cx+u,a+j,silver,.68)
    }
    g.beginPath();g.arc(cx,a,r,0,2*Math.PI);g.strokeStyle=silver;g.lineWidth=.7;g.stroke()
  }
  block(90,56,10,false,2);block(106,74,13,true,1);block(130,44,9,false,1);
  block(356,31,12,true);block(381,55,9,true);block(396,60,19,true,2);block(415,38,15,false);
  lights.push([cx,113,'255,117,64',0],[cx,149,'255,235,209',1.4]);
  for(let x=0;x<470;x+=1.5+rand()*2){
    const y=ground(x);
    let col=x<243?'210,220,249':'255,193,126';
    g.fillStyle='rgba('+col+','+(.38+rand()*.35)+')';g.fillRect(x,y,.85,.82);
    for(let j=1;j<34;j+=rand()*4+1){
      let u=rand();feet.push([x,y+j,u*4,col,(1-j/34)*rand()*.41])
    }
  }
 }
 function resize(){
   const p=Math.min(3,Math.max(2,Math.ceil(devicePixelRatio)));
   if(!lights.length||p!==scale){scale=p;build()}
 }
 function draw(t,x,y,lit){
   if(!lights.length)resize();
   z.clearRect(0,0,width,height);z.drawImage(bank,0,0,width,height);
   const cursor=235+235*x;
   if(lit)glow(z,cursor,181-181*y,94,'234,167,107',lit*.27);
   for(const [xx,yy,col,phase] of lights){
     const k=Math.sin(t*1.52+phase+xx*.01)*.45+.55;
     glow(z,xx,yy,phase?2:5,col,.66*k)
   }
   for(const [xx,yy,d,col,a] of feet){
     z.fillStyle='rgba('+col+','+a+')';z.fillRect(xx+1.75*Math.sin(t*1.41+yy+xx*.023),yy,d,.6)
   }
   for(let i=0;i<6;i++){
     const left=i%2,q=(t*(11+i*1.5)+i*117)%524,xx=left?497-q:q-27,yy=ground(xx)+(i%3)*6.5+1;
     const col=left?'173,213,255':'255,148,75';
     for(let j=0;j<10;j++)line(z,xx+(left?j:-j),yy,xx+(left?j:-j)+1,yy,'rgba('+col+','+(1-j*.1)*.88+')',.84);
     glow(z,xx,yy,6,col,.8)
   }
 }
 return {draw,skin(){},resize,dispose(){bank.width=bank.height=1}}
}
