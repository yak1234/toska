// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The panel's Creative direction commands (main.mjs `creative_direction`) and the artist's presets file, between the
// pure rules (creative-direction.ts) and the studio, which only keeps the direction on the study, saves and publishes
// (design §3: studio.mjs wires, it does not grow). A chat saved before this feature has no direction and behaves as
// before (D2); the panel offers to turn it on, which starts the artist's last preset from that point.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  type Direction, type Preset, type PresetStore, type Change, applyChange, createDirection, loadPresetStore, allPresets,
  savePreset, removePreset, startingPreset, summary, bandsOf, matchesPreset, ASPECTS, ASPECT_LABELS, BAND_LABELS, PRESETS,
  DEFAULT_PRESET, loadDirection, type Target, type Aspect,
} from './creative-direction.ts';

export const PRESETS_FILE = 'creative-direction.json';

/** The artist's presets file: missing or unreadable reads as empty (only the built-in presets). */
export async function readPresetStore(stateDirectory: string): Promise<PresetStore> {
  try { return loadPresetStore(JSON.parse(await readFile(join(stateDirectory, PRESETS_FILE), 'utf8'))); }
  catch { return loadPresetStore(undefined); }
}
export async function writePresetStore(stateDirectory: string, store: PresetStore): Promise<void> {
  await mkdir(stateDirectory, { recursive: true });
  const file = join(stateDirectory, PRESETS_FILE), temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(temporary, JSON.stringify(store, null, 2) + '\n');
  await rename(temporary, file);
}

/** What the panel shows: the direction (null for a legacy chat), every preset, the summary and the bands. */
export function directionView(direction: Direction | null | undefined, store: PresetStore) {
  const presets = allPresets(store).map(p => ({ id: p.id, name: p.name, values: p.values, builtin: !!p.builtin }));
  const aspects = ASPECTS.map(a => ({ id: a, label: ASPECT_LABELS[a] }));
  const bands = Object.entries(BAND_LABELS).map(([id, label]) => ({ id, label }));
  if (!direction) return { direction: null, presets, aspects, bands, default_preset: startingPreset(store).id };
  return { direction, presets, aspects, bands, default_preset: startingPreset(store).id, summary: summary(direction.values),
    current_bands: bandsOf(direction.values), custom: !matchesPreset(direction, allPresets(store)) };
}

export type DirectionCommand = {
  action: 'enable' | 'preset' | 'values' | 'reset' | 'save_preset' | 'remove_preset' | 'update_override' | 'remove_override' | 'remove_constraint';
  base?: number; preset?: string; values?: Record<string, unknown>; name?: string; id?: string;
};
export type DirectionResult = { direction: Direction | null; store: PresetStore; changed: boolean; storeChanged: boolean; message?: string };

function findPreset(store: PresetStore, id: unknown): Preset {
  const preset = allPresets(store).find(p => p.id === id);
  if (!preset) throw new Error('This preset is no longer available.');
  return preset;
}

/** One panel command on a chat's direction. Returns the new direction and presets file; the caller saves both. */
export function directionCommand(current: Direction | null | undefined, store: PresetStore, command: DirectionCommand,
  { at = new Date().toISOString() }: { at?: string } = {}): DirectionResult {
  const base = command.base === undefined || command.base === null ? undefined : Number(command.base);
  const change = (direction: Direction, c: Change) => applyChange(direction, c, { base, by: 'panel', at, presets: allPresets(store) });
  switch (command.action) {
    case 'enable': {
      if (current) return { direction: current, store, changed: false, storeChanged: false };
      const preset = command.preset ? findPreset(store, command.preset) : startingPreset(store);
      return { direction: createDirection(preset, at), store, changed: true, storeChanged: false, message: `Creative direction is on: ${preset.name}.` };
    }
    case 'save_preset': {
      if (!current) throw new Error('Turn on creative direction for this chat first.');
      const saved = savePreset(store, String(command.name ?? ''), current.values);
      const direction = change(current, { type: 'preset', preset: saved.preset });
      return { direction, store: saved.store, changed: true, storeChanged: true, message: `Saved the preset ${saved.preset.name}.` };
    }
    case 'remove_preset': {
      if (PRESETS.some(p => p.id === command.id)) throw new Error('Built-in presets cannot be removed.');
      return { direction: current ?? null, store: removePreset(store, String(command.id ?? '')), changed: false, storeChanged: true };
    }
  }
  if (!current) throw new Error('Turn on creative direction for this chat first.');
  let direction: Direction, storeNext = store, storeChanged = false;
  switch (command.action) {
    case 'preset': {
      const preset = findPreset(store, command.preset);
      direction = change(current, { type: 'preset', preset });
      storeNext = { ...store, last: preset.id }; storeChanged = store.last !== preset.id; break;
    }
    case 'values': direction = change(current, { type: 'values', values: command.values ?? {} }); break;
    case 'reset': direction = change(current, { type: 'reset' }); break;
    case 'update_override': direction = change(current, { type: 'update_override', id: String(command.id ?? ''), values: (command.values ?? {}) as Record<string, number | null> }); break;
    case 'remove_override': direction = change(current, { type: 'remove_override', id: String(command.id ?? '') }); break;
    case 'remove_constraint': direction = change(current, { type: 'remove_constraint', id: String(command.id ?? '') }); break;
    default: throw new Error('Unknown creative direction command.');
  }
  return { direction, store: storeNext, changed: direction !== current, storeChanged };
}

