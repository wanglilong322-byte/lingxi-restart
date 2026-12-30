// The data is a local derivative under ODbL 1.0. See 浦江数据 and the visible credits.
import data from './pujiang-data.js';
import {Terrain} from './lib/city-tour/terrain.js';
import {RoadNetwork} from './lib/city-tour/road_network.js';
import {PathFinder} from './lib/city-tour/path_finder.js';
import * as T from './lib/three.module.js';
export {data};
export const metre=1/56;
export const centres=[[-308,-543],[264,160],[-1244,-179]];
export {pins} from './city-anchors.js';
export const names=['东方明珠','上海中心','外滩钟楼'];
export const numFor=(q,i=0)=>q?.idle?(-q.id-1):[1,0,2][q?.reef??i]??i;
export function prng(s=57312){return ()=>{s=Math.imul(1664525,s)+1013904223|0;return(s>>>0)/4294967296}}
export function unpack(a,from=0){let p=[];for(let j=from;j<a.length;j+=2)p.push([a[j],a[j+1]]);return p}
export function roads(){
 // Map the irregular network endpoints to compact City Tour intersection IDs,
 // preserving the full OSM polyline for projection after a path is selected.
 const base={landHeight:0,waterHeight:0},net=RoadNetwork(Terrain(Array.from({length:259},()=>Array(259).fill(base)),1));
 const ids=new Map(),points=[],shapes=new Map(),graph=new Map();
 const key=(i,j)=>i*65536+j,coord=i=>[i%192-96,Math.floor(i/192)-96],index=p=>(p.z+96)*192+p.x+96;
 function add(p){const k=p[0]+':'+p[1];if(ids.has(k))return ids.get(k);const i=ids.size;points.push(p);ids.set(k,i);graph.set(i,[]);return i}
 for(const row of data.r){
  if(row[0]>6||Math.hypot(row[2]+380,row[3]+100)>2400)continue;
  const ps=unpack(row,2),i=add(ps[0]),j=add(ps.at(-1));if(i===j||shapes.has(key(i,j)))continue;
  let d=0;for(let k=1;k<ps.length;k++)d+=Math.hypot(ps[k][0]-ps[k-1][0],ps[k][1]-ps[k-1][1]);
  shapes.set(key(i,j),ps);shapes.set(key(j,i),ps.slice().reverse());
  graph.get(i).push(j);graph.get(j).push(i);
  net.addEdge(...coord(i),...coord(j),0,d*(1+Math.max(0,row[0]-3)*.25),row[1]?RoadNetwork.BRIDGE_GRADE:RoadNetwork.SURFACE_GRADE)
 }
 const unvisited=new Set(graph.keys());let groups=[];
 while(unvisited.size){
  let id=unvisited.values().next().value,g=[id];unvisited.delete(id);
  for(let i of g)for(let j of graph.get(i))if(unvisited.delete(j))g.push(j);
  if(g.length>=36)groups.push(g)
 }
 function near([x,z],group){let a=0,d=Infinity;for(let i of group){const p=points[i],r=(p[0]-x)**2+(p[1]-z)**2;if(r<d){a=i;d=r}}return a}
 const solver=PathFinder(net);
 function through(places){
  let best=Infinity,pp=null;
  for(let g of groups){
    const ids=places.map(k=>near(k,g));
    const cost=ids.reduce((sum,j,k)=>sum+Math.hypot(points[j][0]-places[k][0],points[j][1]-places[k][1]),0);
    if(cost<best){pp=ids;best=cost}
  }
  if(!pp||best/pp.length>268)return [];
  const curve=[points[pp[0]]];
  for(let n=1;n<pp.length;n++){
   let i=pp[n-1],j=pp[n];if(i===j)continue;
   const tail=solver.shortestPath(...coord(i),...coord(j));if(!tail)return [];
   for(let p of tail){let k=index(p);curve.push(...shapes.get(key(i,k)).slice(1));i=k}
  }
  return curve.map(([x,z])=>new T.Vector3(x*metre,4.2*metre,z*metre))
 }
 return {through,points,groups,roads:shapes.size/2,junctions:ids.size}
}