// SPDX-License-Identifier: GPL-3.0-or-later
import { normalizeElementName as key, type ElementRecord } from './element-registry.ts';

export const spatial = ['IN_FRONT_OF','BEHIND','LEFT_OF','STANDS_ON','PART_OF','FACING','CASTS',
  'OCCLUDES','ILLUMINATED_BY','DEPENDS_ON','SAME_SUBJECT_AS'] as const;
export const edgeTypes = [...spatial, 'PAINTED_ON','DERIVED_FROM','CREATED_IN'] as const;
type Semantic = typeof spatial[number];
type Relation = typeof edgeTypes[number];
type Claim = {from:string; to:string; type:Semantic; confidence:number};
export type Evidence = Claim & {fromMove:number; toMove:number; origin:'finder'|'painter'};
type Move = {number:number; status?:string; scene_links?:Evidence[]};
type Reference = {id:string; name?:string; source?:{edited_from?:string}|string};
type Vertex = {id:number; kind:'Element'|'Asset'|'Layer'|'Move'; name:string; label?:string; bounds?:number[];
  depth?:number; depth_source?:string; move?:number};
export type Edge = {src:number; dst:number; type:Relation; origin:string; confidence:number; move:number};
export type Scene = {nodes:Vertex[]; edges:Edge[]; truncated:boolean};

function unique(elements:ElementRecord[], name:unknown) {
  if (typeof name !== 'string' || name.length > 120 || !key(name)) return;
  const label = key(name);
  const matches = elements.filter(e=>key(e.name)===label || e.aliases.some(alias=>key(alias)===label));
  return matches.length===1 ? matches[0] : undefined;
}

// Only the host can attest to layer ownership and source identity. A visual claim
// must involve something actually registered in the move that supplied it.
export function validateLinks(input:unknown, elements:ElementRecord[], move:number, origin:Evidence['origin']) {
  const links = new Map<string,Evidence>();
  if (!Array.isArray(input)) return [];
  for (const row of input.slice(0,48)) {
    if (!row || !spatial.includes(row.type) || !Number.isFinite(row.confidence) || row.confidence<0 || row.confidence>1) continue;
    const a=unique(elements,row.from), b=unique(elements,row.to);
    if (!a || !b || a===b || (a.move!==move && b.move!==move)) continue;
    const id=JSON.stringify([a.name,row.type,b.name]);
    if ((links.get(id)?.confidence ?? -1) < row.confidence)
      links.set(id,{from:a.name,to:b.name,type:row.type,confidence:row.confidence,origin,fromMove:a.move,toMove:b.move});
  }
  return [...links.values()];
}

export function projectScene(elements:ElementRecord[], moves:Move[], references:Reference[]):Scene {
  const scene:Scene={nodes:[],edges:[],truncated:false};
  const ids=new Map<string,number>(), seen=new Set<string>();
  function node(kind:Vertex['kind'], identity:string, name=identity, props:Partial<Vertex>={}) {
    const id=kind+':'+identity;
    if (!ids.has(id)) {
      if (scene.nodes.length>=1024) {scene.truncated=true;return;}
      const n=scene.nodes.length;
      scene.nodes.push({id:n,kind,name,...props}); ids.set(id,n);
    }
    return ids.get(id);
  }
  function link(src:number|undefined,type:Relation,dst:number|undefined,move:number,origin='registry',confidence=1) {
    if (src===undefined || dst===undefined || src===dst) return;
    const id=[src,type,dst].join(':');
    if (seen.has(id)) return;
    if (scene.edges.length>=4096) {scene.truncated=true;return;}
    seen.add(id); scene.edges.push({src,dst,type,move,origin,confidence});
  }
  const undone=new Set(moves.filter(m=>m.status==='undone').map(m=>m.number));
  const active=elements.filter(e=>!undone.has(e.move));
  const subjects=new Map<string,number>();
  for (const e of active) {
    const id=node('Element',e.name,e.name,{bounds:e.bounds,move:e.move,depth:e.depth,depth_source:e.depth_source});
    if (id!==undefined) subjects.set(e.name,id);
  }
  for (const m of moves) {
    if (undone.has(m.number)) continue;
    for (const claim of m.scene_links ?? []) {
      const a=subjects.get(claim.from), b=subjects.get(claim.to);
      if (a===undefined || b===undefined || scene.nodes[a]?.move!==claim.fromMove || scene.nodes[b]?.move!==claim.toMove ||
          !spatial.includes(claim.type)) continue;
      link(a,claim.type,b,m.number,claim.origin,claim.confidence);
    }
  }
  const refs=new Map(references.map(r=>[r.id,r]));
  // Keep opaque IDs even when different source files share a display name.
  function asset(id:string) {return node('Asset',id,id,{label:refs.get(id)?.name});}
  for (const e of active) {
    const id=subjects.get(e.name);
    link(id,'CREATED_IN',node('Move',String(e.move)),e.move);
    for (const layer of e.layer_ids) link(id,'PAINTED_ON',node('Layer',layer),e.move);
    for (const source of e.source_ids ?? []) {
      link(id,'DERIVED_FROM',asset(source),e.move);
      const ref=refs.get(source)?.source;
      if (typeof ref==='object' && ref?.edited_from) link(asset(source),'DERIVED_FROM',asset(ref.edited_from),e.move);
    }
  }
  return scene;
}

export function resolveSubject(elements:ElementRecord[], name:string) {return unique(elements,name)?.name;}

// Both backends walk the same bounded frontier. Don't fan out through a layer,
// source or move shared by the entire canvas.
export function neighborhood(scene:Scene, name:string, hops:number, lookup:(id:number)=>Edge[]) {
  const root=scene.nodes.find(n=>n.kind==='Element' && n.name===name);
  if (!root) return {nodes:[],edges:[],truncated:scene.truncated};
  const visited=new Set<number>([root.id]), edges=new Map<string,Edge>();
  let frontier=[root.id], truncated=scene.truncated;
  for (let i=0;i<Math.min(2,hops);i++) {
    const next:number[]=[];
    for (const id of frontier) {
      for (const e of lookup(id)) {
        if (scene.nodes[id]?.kind==='Asset' && (e.src!==id || e.type!=='DERIVED_FROM')) continue;
        const k=[e.src,e.type,e.dst].join(':');
        if (edges.has(k)) continue;
        if (edges.size>=48) {truncated=true;break;}
        edges.set(k,e);
        const other=e.src===id ? e.dst : e.src;
        if (!visited.has(other) && ['Element','Asset'].includes(scene.nodes[other]!.kind)) next.push(other);
        visited.add(other);
      }
    }
    frontier=next;
  }
  return {nodes:scene.nodes.filter(n=>visited.has(n.id)),edges:[...edges.values()],truncated};
}
