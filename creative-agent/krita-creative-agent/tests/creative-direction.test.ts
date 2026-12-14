// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Creative direction (creative-direction.ts): bands, presets, changes with a base revision, overrides and inheritance,
// constraints and their enforcement, the summary, plan checks, loading saved records and the artist's presets file.
// Pure functions: nothing is written to disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASPECTS, PRESETS, DEFAULT_PRESET, band, atLeast, builtinPreset, createDirection, applyChange, effective, effectiveValues,
  summary, checkAllowed, loadDirection, loadPresetStore, savePreset, removePreset, startingPreset, matchesPreset,
  enforcementOf, enforcementNote, StaleRevisionError, directionContext, bandsOf, type Values,
} from '../src/creative-direction.ts';

const AT = '2026-12-14T00:00:00.000Z';
const preset = (id: string) => builtinPreset(id)!;

test('bands follow the brief\'s ranges at every boundary', () => {
  const cases: [number, string][] = [[0, 'reinvent'], [25, 'reinvent'], [26, 'reinterpret'], [50, 'reinterpret'], [51, 'adapt'],
    [75, 'adapt'], [76, 'preserve'], [95, 'preserve'], [96, 'strict'], [100, 'strict']];
  for (const [value, expected] of cases) assert.equal(band(value), expected, String(value));
  assert.ok(atLeast('preserve', 'adapt')); assert.ok(!atLeast('reinterpret', 'adapt'));
});

test('the presets carry the brief\'s values, and Faithful with a spin is the default between faithful and creative studio', () => {
  assert.deepEqual(PRESETS.map(p => p.id), ['faithful', 'faithful_spin', 'creative_studio', 'free']);
  assert.equal(DEFAULT_PRESET, 'faithful_spin');
  assert.deepEqual(preset('creative_studio').values, { composition: 90, pose: 85, identity: 65, silhouette: 85, environment: 80, palette: 50, lighting: 75, brushwork: 25, detail: 50 });
  assert.deepEqual(preset('faithful').values, { composition: 100, pose: 100, identity: 95, silhouette: 95, environment: 95, palette: 95, lighting: 95, brushwork: 90, detail: 95 });
  const spin = bandsOf(preset('faithful_spin').values);
  assert.deepEqual(spin, { composition: 'preserve', pose: 'preserve', identity: 'preserve', silhouette: 'preserve', environment: 'adapt',
    palette: 'adapt', lighting: 'adapt', brushwork: 'reinterpret', detail: 'adapt' });
  for (const p of PRESETS) for (const a of ASPECTS) assert.ok(p.values[a] >= 0 && p.values[a] <= 100);
});

test('a new direction starts at revision 1 with the chosen preset, and a change moves the revision on', () => {
  const d = createDirection(undefined, AT);
  assert.equal(d.preset, 'faithful_spin'); assert.equal(d.revision, 1); assert.ok(matchesPreset(d));
  const moved = applyChange(d, { type: 'values', values: { palette: 20 } }, { base: 1, at: AT });
  assert.equal(moved.revision, 2); assert.equal(moved.values.palette, 20); assert.equal(d.values.palette, 65, 'the old direction is unchanged');
  assert.ok(!matchesPreset(moved));
  assert.match(moved.history.at(-1)!.change, /Palette 65 → 20 \(Reinvent\)/);
});

test('a stale base revision is refused, and a no-op change keeps the revision', () => {
  const d = applyChange(createDirection(undefined, AT), { type: 'values', values: { lighting: 30 } }, { base: 1, at: AT });
  assert.throws(() => applyChange(d, { type: 'values', values: { lighting: 40 } }, { base: 1 }), (e: unknown) => e instanceof StaleRevisionError && e.current === 2);
  assert.equal(applyChange(d, { type: 'values', values: { lighting: 30 } }, { base: 2 }), d);
});

test('values are cleaned: rounded, range-checked and unknown aspects refused', () => {
  const d = createDirection(undefined, AT);
  assert.equal(applyChange(d, { type: 'values', values: { detail: 42.6 } }).values.detail, 43);
  assert.throws(() => applyChange(d, { type: 'values', values: { detail: 101 } }), /Details needs a value from 0 to 100/);
  assert.throws(() => applyChange(d, { type: 'values', values: { colour: 3 } as unknown as Partial<Values> }), /Unknown creative direction aspect/);
});

