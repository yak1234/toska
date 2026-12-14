// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Creative direction (openspec/changes/creative-direction): how closely a painting follows its references, aspect by
// aspect, kept apart from the artist's hard constraints. The artist sets nine values from 0 to 100 (the panel's
// sliders, or a preset); every part of the agent reads the value's band, never the number (design D1), so 85 and 90
// behave alike and each aspect has five testable states. A study without a direction behaves exactly as before (D2):
// callers treat `undefined` as legacy and never create one for an older chat.
//
// The module is pure: the studio (studio.mjs) keeps the direction on the study, saves it with the chat and sends
// changes through `applyChange`, which refuses a stale base revision (D7). Overrides are per element, group, region,
// layer or reference and inherit the global values (brief §6). Constraints are records that say how they are
// enforced (D5): `pixel` becomes a protected area, `semantic` a locked requirement checked by the decision model, and
// `geometry` falls back to a protected area until the element registry exists.

export const ASPECTS = ['composition', 'pose', 'identity', 'silhouette', 'environment', 'palette', 'lighting', 'brushwork', 'detail'] as const;
export type Aspect = typeof ASPECTS[number];
export const BANDS = ['reinvent', 'reinterpret', 'adapt', 'preserve', 'strict'] as const;
export type Band = typeof BANDS[number];
export type Values = Record<Aspect, number>;
export type Bands = Record<Aspect, Band>;

/** The panel's names for the aspects and the bands (the brief's words). */
export const ASPECT_LABELS: Readonly<Record<Aspect, string>> = {
  composition: 'Composition', pose: 'Pose and gesture', identity: 'Subject identity', silhouette: 'Silhouette and form',
  environment: 'Environment', palette: 'Palette', lighting: 'Lighting', brushwork: 'Brushwork', detail: 'Details',
};
export const BAND_LABELS: Readonly<Record<Band, string>> = {
  reinvent: 'Reinvent', reinterpret: 'Freely reinterpret', adapt: 'Adapt', preserve: 'Closely preserve', strict: 'Strict',
};

/** The brief's ranges: 0–25, 26–50, 51–75, 76–95, 96–100. */
export function band(value: number): Band {
  const v = Math.round(Number(value));
  return v <= 25 ? 'reinvent' : v <= 50 ? 'reinterpret' : v <= 75 ? 'adapt' : v <= 95 ? 'preserve' : 'strict';
}
/** Band order, for "at least adapt" tests: reinvent 0 … strict 4. */
export function rank(b: Band): number { return BANDS.indexOf(b); }
export function atLeast(b: Band, floor: Band): boolean { return rank(b) >= rank(floor); }
export function bandsOf(values: Values): Bands {
  return Object.fromEntries(ASPECTS.map(a => [a, band(values[a])])) as Bands;
}

export type Preset = { id: string; name: string; values: Values; builtin?: boolean };
const preset = (id: string, name: string, v: number[]): Preset =>
  ({ id, name, builtin: true, values: Object.fromEntries(ASPECTS.map((a, i) => [a, v[i]])) as Values });
/** The brief's three presets (§4) and Faithful with a spin (D15), the default for new chats. Order: the panel's list. */
export const PRESETS: readonly Preset[] = [
  preset('faithful', 'Faithful reconstruction', [100, 100, 95, 95, 95, 95, 95, 90, 95]),
  preset('faithful_spin', 'Faithful with a spin', [85, 85, 85, 80, 65, 65, 60, 40, 55]),
  preset('creative_studio', 'Creative studio', [90, 85, 65, 85, 80, 50, 75, 25, 50]),
  preset('free', 'Free interpretation', [45, 40, 35, 40, 50, 25, 35, 10, 25]),
];
export const DEFAULT_PRESET = 'faithful_spin';
export function builtinPreset(id: string): Preset | undefined { return PRESETS.find(p => p.id === id); }

export type TargetKind = 'element' | 'group' | 'region' | 'layer' | 'reference';
export const TARGET_KINDS: readonly TargetKind[] = ['element', 'group', 'region', 'layer', 'reference'];
/** What an override or a constraint applies to. `parents`: the groups it belongs to, outermost first (inheritance). */
export type Target = { kind: TargetKind; id: string; name?: string; parents?: string[] };
export type Override = { id: string; target: Target; values: Partial<Values>; source: 'chat' | 'panel'; message_id?: string; note?: string; revision: number };

