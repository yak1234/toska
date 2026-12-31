// SPDX-License-Identifier: GPL-3.0-or-later
// Finder observations describe visible regions in a flattened painting. They own no layers.
import { spatial } from './scene-graph.ts';
import { matchingElement, normalizeElementName, registerElement, type ElementRecord } from './element-registry.ts';
import { BOX_MIN, BOX_PIXELS, finderPng } from './find-it-box.ts';
import type { Rgba } from './find-it-locate.ts';
import type { StudyReader } from './folder-study.ts';

const LIMIT = 12;
export type Foundation = { width: number; height: number; target: number };

export function visibleElements(records: ElementRecord[] = [], canvas: Foundation): ElementRecord[] {
  return records.filter(({ foundation, canvas: f = foundation }) => !f ||
    (f.width === canvas.width && f.height === canvas.height && f.target === canvas.target));
}

export function elementContext(records: ElementRecord[]) {
  if (!records.length) return undefined;
  return {
    units: 'Canvas pixels [left, top, width, height]. Relative depth, when present, runs from far (0) to near (1). Approximate locations from earlier moves. Check the current view before editing.',
    elements: records.slice(-32).map(({ name, bounds, foundation, origin, source_ids, depth, depth_source, layer_ids }) =>
      ({ name, bounds, source: foundation ? 'Finder' : origin ?? 'local edit',
        ...(source_ids ? {source_ids} : {}), ...(depth_source ? {depth,depth_source} : {}),
        ...(layer_ids.length ? {layer_ids} : {}) })),
  };
}

export async function readFoundation(read: StudyReader, view: Rgba, signal: AbortSignal) {
  signal.throwIfAborted();
  return read({ foundation: true, images: [{ label: 'Painting without guides', picture: finderPng(view, BOX_PIXELS) }], signal,
    prompt: 'Locate the main visible subjects, architectural openings and distinct objects in this painting. ' +
      'Give each repeated instance a separate short name qualified by position or depth. Include only what is visible. ' +
      'Use neutral names for uncertain openings. Optionally give relative depth from 0 (far) to 1 (near) when clear. Do not label the entire painting. Return only a JSON array of up to ' + LIMIT +
      ' objects like {"name":"left window","bbox_2d":[100,200,300,500]}. ' +
      'Optionally add relations:[{"type":"STANDS_ON","to":"floor","confidence":0.9}] on a subject, using exact names from this list. ' +
      'Only report clear visual evidence. Types: '+spatial.join(', ')+'. ' +
      'Coordinates are [left,top,right,bottom] on a 0-1000 scale relative to the whole image. Return [] if unsure.' });
}

/** Skip ambiguous names entirely. Never let a model overwrite a painted record or an alias. */
export function addFoundation(records: ElementRecord[], text: string, canvas: Foundation, move: number, source_ids: string[] = [], claims: unknown[] = []) {
  const rows: unknown = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  if (!Array.isArray(rows) || rows.length > LIMIT) throw new Error('Invalid Finder region list');
  const { width, height } = canvas;
  const candidates = new Map<string, { name: string; bounds: ElementRecord['bounds']; depth?: number } | null>();
  for (const row of rows) {
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    const key = normalizeElementName(name);
    if (!key || name.length > 80 || /[\p{C}]/u.test(name) || matchingElement(records, name)) continue;
    const box = row.bbox_2d;
    if (!Array.isArray(box) || box.length !== 4 || !box.every(v => Number.isFinite(v) && v >= 0 && v <= 1000)) continue;
    const [l,t,r,b] = box;
    if (r-l < BOX_MIN*1000 || b-t < BOX_MIN*1000 || (r-l)*(b-t) === 1000000) continue;
    const x = Math.round(l*width/1000), y = Math.round(t*height/1000);
    const w = Math.round(r*width/1000)-x, h = Math.round(b*height/1000)-y;
    if (w > 0 && h > 0) candidates.set(key, candidates.has(key) ? null : { name, depth:row.depth, bounds: [x,y,w,h] });
  }
  let out = records;
  for (const item of candidates.values()) {
    if (item) out = registerElement(out, { ...item, move, source_ids, origin:'foundation', depth_source:'finder', group_id: null, layer_ids: [], foundation: canvas });
  }
  for (const row of rows) {
    if (!Array.isArray(row?.relations) || typeof row.name !== 'string' || !candidates.get(normalizeElementName(row.name))) continue;
    for (const r of row.relations.slice(0,12)) claims.push({from:row.name,to:r?.to,type:r?.type,confidence:r?.confidence});
  }
  return out;
}
