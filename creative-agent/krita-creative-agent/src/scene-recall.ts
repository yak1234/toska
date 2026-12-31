// SPDX-License-Identifier: GPL-3.0-or-later
import {normalizeElementName as normalize, type ElementRecord} from './element-registry.ts';
import type {Scene} from './scene-graph.ts';

type Move = {number:number; status?:string; request?:string; summary?:string; title?:string;
  correction?:string; retry_of?:number; skill_execution?:{applied?:string[]}};
export type Episode = {id:string; move:number; status:string; request:string; outcome:string;
  correction?:string; supersedes?:number; techniques?:string[]};
export type Guidance = {id:string; scope:'chat'|'project'|'artist'; text:string};
type Box = [number,number,number,number];
export type Search = {query:string; region?:Box; layer?:string; source?:string; depth?:number};
const clean=(s:unknown,n:number)=>typeof s==='string'?s.trim().slice(0,n):'';
const ignore=new Set('the a an this that these those in on at of from a with beside by near to and or my it for is as please make add paint draw repair change remove keep'.split(' '));
export function terms(s:string) {
  return [...new Set(normalize(s).split(' ').filter(t=>t && !ignore.has(t)))].slice(0,24);
}
export function episodes(moves:Move[]) {
  const result:Episode[]=[];
  let bytes=2;
  for(let i=moves.length-1;i>=0 && result.length<96;i--) {
    const m=moves[i]!;
    if(!Number.isSafeInteger(m.number) || !['kept','ready','undone','failed','empty'].includes(m.status??'')) continue;
    const entry:Episode={id:'move-'+m.number,move:m.number,status:m.status!,request:clean(m.request,240),outcome:clean(m.summary??m.title,160)};
    if(m.correction) entry.correction=clean(m.correction,320);
    if(m.retry_of) entry.supersedes=m.retry_of;
    if(m.status==='kept' && Array.isArray(m.skill_execution?.applied)) entry.techniques=m.skill_execution.applied.slice(0,4).map(s=>clean(s,50));
    bytes+=Buffer.byteLength(JSON.stringify(entry))+1;
    if(bytes>65536) break;
    result.push(entry);
  }
  return result;
}

function intersects(a:Box,b:Box) {
  return a[0]<b[0]+b[2] && a[0]+a[2]>b[0] && a[1]<b[1]+b[3] && a[1]+a[3]>b[1];
}
export function subjectWords(e:ElementRecord) {
  return normalize([e.name,...(e.aliases??[]),e.asset_name,...e.layer_ids,...(e.source_ids??[])].join(' '));
}
function relevance(keys:string[],text:string) {
  const words=new Set(normalize(text).split(' '));
  return keys.reduce((n,k)=>n+(words.has(k)?1:0),0);
}