export const CONSTRAINT_KINDS = ['position', 'scale', 'pose', 'identity', 'silhouette', 'region', 'layer', 'detail', 'relationship'] as const;
export type ConstraintKind = typeof CONSTRAINT_KINDS[number];
export type Enforcement = 'pixel' | 'geometry' | 'semantic';
export type Constraint = {
  id: string; kind: ConstraintKind; target: Target; description: string; enforcement: Enforcement;
  /** The protected area that carries a pixel lock, or a geometry lock before the element registry (D5). */
  protected_area?: string;
  /** The locked requirement a semantic constraint wrote, so revise_requirement applies unchanged. */
  requirement?: string;
  /** What the artist is told about how far the lock is guaranteed. */
  note?: string; source: 'chat' | 'panel'; message_id?: string; revision: number;
};
/** How a kind of lock is enforced (D5): region and layer locks are pixels; position and scale are geometry (checked
 * against the element registry, a protected area until it exists); the rest are judged by the decision model. */
export function enforcementOf(kind: ConstraintKind): Enforcement {
  return kind === 'region' || kind === 'layer' ? 'pixel' : kind === 'position' || kind === 'scale' ? 'geometry' : 'semantic';
}
/** The reported note: never "guaranteed" for what only a model checks (brief §5). */
export function enforcementNote(enforcement: Enforcement, registry = false): string {
  return enforcement === 'pixel' ? 'Pixel protection starts when you approve the protected area.'
    : enforcement === 'geometry' ? (registry ? 'Checked on re-registration against the element\'s recorded position and size.'
      : 'Approve a protected area around the current bounds to hold them. Exact position checks need the element registry.')
    : 'Checked by the decision model after each move; not guaranteed.';
}

export type HistoryEntry = { revision: number; at: string; change: string; by: 'artist' | 'agent' | 'panel'; message_id?: string };
export type Direction = {
  version: 1; preset: string; values: Values; overrides: Override[]; constraints: Constraint[];
  revision: number; history: HistoryEntry[];
};
const HISTORY_LIMIT = 100;

export class StaleRevisionError extends Error {
  readonly code = 'stale_revision';
  readonly current: number;
  constructor(current: number) { super('The creative direction changed meanwhile: reload it and try again.'); this.current = current; }
}

/** A whole number from 0 to 100, or an error naming the aspect. */
function clean(aspect: string, value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`${ASPECT_LABELS[aspect as Aspect] ?? aspect} needs a value from 0 to 100.`);
  return Math.round(n);
}
export function cleanValues(input: unknown): Values {
  if (!input || typeof input !== 'object') throw new Error('The creative direction needs all nine values.');
  const record = input as Record<string, unknown>;
  return Object.fromEntries(ASPECTS.map(a => [a, clean(a, record[a])])) as Values;
}
export function cleanPartial(input: unknown): Partial<Values> {
  if (!input || typeof input !== 'object') return {};
  const record = input as Record<string, unknown>, out: Partial<Values> = {};
  for (const a of ASPECTS) if (record[a] !== undefined && record[a] !== null) out[a] = clean(a, record[a]);
  for (const key of Object.keys(record)) if (!(ASPECTS as readonly string[]).includes(key)) throw new Error(`Unknown creative direction aspect: ${key}.`);
  return out;
}
function cleanTarget(input: unknown): Target {
  const t = (input ?? {}) as Record<string, unknown>;
  if (!TARGET_KINDS.includes(t.kind as TargetKind)) throw new Error('Say what the override applies to: an element, group, region, layer or reference.');
  const id = String(t.id ?? '').trim().slice(0, 120);
  if (!id) throw new Error('An override needs the element it applies to.');
  const name = t.name === undefined ? undefined : String(t.name).trim().slice(0, 120);
  const parents = Array.isArray(t.parents) ? t.parents.map(p => String(p).trim().slice(0, 120)).filter(Boolean).slice(0, 8) : undefined;
  return { kind: t.kind as TargetKind, id, ...(name ? { name } : {}), ...(parents?.length ? { parents } : {}) };
}

