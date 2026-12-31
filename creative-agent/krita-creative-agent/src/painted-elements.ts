// SPDX-License-Identifier: GPL-3.0-or-later
import { normalizeElementName, type ElementEntry, type ElementRecord } from './element-registry.ts';

type Reference = { id: string; name?: string; source?: { edited_from?: string } | string };
type Plan = { reference_id?: string; source_ids: string[]; appearances?: {
  source: number; depth: number; name: string; height: number; foot: [number, number];
}[] };
type Layer = { layer_id: string; title: string; bounds: ElementRecord['bounds']; group_id?: string };
type Transfer = { id: string; status: string; layer_ids?: string[]; recipe: { reference_id: string; target: number[] } };
type Canvas = { width: number; height: number; target: number };

// Direct inputs first. Edited assets may themselves be edits or a flattened composition.
export function lineage(ids: string[], references: Reference[], plan?: Plan): string[] {
  const seen = new Set(ids.filter(Boolean));
  for (const id of seen) {
    const source = references.find(r => r.id === id)?.source;
    if (typeof source === 'object' && source?.edited_from) seen.add(source.edited_from);
    if (id === plan?.reference_id) for (const input of plan.source_ids) seen.add(input);
  }
  return [...seen];
}

function placement(plan: Plan | undefined, id: string, target: number[], canvas: Canvas) {
  const [x,y,w,h] = target;
  const hits = plan?.appearances?.filter(a => plan.source_ids[a.source-1] === id &&
    Math.abs(a.foot[0]*canvas.width - (x!+w!/2)) <= Math.max(3,w!*.1) &&
    Math.abs(a.foot[1]*canvas.height - (y!+h!)) <= Math.max(3,h!*.05) &&
    Math.abs(a.height*canvas.height-h!) <= Math.max(3,h!*.1));
  return hits?.length === 1 ? hits[0] : undefined;
}

function combined(layers: Layer[]): ElementRecord['bounds'] {
  const x = Math.min(...layers.map(l => l.bounds[0])), y = Math.min(...layers.map(l => l.bounds[1]));
  return [x,y,Math.max(...layers.map(({bounds:[l,,w]}) => l+w))-x,
    Math.max(...layers.map(({bounds:[,t,,h]}) => t+h))-y];
}

export function paintedElements(move: number, canvas: Canvas, layers: Layer[], transfers: Transfer[],
  references: Reference[], plan?: Plan, estimates: {name:string; depth:number}[] = []): ElementEntry[] {
  const out: ElementEntry[] = [];
  const claimed = new Set<string>();
  function add(name: string, parts: Layer[], extra: Partial<ElementEntry>) {
    if (!normalizeElementName(name) || name.length > 120 || /\p{C}/u.test(name)) return;
    const group = parts[0]?.group_id;
    out.push({name, move, canvas, bounds:combined(parts), layer_ids:parts.map(l => l.layer_id),
      group_id:group && layers.every(l => (l.group_id === group) === parts.includes(l)) ? group : null, ...extra});
  }
  for (const job of transfers) {
    const parts = layers.filter(l => job.layer_ids?.includes(l.layer_id));
    for (const l of parts) claimed.add(l.layer_id);
    if (!parts.length || job.status !== 'complete') continue;
    const ref = references.find(r => r.id === job.recipe.reference_id);
    if (!ref) continue;
    const a = placement(plan,ref.id,job.recipe.target,canvas);
    const asset = ref.name?.replace(/\.[a-z0-9]{2,5}$/i,'').trim();
    const repeated = plan?.appearances?.filter(p => plan.source_ids[p.source-1] === ref.id).length ?? 0;
    const name = repeated > 1 ? a?.name : asset || a?.name;
    if (!name) continue;
    add(name,parts,{origin:'transfer',source_ids:lineage([ref.id],references,plan),asset_name:ref.name,
      ...(a ? {aliases:[a.name],depth:a.depth,depth_source:'placement' as const} : {})});
  }
  const native = new Map<string, Layer[]>();
  for (const l of layers) {
    if (claimed.has(l.layer_id)) continue;
    const label = l.title.match(/^(.+?)\s+[—–-]\s+\S/u)?.[1]?.trim()
      ?? (estimates.some(e => e.name === l.title) ? l.title : undefined);
    if (!label) continue;
    const parts = native.get(label) ?? [];
    parts.push(l);
    native.set(label,parts);
  }
  for (const [name,parts] of native) {
    const hits = estimates.filter(e => normalizeElementName(e.name) === normalizeElementName(name));
    const depth = hits.length === 1 ? hits[0]?.depth : undefined;
    add(name,parts,{origin:'native',...(depth !== undefined ? {depth,depth_source:'painter' as const} : {})});
  }
  return out.filter(e => out.filter(other => normalizeElementName(other.name) === normalizeElementName(e.name)).length === 1);
}
