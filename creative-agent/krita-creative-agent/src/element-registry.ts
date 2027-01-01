// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Persistent Element Registry: which named elements (e.g. "vintage convertible") were painted into which layer group, and in
// which move, so the agent can later find and repaint them by name. This module is the pure bookkeeping and nothing else:
// no files, no database, no mutation of its inputs. Every function returns new arrays and new records.
//
//   let elements = registerElement(study.elements ?? [], { name, group_id, layer_ids, bounds, move });
//   const hit = findElement(elements, 'the car');   // exact name, then alias, then a unique one-word match
//   elements = removeElementsForMove(elements, undoneMove);

export type ElementRecord = {
  name: string;
  aliases: string[];
  group_id: string | null;
  layer_ids: string[];
  bounds: [number, number, number, number];
  fitted_id?: string | null;
  asset_name?: string | null;
  origin?: 'transfer' | 'native' | 'edit' | 'foundation';
  source_ids?: string[];
  depth?: number;
  depth_source?: 'placement' | 'finder' | 'painter';
  canvas?: { width: number; height: number; target: number };
  foundation?: { width: number; height: number; target: number };
  move: number;
  updated_at: string;
};

export type ElementEntry = Omit<ElementRecord, 'aliases' | 'updated_at'> & { aliases?: string[]; updated_at?: string };

const ARTICLE = /^(?:the|a|an)\s+/;

/** Lower case, punctuation as spaces, single spaces, and a leading article dropped: "The  Vintage convertible!" -> "vintage convertible". */
export function normalizeElementName(name: string): string {
  const spaced = name.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return spaced.replace(ARTICLE, '');
}

/** Normalized, de-duplicated aliases in their first-seen order, without empties and without the element's own name. */
function cleanAliases(aliases: readonly string[], ownKey: string): string[] {
  const seen = new Set<string>([ownKey]);
  const out: string[] = [];
  for (const alias of aliases) {
    const key = normalizeElementName(alias);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(alias.trim());
  }
  return out;
}

const matchingIndex = (elements: readonly ElementRecord[], key: string): number =>
  elements.findIndex(el => normalizeElementName(el.name) === key || el.aliases.some(a => normalizeElementName(a) === key));

/** The record registerElement(elements, { name }) would replace (same normalized name or alias), or null: kept with a move
 * so its Undo can put the element back as it was (restoreElementsForMove). */
export function matchingElement(elements: readonly ElementRecord[] | undefined, name: string): ElementRecord | null {
  const list = elements ?? [];
  const index = matchingIndex(list, normalizeElementName(name));
  return index >= 0 ? list[index]! : null;
}

/**
 * Records an element. An entry whose normalized name matches an existing record's normalized name, or one of its aliases, replaces
 * that record's fields; the aliases are merged, and the previous display name is kept as an alias when it changed.
 */
export function registerElement(elements: readonly ElementRecord[], entry: ElementEntry): ElementRecord[] {
  const key = normalizeElementName(entry.name);
  const index = matchingIndex(elements, key);
  const updated_at = entry.updated_at ?? new Date().toISOString();
  const previous = index >= 0 ? elements[index] : undefined;
  const carried = previous ? [...previous.aliases, ...(normalizeElementName(previous.name) === key ? [] : [previous.name])] : [];
  const record: ElementRecord = {
    name: entry.name,
    aliases: cleanAliases([...carried, ...(entry.aliases ?? [])], key),
    group_id: entry.group_id,
    layer_ids: [...entry.layer_ids],
    bounds: [...entry.bounds] as ElementRecord['bounds'],
    move: entry.move,
    updated_at,
    ...(entry.origin ? {origin:entry.origin} : {}),
    ...(entry.source_ids?.length ? {source_ids:[...new Set(entry.source_ids)]} : {}),
    ...(entry.canvas ? {canvas:{...entry.canvas}} : {}),
    ...(entry.depth_source && typeof entry.depth === 'number' && entry.depth >= 0 && entry.depth <= 1
      ? {depth:entry.depth,depth_source:entry.depth_source} : {}),
    ...(entry.foundation ? { foundation: { ...entry.foundation } } : {}),
    ...(entry.fitted_id !== undefined ? { fitted_id: entry.fitted_id } : {}),
    ...(entry.asset_name !== undefined ? { asset_name: entry.asset_name } : {}),
  };
  if (!previous) return [...elements, record];
  return elements.map((el, i) => (i === index ? record : el));
}