export function createDirection(chosen: Preset = builtinPreset(DEFAULT_PRESET)!, at = new Date().toISOString()): Direction {
  return { version: 1, preset: chosen.id, values: { ...chosen.values }, overrides: [], constraints: [], revision: 1,
    history: [{ revision: 1, at, change: `Started with ${chosen.name}.`, by: 'panel' }] };
}
/** True when the values still equal the preset's (the panel shows "Custom" otherwise). */
export function matchesPreset(direction: Direction, presets: readonly Preset[] = PRESETS): boolean {
  const p = presets.find(x => x.id === direction.preset);
  return !!p && ASPECTS.every(a => p.values[a] === direction.values[a]);
}

export type Change =
  | { type: 'preset'; preset: Preset }
  | { type: 'values'; values: Partial<Values> }
  | { type: 'reset'; preset?: Preset }
  | { type: 'add_override'; target: Target; values: Partial<Values>; source?: 'chat' | 'panel'; message_id?: string; note?: string; id?: string }
  | { type: 'update_override'; id: string; values: Partial<Record<Aspect, number | null>> }
  | { type: 'remove_override'; id: string }
  | { type: 'add_constraint'; constraint: Omit<Constraint, 'revision' | 'enforcement'> & { enforcement?: Enforcement } }
  | { type: 'remove_constraint'; id: string };

let counter = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

/** One change as a new direction with the next revision. `base`: the revision the caller saw; a different current one
 * is refused (the panel reloads). Inputs are untrusted (panel, chat), so values and targets are cleaned here. */
export function applyChange(direction: Direction, change: Change, { base, by = 'panel', at = new Date().toISOString(), message_id, presets = PRESETS }:
  { base?: number; by?: HistoryEntry['by']; at?: string; message_id?: string; presets?: readonly Preset[] } = {}): Direction {
  if (base !== undefined && base !== direction.revision) throw new StaleRevisionError(direction.revision);
  const next: Direction = structuredClone(direction);
  let said: string;
  switch (change.type) {
    case 'preset': {
      const values = cleanValues(change.preset.values);
      next.preset = change.preset.id; next.values = values; said = `Chose ${change.preset.name}.`; break;
    }
    case 'values': {
      const values = cleanPartial(change.values), moved = ASPECTS.filter(a => values[a] !== undefined && values[a] !== next.values[a]);
      if (!moved.length) return direction;
      Object.assign(next.values, values);
      said = moved.map(a => `${ASPECT_LABELS[a]} ${direction.values[a]} → ${values[a]} (${BAND_LABELS[band(values[a]!)]})`).join('; ') + '.'; break;
    }
    case 'reset': {
      const p = change.preset ?? presets.find(x => x.id === next.preset) ?? builtinPreset(DEFAULT_PRESET)!;
      next.preset = p.id; next.values = cleanValues(p.values); said = `Reset to ${p.name}.`; break;
    }
    case 'add_override': {
      const target = cleanTarget(change.target), values = cleanPartial(change.values);
      if (!Object.keys(values).length) throw new Error('An override needs at least one aspect to change.');
      const existing = next.overrides.find(o => o.target.kind === target.kind && o.target.id === target.id);
      if (existing) { Object.assign(existing.values, values); existing.revision = next.revision + 1; }
      else next.overrides.push({ id: change.id ?? newId('override'), target, values, source: change.source ?? 'panel',
        ...(change.message_id ? { message_id: change.message_id } : {}), ...(change.note ? { note: String(change.note).slice(0, 300) } : {}), revision: next.revision + 1 });
      said = `Override for ${target.name ?? target.id}: ${describeValues(values)}.`; break;
    }
    case 'update_override': {
      const o = next.overrides.find(x => x.id === change.id);
      if (!o) throw new Error('This override is no longer there.');
      const values = cleanPartial(change.values);
      Object.assign(o.values, values); o.revision = next.revision + 1;
      for (const a of ASPECTS) if (values[a] === undefined && change.values[a] === null) delete o.values[a];
      if (!Object.keys(o.values).length) next.overrides = next.overrides.filter(x => x !== o);
      said = `Override for ${o.target.name ?? o.target.id} changed: ${describeValues(values)}.`; break;
    }
    case 'remove_override': {
      const o = next.overrides.find(x => x.id === change.id);
      if (!o) return direction;
      next.overrides = next.overrides.filter(x => x !== o); said = `Removed the override for ${o.target.name ?? o.target.id}.`; break;
    }
    case 'add_constraint': {
      const c = change.constraint;
      if (!CONSTRAINT_KINDS.includes(c.kind)) throw new Error('Choose what to lock: position, scale, pose, identity, silhouette, region, layer, detail or relationship.');
      const description = String(c.description ?? '').trim().slice(0, 300);
      if (!description) throw new Error('Describe what is locked.');
      const enforcement = c.enforcement ?? enforcementOf(c.kind);
      next.constraints.push({ id: c.id || newId('constraint'), kind: c.kind, target: cleanTarget(c.target), description, enforcement,
        ...(c.protected_area ? { protected_area: c.protected_area } : {}), ...(c.requirement ? { requirement: c.requirement } : {}),
        note: c.note ?? enforcementNote(enforcement), source: c.source ?? 'panel', ...(c.message_id ? { message_id: c.message_id } : {}), revision: next.revision + 1 });
      said = `Locked ${c.kind}: ${description}.`; break;
    }
    case 'remove_constraint': {
      const c = next.constraints.find(x => x.id === change.id);
      if (!c) return direction;
      next.constraints = next.constraints.filter(x => x !== c); said = `Unlocked ${c.kind}: ${c.description}.`; break;
    }
    default: throw new Error('Unknown creative direction change.');
  }
  next.revision = direction.revision + 1;
  next.history = [...next.history, { revision: next.revision, at, change: said, by, ...(message_id ? { message_id } : {}) }].slice(-HISTORY_LIMIT);
  return next;
}