/** The direction a new chat starts with (the artist's last preset), and the saved one of a resumed chat (cleaned; null
 * for a chat from before this feature). */
export function newChatDirection(store: PresetStore, at?: string): Direction { return createDirection(startingPreset(store), at); }
export function resumedDirection(saved: unknown): Direction | null { return loadDirection(saved); }
export { DEFAULT_PRESET };

// Overrides and locks from chat (design §6 question 3, decided 2026-12-14): the agent proposes the change the artist's
// message asked for ("keep the tower exact", "make the crowd looser"), quoting the message, and the artist keeps or
// discards it on a card, as a requirement change. Autopilot applies it at once: the artist's own words, nobody to ask.
export const KEEP_DIRECTION = 'Keep this direction change';
export const DISCARD_DIRECTION = 'Discard';
export type DirectionProposalArgs = {
  change: 'override' | 'lock'; target: { kind: string; id: string; name?: string; parents?: string[] };
  values?: Record<string, number>; lock?: string; description: string; user_quote: string;
};
export type DirectionProposal = { id: string; args: DirectionProposalArgs; change: Change; question: string; base: number };

/** The card for a proposal, or an error the agent reads. The change is checked here (applyChange on a copy), so a
 * card never offers something that would fail when kept. */
export function proposeDirection(direction: Direction | null | undefined, args: DirectionProposalArgs, latestMessage: string, id: string): DirectionProposal {
  if (!direction) throw new Error('This chat has no creative direction (it started before the feature). The artist can turn it on in the panel; until then, follow the brief and protected areas.');
  const quote = String(args.user_quote ?? '').trim();
  if (quote.length < 4 || !latestMessage.includes(quote)) throw new Error('Quote the artist\'s latest message exactly: a direction change must come from what they asked.');
  const target = { kind: args.target?.kind, id: String(args.target?.id ?? '').trim(), ...(args.target?.name ? { name: String(args.target.name) } : {}),
    ...(args.target?.parents?.length ? { parents: args.target.parents } : {}) } as Target;   // checked by applyChange below
  const name = target.name ?? target.id;
  let change: Change, question: string;
  if (args.change === 'override') {
    change = { type: 'add_override', target, values: (args.values ?? {}) as Partial<Record<Aspect, number>>, source: 'chat' };
    const preview = applyChange(direction, change);
    const o = preview.overrides.find(x => x.target.id === target.id)!;
    question = `For ${name}: ${ASPECTS.filter(a => o.values[a] !== undefined).map(a => `${ASPECT_LABELS[a].toLowerCase()} ${BAND_LABELS[bandsOf({ ...direction.values, ...o.values })[a]].toLowerCase()}`).join(', ')}. Keep this?`;
  } else if (args.change === 'lock') {
    change = { type: 'add_constraint', constraint: { id: '', kind: args.lock as never, target, description: args.description, source: 'chat' } };
    const preview = applyChange(direction, change);
    const c = preview.constraints.at(-1)!;
    question = `Lock ${c.kind} of ${name}: ${c.description}. ${c.note} Keep this?`;
  } else throw new Error('Propose an override (change) or a lock (lock).');
  return { id, args, change, question, base: direction.revision };
}

/** The artist kept the proposal: the change at the current revision (a slider moved meanwhile is fine: overrides and locks
 * do not depend on it), plus the requirement a semantic lock writes. */
export function keepDirection(direction: Direction, proposal: DirectionProposal, { message_id, at }: { message_id?: string; at?: string } = {}):
  { direction: Direction; requirement?: string; needsProtection?: string } {
  const next = applyChange(direction, proposal.change, { by: 'artist', message_id, at });
  if (proposal.change.type !== 'add_constraint') return { direction: next };
  const c = next.constraints.at(-1)!;
  if (c.enforcement === 'semantic') {
    const requirement = `${c.target.name ?? c.target.id}: ${c.description}`;
    c.requirement = requirement;
    return { direction: next, requirement };
  }
  return { direction: next, needsProtection: c.target.name ?? c.target.id };
}
