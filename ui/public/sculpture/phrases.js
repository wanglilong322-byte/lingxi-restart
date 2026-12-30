// One score. A pulse stays in the flower. Its phase travels into the dust
// and along the four connected folds after the camera reveals their bases.
const onsets=[0,3.12,6.65,10.15,13.23,16.82,20.39,23.53,27.08,30.68];
const end=34.24;
export function pulseAges(seconds,reduce=false){
 if(reduce)return [4,4,4,4,4];
 const t=((seconds%end)+end)%end;
 let last=onsets.at(-1)-end;
 for(const hit of onsets){ if(hit>t)break;last=hit }
 const age=t-last;
 return [age,age-.255,age-.487,age-.606,age-.355];
}