function describeValues(values: Partial<Values>): string {
  return ASPECTS.filter(a => values[a] !== undefined).map(a => `${ASPECT_LABELS[a].toLowerCase()} ${BAND_LABELS[band(values[a]!)].toLowerCase()}`).join(', ');
}

/** The values for one target after inheritance: global, then each parent group's override, then the target's own.
 * No target: the global values. */
export function effectiveValues(direction: Direction, target?: Pick<Target, 'id'> & { kind?: TargetKind; parents?: string[] } | null): Values {
  const values = { ...direction.values };
  if (!target) return values;
  for (const id of [...(target.parents ?? []), target.id]) {
    const o = direction.overrides.find(x => x.target.id === id && (id !== target.id || !target.kind || x.target.kind === target.kind));
    if (o) Object.assign(values, o.values);
  }
  return values;
}
export function effective(direction: Direction, target?: Parameters<typeof effectiveValues>[1]): Bands {
  return bandsOf(effectiveValues(direction, target));
}

// The summary groups aspects by band: "Preserve the composition, poses and subject; adapt the setting, palette and light;
// …" (the brief's example). Strict and preserve read as "keep", adapt as "adapt", the two free bands as "reinterpret" and
// "reinvent". Brushwork and detail have their own words, as the artist hears them.
const NOUNS: Readonly<Record<Aspect, string>> = {
  composition: 'the composition', pose: 'the poses', identity: 'the subjects\' identity', silhouette: 'the major forms',
  environment: 'the setting', palette: 'the palette', lighting: 'the lighting', brushwork: 'the brushwork', detail: 'the detail',
};
const VERBS: Readonly<Record<Band, string>> = {
  strict: 'keep exactly', preserve: 'preserve', adapt: 'adapt', reinterpret: 'freely reinterpret', reinvent: 'reinvent',
};
function list(items: string[]): string {
  return items.length <= 1 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items.at(-1);
}
/** One sentence for the panel and every prompt (D7). */
export function summary(values: Values): string {
  const b = bandsOf(values), parts: string[] = [];
  for (const level of ['strict', 'preserve', 'adapt', 'reinterpret', 'reinvent'] as Band[]) {
    const aspects = ASPECTS.filter(a => b[a] === level && !(a === 'brushwork' && rank(level) <= 1) && !(a === 'detail' && rank(level) <= 2));
    if (aspects.length) parts.push(`${VERBS[level]} ${list(aspects.map(a => NOUNS[a]))}`);
  }
  if (rank(b.detail) <= 2) parts.push(b.detail === 'adapt' ? 'keep the detail that matters and drop the noise' : b.detail === 'reinterpret' ? 'simplify the detail freely' : 'invent the detail');
  if (rank(b.brushwork) <= 1) parts.push(b.brushwork === 'reinterpret' ? 'paint in an own hand' : 'invent original brushwork');
  const sentence = parts.join('; ');
  return sentence.charAt(0).toUpperCase() + sentence.slice(1) + '.';
}

