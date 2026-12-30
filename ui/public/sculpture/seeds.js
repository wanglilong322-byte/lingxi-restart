const palette=[['#68dbff','#87f5ff','#d6ffff'],['#ac9bff','#b2cdff','#effaff'],['#ff98cd','#f7bdff','#e1edff']];
export function miniature(el,ctx,t){
 const w=el.width,h=el.height,beat=t*1.21;
 ctx.clearRect(0,0,w,h);ctx.globalCompositeOperation='lighter';
 let seed=2898444;
 const next=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 for(let i=0;i<5700;i++){
   const u=next()*2-1,phi=next()*6.2831853,z=next(),n=(next()+next()+next()-1.5),edge=Math.abs(u);
   const breathing=Math.sin(beat-edge*1.26+.2*z);
   const profile=.5+.22*Math.sin(5.71*u-.64)+.068*Math.cos(7.5*u+1.2);
   const y=profile+(.12+.136*edge)*Math.sin(phi)*(.88+.15*Math.sin(5.*u))*(1.-.13*breathing)+n*(.125+.37*z*z);
   const x=.5+.51*u*(1.-.021*breathing)+.028*n;
   const tone=palette[Math.floor(Math.max(0,Math.min(2.99,3*x+.24*n)))];
   ctx.fillStyle=tone[i%3];
   ctx.globalAlpha=Math.min(.85,(.13+z*.25+.19*edge)*(.77+breathing*.23)*(.81+.19*Math.cos(beat*2.+phi)));
   const px=next()<.967?1.7:3.2;
   ctx.fillRect(x*w,y*h,px,px)
 }
 for(let i=0;i<154;i++){
  const pos=next()*2-1,noise=(next()+next()-1),z=next();
  const wave=Math.sin(beat-.66*Math.abs(pos));
  const y=.305+noise*(.043+.049*Math.cos(pos*2.14))*(1.-wave*.19);
  ctx.globalAlpha=.57+z*.25+.16*wave;
  ctx.fillStyle=z>.5?'#73e2ff':'#d8eaff';
  ctx.fillRect((.5+pos*.068*(1.-.099*wave))*w,y*h,1.52+z,1.52+z)
 }
 ctx.globalAlpha=1
}