export function rankScene(scene:Scene,elements:ElementRecord[],history:Episode[],options:Search,
  backend:string,hits=new Set<number>(),guidance:Guidance[]=[],semantic?:{index:number;similarity:number}) {
  const keys=terms(options.query), phrase=normalize(options.query);
  const byName=new Map(elements.map(e=>[e.name,e]));
  const neighbors=new Map<number,Set<number>>();
  for(const edge of scene.edges) {
    for(const [a,b] of [[edge.src,edge.dst],[edge.dst,edge.src]]) {
      if(scene.nodes[b]?.kind!=='Element') continue;
      if(!neighbors.has(a)) neighbors.set(a,new Set());
      neighbors.get(a)!.add(b);
    }
  }
  const ranked=scene.nodes.filter(n=>n.kind==='Element').map(n=>{
    const e=byName.get(n.name)!;
    const exact=[n.name,...(e.aliases??[])].some(name=>normalize(name)===phrase && phrase);
    const wordHits=relevance(keys,subjectWords(e));
    const why:string[]=[];
    let score=0;
    if(semantic?.index===n.id) {score+=90;why.push('semantic candidate');}
    if(exact) {score+=10000;why.push('exact');}
    if(wordHits) {score+=100*wordHits;why.push('words');}
    if(hits.has(n.id)) {score+=wordHits?5:80;why.push('full_text');}
    if(options.region && intersects(e.bounds,options.region)) {score+=80;why.push('region');}
    if(options.layer && e.layer_ids.includes(options.layer)) {score+=120;why.push('layer');}
    if(options.source && (e.source_ids?.includes(options.source) || scene.edges.some(edge=>edge.type==='DERIVED_FROM' &&
      e.source_ids?.includes(scene.nodes[edge.src]?.name) && scene.nodes[edge.dst]?.name===options.source))) {score+=120;why.push('source');}
    if(options.depth!=null && e.depth!=null && Math.abs(options.depth-e.depth)<.15) {score+=80;why.push('depth');}
    return {n,e,score,why};
  });
  const order=(a:typeof ranked[number],b:typeof ranked[number])=>b.score-a.score || b.e.move-a.e.move || a.n.id-b.n.id;
  ranked.sort(order);
  const ambiguous=!!semantic || !!ranked[0]?.score && ranked[0].score===ranked[1]?.score;
  const anchors=ranked.filter(r=>r.score>0).slice(0,3);
  for(const r of ranked) {
    if(r.score) continue;
    if(anchors.some(a=>neighbors.get(a.n.id)?.has(r.n.id))) {r.score=65;r.why.push('relation');}
    else if(anchors.some(a=>intersects(a.e.bounds,r.e.bounds))) {r.score=25;r.why.push('overlap');}
  }
  ranked.sort(order);
  const result={backend,ambiguous,truncated:true,elements:[] as object[],past:[] as Episode[],guidance:[] as string[]};
  const fits=<T>(list:T[],value:T)=>{
    list.push(value);
    if(Buffer.byteLength(JSON.stringify(result))>4095) {list.pop();return false;}
    return true;
  };
  let cut=scene.truncated;
  const relevant=ranked.filter(r=>r.score);
  const moveIds=new Set(relevant.slice(0,8).map(r=>r.e.move));
  const past=history.map(item=>({item,score:relevance(keys,[item.request,item.outcome,item.correction,...(item.techniques??[])].join(' '))+
    (moveIds.has(item.move)?2:0)})).filter(r=>r.score>0).sort((a,b)=>b.score-a.score || b.item.move-a.item.move);
  const notes=guidance.map(g=>({g,score:relevance(keys,g.text)})).sort((a,b)=>b.score-a.score);
  const items=relevant.slice(0,8).map(({n,e,why})=>{
    const links=scene.edges.filter(edge=>(edge.src===n.id||edge.dst===n.id) &&
      scene.nodes[edge.src]?.kind==='Element' && scene.nodes[edge.dst]?.kind==='Element');
    const sources=new Set(e.source_ids?.slice(0,4));
    for(const edge of scene.edges) if(edge.type==='DERIVED_FROM' && scene.nodes[edge.src]?.kind==='Asset' &&
      sources.has(scene.nodes[edge.src]!.name)) sources.add(scene.nodes[edge.dst]!.name);
    return {name:e.name,move:e.move,bounds:e.bounds,layer_ids:e.layer_ids.slice(0,4),source_ids:[...sources].slice(0,8),
      depth:e.depth,depth_source:e.depth_source,origin:e.origin,why,similarity:semantic?.index===n.id?semantic.similarity:undefined,
      links:links.slice(0,3).map(l=>({from:scene.nodes[l.src]!.name,to:scene.nodes[l.dst]!.name,type:l.type,confidence:l.confidence,origin:l.origin}))};
  });
  // Reserve early slots for the strongest matches, an artist note and a relevant correction.
  const correction=past.find(p=>p.item.correction);
  const ordered=correction?[correction,...past.filter(p=>p!==correction)]:past;
  for(let i=0;i<8;i++) {
    if(items[i] && !fits(result.elements,items[i]!)) cut=true;
    if(i<3 && notes[i] && !fits(result.guidance,notes[i]!.g.text)) cut=true;
    if(i<4 && ordered[i] && !fits(result.past,ordered[i]!.item)) cut=true;
  }
  result.truncated=cut || relevant.length>8 || past.length>4 || notes.length>3;
  return result;
}