/** The direction's lines for a prompt: the summary, the bands, the locks and the overrides that apply to the target. */
export function directionContext(direction: Direction, target?: Parameters<typeof effectiveValues>[1]): string {
  const values = effectiveValues(direction, target), bands = bandsOf(values);
  const lines = [`CREATIVE DIRECTION (revision ${direction.revision}, the artist's setting): ${summary(values)}`,
    'Bands: ' + ASPECTS.map(a => `${ASPECT_LABELS[a].toLowerCase()} ${BAND_LABELS[bands[a]].toLowerCase()}`).join('; ') + '.',
    'Closely preserve and Strict aspects follow the reference; Adapt keeps what is recognisable and may improve it; Freely reinterpret and Reinvent are yours to develop, coherently with the rest of the painting. The artist\'s latest explicit request wins over these settings.'];
  for (const c of direction.constraints) lines.push(`LOCKED (${c.kind}, ${c.enforcement}): ${c.description}`);
  for (const o of direction.overrides) if (!target || o.target.id === target.id || target.parents?.includes(o.target.id))
    lines.push(`Override for ${o.target.name ?? o.target.id}: ${describeValues(o.values)}.`);
  return lines.join('\n');
}

// A plan check about an open aspect cannot ask for the reference's look (D11): "colours match the reference" with palette
// freely reinterpreted would turn the artist's freedom into a failure. The planner tags each check with its aspect;
// untagged checks are read by keywords.
export const ASPECT_WORDS: Readonly<Record<Aspect, RegExp>> = {
  composition: /\b(composition|placement|placed|position|framing|layout|arrangement|perspective)\b/i,
  pose: /\b(pose|poses|gesture|posture|stance)\b/i,
  identity: /\b(face|faces|identity|likeness|recognisable|recognizable|features)\b/i,
  silhouette: /\b(silhouette|silhouettes|outline|outlines|proportions?)\b/i,
  environment: /\b(architecture|building|buildings|environment|background|setting|terminal|street|sky|skies|scenery|landscape|roofs?)\b/i,
  palette: /\b(colou?rs?|palette|hues?|tints?)\b/i,
  lighting: /\b(light|lighting|shadows?|highlights?|illumination|atmosphere)\b/i,
  brushwork: /\b(brushwork|strokes?|brush marks?|rendering|technique|texture|loose(ly|r)?|expressive(ly)?|sketch(y|es)?|painterly)\b/i,
  detail: /\b(details?|detailed)\b/i,
};
const FIDELITY = /\b(match(es|ing)?|same\b[\w\s]{0,30}?\bas|identical|as in|like the|faithful(ly)?|exact(ly)?|copy|copied|reproduc\w*|follows?)\b.*\b(reference|goal|source|image|photo|picture)\b|\b(reference|goal)('s)?\b.*\b(colou?rs?|palette|lighting|strokes?|brushwork|detail)/i;
export type PlanCheck = { text: string; aspect?: Aspect | null };
/** Whether a plan check may stand under these bands, and why not. */
export function checkAllowed(check: PlanCheck, bands: Bands): { allowed: true } | { allowed: false; aspect: Aspect; reason: string } {
  const text = String(check.text ?? '');
  if (!FIDELITY.test(text)) return { allowed: true };
  const aspects = check.aspect && ASPECTS.includes(check.aspect) ? [check.aspect] : ASPECTS.filter(a => ASPECT_WORDS[a].test(text));
  const open = aspects.find(a => rank(bands[a]) <= 1);
  return open ? { allowed: false, aspect: open,
    reason: `"${text}" asks for the reference's ${ASPECT_LABELS[open].toLowerCase()}, which the artist left free (${BAND_LABELS[bands[open]].toLowerCase()}). State the outcome you intend instead.` }
    : { allowed: true };
}

/** A saved direction from a chat record, cleaned; null (legacy) when absent or unreadable. */
export function loadDirection(input: unknown): Direction | null {
  if (!input || typeof input !== 'object') return null;
  const d = input as Record<string, unknown>;
  try {
    const values = cleanValues(d.values), revision = Number.isInteger(d.revision) && (d.revision as number) > 0 ? d.revision as number : 1;
    const overrides = (Array.isArray(d.overrides) ? d.overrides : []).flatMap((o: Record<string, unknown>) => {
      try { return [{ id: String(o.id), target: cleanTarget(o.target), values: cleanPartial(o.values), source: o.source === 'chat' ? 'chat' as const : 'panel' as const,
        ...(o.message_id ? { message_id: String(o.message_id) } : {}), ...(o.note ? { note: String(o.note) } : {}), revision: Number(o.revision) || revision }]; }
      catch { return []; }
    });
    const constraints = (Array.isArray(d.constraints) ? d.constraints : []).flatMap((c: Record<string, unknown>) => {
      if (!CONSTRAINT_KINDS.includes(c.kind as ConstraintKind) || !c.description) return [];
      try {
        const enforcement = (['pixel', 'geometry', 'semantic'] as const).includes(c.enforcement as Enforcement) ? c.enforcement as Enforcement : enforcementOf(c.kind as ConstraintKind);
        return [{ id: String(c.id), kind: c.kind as ConstraintKind, target: cleanTarget(c.target), description: String(c.description), enforcement,
          ...(c.protected_area ? { protected_area: String(c.protected_area) } : {}), ...(c.requirement ? { requirement: String(c.requirement) } : {}),
          note: String(c.note ?? enforcementNote(enforcement)), source: c.source === 'chat' ? 'chat' as const : 'panel' as const,
          ...(c.message_id ? { message_id: String(c.message_id) } : {}), revision: Number(c.revision) || revision }];
      } catch { return []; }
    });
    const history = (Array.isArray(d.history) ? d.history : []).filter((h: Record<string, unknown>) => h && typeof h.change === 'string').slice(-HISTORY_LIMIT) as HistoryEntry[];
    return { version: 1, preset: String(d.preset ?? DEFAULT_PRESET), values, overrides, constraints, revision, history };
  } catch { return null; }
}

// The artist's presets file (state folder, creative-direction.json): their saved presets and the last one they chose,
// which a new chat starts with (design §6 question 1).
export type PresetStore = { version: 1; last?: string; custom: Preset[] };
export function loadPresetStore(input: unknown): PresetStore {
  const d = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const custom = (Array.isArray(d.custom) ? d.custom : []).flatMap((p: Record<string, unknown>) => {
    try { const name = String(p.name ?? '').trim().slice(0, 60); return name ? [{ id: String(p.id), name, values: cleanValues(p.values) }] : []; }
    catch { return []; }
  }).slice(0, 50);
  return { version: 1, ...(typeof d.last === 'string' ? { last: d.last } : {}), custom };
}
export function allPresets(store: PresetStore): Preset[] { return [...PRESETS, ...store.custom]; }
/** Save the values under a name: a builtin name is refused, an existing custom name is replaced. */
export function savePreset(store: PresetStore, name: string, values: Values): { store: PresetStore; preset: Preset } {
  const clean = String(name ?? '').trim().slice(0, 60);
  if (!clean) throw new Error('Name the preset.');
  if (PRESETS.some(p => p.name.toLowerCase() === clean.toLowerCase())) throw new Error('That name belongs to a built-in preset: choose another.');
  const existing = store.custom.find(p => p.name.toLowerCase() === clean.toLowerCase());
  const saved: Preset = { id: existing?.id ?? 'custom-' + clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + Date.now().toString(36),
    name: clean, values: cleanValues(values) };
  return { store: { ...store, last: saved.id, custom: [...store.custom.filter(p => p !== existing), saved] }, preset: saved };
}
export function removePreset(store: PresetStore, id: string): PresetStore {
  return { ...store, custom: store.custom.filter(p => p.id !== id), ...(store.last === id ? { last: DEFAULT_PRESET } : {}) };
}
/** The preset a new chat starts with: the last one chosen if it still exists, else Faithful with a spin. */
export function startingPreset(store: PresetStore): Preset {
  return allPresets(store).find(p => p.id === store.last) ?? builtinPreset(DEFAULT_PRESET)!;
}
