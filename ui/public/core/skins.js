// The palette drives the environment and the optics of the model as well as the controls.
export const skins=[
 ['深海回响','银河与星云', '020510','07254e','0949ae','24deef','d7ffff','ffb364','98ebff',0],
 ['浮游之庭','潮水中的月光','020916','062034','0d7291','59d9e4','ddfffc','ffb09b','9fedeb',1],
 ['城市脉络','沿街而行的光','050910','192a41','33516e','bbcde4','fff1de','ff602b','ffc193',2],
].map(([name,detail,bg,fog,deep,beam,lit,hot,accent,id])=>({name,detail,bg,fog,deep,beam,lit,hot,accent,id,light:id===4||id===7}));
export function applyPalette(id){
 const p=skins[id]||skins[0],root=document.documentElement;root.dataset.theme=p.light?'day':'night';root.dataset.skin=id;
 for(const key of ['bg','fog','deep','beam','lit','hot','accent']){
  root.style.setProperty('--'+key,'#'+p[key]);
  root.style.setProperty('--'+key+'-rgb',p[key].match(/../g).map(x=>parseInt(x,16)).join(','));
 }
 return p;
}