test('choosing a preset and resetting replace all nine values', () => {
  const d = applyChange(createDirection(undefined, AT), { type: 'preset', preset: preset('free') });
  assert.deepEqual(d.values, preset('free').values); assert.equal(d.preset, 'free');
  const edited = applyChange(d, { type: 'values', values: { composition: 90 } });
  const reset = applyChange(edited, { type: 'reset' });
  assert.deepEqual(reset.values, preset('free').values); assert.equal(reset.revision, 4);
});

test('overrides inherit the global values, group first, then the element', () => {
  let d = applyChange(createDirection(preset('creative_studio'), AT), { type: 'add_override', target: { kind: 'group', id: 'crowd', name: 'Background crowd' },
    values: { identity: 30, detail: 20, brushwork: 10 }, source: 'chat', message_id: 'm1' });
  d = applyChange(d, { type: 'add_override', target: { kind: 'element', id: 'woman', name: 'Woman in red', parents: ['crowd'] }, values: { identity: 90 } });
  const woman = effective(d, { kind: 'element', id: 'woman', parents: ['crowd'] });
  assert.equal(woman.identity, 'preserve', 'her own override wins');
  assert.equal(woman.detail, 'reinvent', 'the group\'s override is inherited');
  assert.equal(woman.composition, 'preserve', 'the global value is inherited');
  assert.equal(effective(d).identity, 'adapt', 'the global bands are unchanged');
  assert.equal(effectiveValues(d, { id: 'unknown' }).identity, 65);
  assert.equal(d.overrides[0].source, 'chat'); assert.equal(d.overrides[0].message_id, 'm1');
});

test('an override for the same target is merged, edited, and removed when emptied', () => {
  let d = applyChange(createDirection(undefined, AT), { type: 'add_override', target: { kind: 'element', id: 'tower' }, values: { silhouette: 100 } });
  d = applyChange(d, { type: 'add_override', target: { kind: 'element', id: 'tower' }, values: { detail: 98 } });
  assert.equal(d.overrides.length, 1); assert.deepEqual(d.overrides[0].values, { silhouette: 100, detail: 98 });
  const id = d.overrides[0].id;
  d = applyChange(d, { type: 'update_override', id, values: { silhouette: null } });
  assert.deepEqual(d.overrides[0].values, { detail: 98 });
  d = applyChange(d, { type: 'update_override', id, values: { detail: null } });
  assert.equal(d.overrides.length, 0);
  assert.throws(() => applyChange(d, { type: 'add_override', target: { kind: 'planet' as 'element', id: 'x' }, values: { detail: 1 } }), /Say what the override applies to/);
  assert.throws(() => applyChange(d, { type: 'add_override', target: { kind: 'element', id: 'x' }, values: {} }), /at least one aspect/);
});

test('constraints say how they are enforced, and a semantic lock is never called guaranteed', () => {
  assert.match(enforcementNote('pixel'), /approve the protected area/);
  assert.doesNotMatch(enforcementNote('geometry', true), /every operation/);
  assert.equal(enforcementOf('region'), 'pixel'); assert.equal(enforcementOf('position'), 'geometry'); assert.equal(enforcementOf('pose'), 'semantic');
  let d = applyChange(createDirection(undefined, AT), { type: 'add_constraint', constraint: { id: 'c1', kind: 'position', target: { kind: 'element', id: 'protagonist' },
    description: 'Keep the protagonist exactly where she is', source: 'chat', protected_area: 'area-1' } });
  d = applyChange(d, { type: 'add_constraint', constraint: { id: 'c2', kind: 'pose', target: { kind: 'element', id: 'protagonist' }, description: 'Her pose', source: 'chat' } });
  assert.equal(d.constraints[0].enforcement, 'geometry'); assert.match(d.constraints[0].note!, /protected area/);
  assert.equal(d.constraints[1].enforcement, 'semantic'); assert.doesNotMatch(d.constraints[1].note!, /^Guaranteed/); assert.match(d.constraints[1].note!, /not guaranteed/);
  d = applyChange(d, { type: 'remove_constraint', id: 'c1' });
  assert.deepEqual(d.constraints.map(c => c.id), ['c2']);
  assert.throws(() => applyChange(d, { type: 'add_constraint', constraint: { id: 'c3', kind: 'pose', target: { kind: 'element', id: 'x' }, description: ' ', source: 'panel' } }), /Describe what is locked/);
});