/**
 * Finds the element a name refers to: the normalized name, then a normalized alias, then, for a one-word query, the single record
 * whose name or aliases contain that word. Several records containing the word is ambiguous, and gives null.
 */
export function findElement(elements: readonly ElementRecord[] | undefined, query: string): ElementRecord | null {
  if (!elements) return null;
  const key = normalizeElementName(query);
  if (!key) return null;
  const byName = elements.find(el => normalizeElementName(el.name) === key);
  if (byName) return byName;
  const byAlias = elements.find(el => el.aliases.some(a => normalizeElementName(a) === key));
  if (byAlias) return byAlias;
  if (key.includes(' ')) return null;
  const containing = elements.filter(el => [el.name, ...el.aliases].some(text => normalizeElementName(text).split(' ').includes(key)));
  return containing.length === 1 ? containing[0]! : null;
}

/** Whether two canvas boxes overlap or touch. */
const touching = ([ax, ay, aw, ah]: ElementRecord['bounds'], [bx, by, bw, bh]: ElementRecord['bounds']): boolean =>
  ax <= bx + bw && bx <= ax + aw && ay <= by + bh && by <= ay + ah;

/**
 * The element `entry` repairs, and its record with the repair added, or null. A repair is painted from the element's own local
 * picture (its fitted_id), or carries its name and touches it; a shared name elsewhere on the canvas is another subject. The
 * record keeps what it was and gains the repair's layers and bounds: shoes added to a man do not become the whole man.
 */
export function repairedElement(elements: readonly ElementRecord[] | undefined, entry: ElementEntry): { previous: ElementRecord; record: ElementRecord } | null {
  const painted = (elements ?? []).filter(el => !el.foundation && touching(el.bounds, entry.bounds)
    && (!el.canvas || !entry.canvas || el.canvas.target === entry.canvas.target));
  const key = normalizeElementName(entry.name);
  const previous = painted.find(el => el.fitted_id && entry.source_ids?.[0] === el.fitted_id) ?? painted.find(el => normalizeElementName(el.name) === key);
  if (!previous) return null;
  const [ax, ay, aw, ah] = previous.bounds, [bx, by, bw, bh] = entry.bounds, x = Math.min(ax, bx), y = Math.min(ay, by);
  return { previous, record: { ...previous, aliases: [...previous.aliases], layer_ids: [...new Set([...previous.layer_ids, ...entry.layer_ids])],
    group_id: previous.group_id === entry.group_id ? previous.group_id : null,
    bounds: [x, y, Math.max(ax + aw, bx + bw) - x, Math.max(ay + ah, by + bh) - y], move: entry.move, updated_at: entry.updated_at ?? new Date().toISOString() } };
}

/** The elements that were not painted in `move` (for an undone move). Returns a new array; an absent list is an empty one. */
export function removeElementsForMove(elements: readonly ElementRecord[] | undefined, move: number): ElementRecord[] {
  return (elements ?? []).filter(el => el.move !== move);
}

/** An undone move's elements: those it registered go, and each record it replaced (`replaced`, as matchingElement gave them
 * before it registered) comes back when no record of that name is there any more. A repaint of an element first painted in
 * an earlier move, undone, leaves that earlier element on the list: it is still on the canvas. */
export function restoreElementsForMove(elements: readonly ElementRecord[] | undefined, move: number, replaced: readonly (ElementRecord | null)[] = []): ElementRecord[] {
  let out = removeElementsForMove(elements, move);
  for (const previous of replaced) {
    if (!previous || previous.move === move || matchingElement(out, previous.name)) continue;
    out = [...out, { ...previous, aliases: [...previous.aliases], layer_ids: [...previous.layer_ids], bounds: [...previous.bounds] as ElementRecord['bounds'] }];
  }
  return out;
}