test('the summary reads like the brief\'s example', () => {
  assert.equal(summary(preset('creative_studio').values),
    'Preserve the composition, the poses, the major forms and the setting; adapt the subjects\' identity and the lighting; freely reinterpret the palette; simplify the detail freely; invent original brushwork.');
  assert.equal(summary(preset('faithful_spin').values),
    'Preserve the composition, the poses, the subjects\' identity and the major forms; adapt the setting, the palette and the lighting; keep the detail that matters and drop the noise; paint in an own hand.');
  assert.match(summary(preset('faithful').values), /^Keep exactly the composition and the poses; preserve .*the brushwork and the detail\.$/);
});

test('the prompt context carries the revision, the bands, the locks and the target\'s overrides', () => {
  let d = applyChange(createDirection(undefined, AT), { type: 'add_override', target: { kind: 'element', id: 'snow', name: 'Snow' }, values: { brushwork: 5 } });
  d = applyChange(d, { type: 'add_constraint', constraint: { id: 'c', kind: 'region', target: { kind: 'region', id: 'r' }, description: 'The sign', source: 'panel' } });
  const text = directionContext(d, { id: 'snow', kind: 'element' });
  assert.match(text, /revision 3/); assert.match(text, /brushwork reinvent/); assert.match(text, /LOCKED \(region, pixel\): The sign/);
  assert.match(text, /Override for Snow/);
  assert.doesNotMatch(directionContext(d, { id: 'tower', kind: 'element' }), /Override for Snow/);
});

test('a plan check that asks for the reference\'s look on an open aspect is refused', () => {
  const bands = bandsOf(preset('creative_studio').values);
  assert.equal(checkAllowed({ text: 'The colours match the reference' }, bands).allowed, false);
  assert.equal(checkAllowed({ text: 'Brushwork follows the reference strokes' }, bands).allowed, false);
  assert.equal(checkAllowed({ text: 'The figures sit where they are in the reference', aspect: 'composition' }, bands).allowed, true, 'composition is preserved');
  assert.equal(checkAllowed({ text: 'Warm evening light falls across the terminal' }, bands).allowed, true, 'an outcome, not fidelity');
  assert.equal(checkAllowed({ text: 'The colours match the reference' }, bandsOf(preset('faithful').values)).allowed, true);
  const refused = checkAllowed({ text: 'Same palette as the reference image', aspect: 'palette' }, bands);
  assert.ok(!refused.allowed && refused.aspect === 'palette' && /left free/.test(refused.reason));
});

test('a saved direction loads cleaned, and anything unreadable is legacy (null)', () => {
  let d = applyChange(createDirection(undefined, AT), { type: 'add_override', target: { kind: 'element', id: 'a' }, values: { detail: 10 } });
  d = applyChange(d, { type: 'add_constraint', constraint: { id: 'k', kind: 'layer', target: { kind: 'layer', id: 'L' }, description: 'Ink layer', source: 'panel' } });
  const round = loadDirection(JSON.parse(JSON.stringify(d)));
  assert.deepEqual(round, d);
  assert.equal(loadDirection(undefined), null); assert.equal(loadDirection({ values: { palette: 400 } }), null);
  const partial = loadDirection({ values: preset('free').values, overrides: [{ id: 'bad', target: { kind: 'nope', id: 'x' }, values: {} }], constraints: [{ kind: 'pose' }] });
  assert.ok(partial); assert.equal(partial!.overrides.length, 0); assert.equal(partial!.constraints.length, 0); assert.equal(partial!.revision, 1);
});

test('the artist\'s presets: save, replace by name, refuse builtin names, remember the last, start from it', () => {
  let store = loadPresetStore(undefined);
  assert.equal(startingPreset(store).id, 'faithful_spin');
  const values = { ...preset('creative_studio').values, palette: 70 };
  const first = savePreset(store, 'Airport mood', values); store = first.store;
  assert.equal(startingPreset(store).name, 'Airport mood');
  const second = savePreset(store, 'airport MOOD', { ...values, detail: 10 });
  assert.equal(second.store.custom.length, 1); assert.equal(second.preset.id, first.preset.id); assert.equal(second.store.custom[0].values.detail, 10);
  assert.throws(() => savePreset(store, 'Creative studio', values), /built-in preset/);
  assert.throws(() => savePreset(store, '  ', values), /Name the preset/);
  store = removePreset(second.store, first.preset.id);
  assert.equal(store.custom.length, 0); assert.equal(startingPreset(store).id, 'faithful_spin');
  assert.deepEqual(loadPresetStore({ custom: [{ id: 'x', name: 'Broken', values: { palette: 3 } }], last: 'x' }).custom, []);
});
