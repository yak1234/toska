// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The reference policy (reference-policy.ts, openspec creative-direction D3, D4, D16): roles from purposes, the one goal
// test, when the painting reconstructs its reference, what goal likeness compares (with goal-likeness.ts applyChannels:
// a recolour of the goal reads unchanged with palette free and worse with palette strict), the brushwork and texture gates
// and the reference-flaw guidance. Pure functions: nothing is written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rolesOf, isPictureReference, reconstructionDefault, likenessChannels, brushworkCompared, textureCompared, flawGuidance, moveBands, PURPOSES } from '../src/reference-policy.ts';
import { builtinPreset, createDirection, applyChange, bandsOf, type Values } from '../src/creative-direction.ts';
import { applyChannels, measure, clearlyWorse, type Grid } from '../src/goal-likeness.ts';

const direction = (id: string, values?: Partial<Values>) => {
  const d = createDirection(builtinPreset(id)!, '2026-12-14T00:00:00.000Z');
  return values ? applyChange(d, { type: 'values', values }) : d;
};
const goal = { id: 'g', role: 'reference', purpose: 'general' };

test('roles come from the purpose; a composition reference is an exact target only in chats without a direction', () => {
  assert.deepEqual(rolesOf({ purpose: 'general' }), ['exact_target']);
  assert.deepEqual(rolesOf({ purpose: 'general' }, { legacy: false }), ['exact_target'], 'D4: a plain reference is reconstructed in every chat');
  assert.deepEqual(rolesOf({ purpose: 'composition' }), ['composition', 'exact_target']);
  assert.deepEqual(rolesOf({ purpose: 'composition' }, { legacy: false }), ['composition']);
  assert.deepEqual(rolesOf({ purpose: 'likeness' }), ['character']);
  assert.deepEqual(rolesOf({ role: 'asset', purpose: 'general' }), ['asset']);
  assert.deepEqual(rolesOf({ purpose: 'lighting' }), ['lighting']);
  assert.deepEqual(rolesOf({ purpose: 'general', roles: ['pose', 'character', 'nonsense', 'pose'] }), ['pose', 'character']);
  assert.deepEqual(rolesOf({ purpose: 'fitted' }), []);
  assert.deepEqual(rolesOf({ source: 'folder', role: 'reference', purpose: 'composition' }, { legacy: false }), ['composition', 'exact_target'], 'a folder\u2019s goal image is its target');
  assert.ok(PURPOSES.includes('exact_target') && PURPOSES.includes('inspiration'));
});

test('the one goal test: pictures are exact targets, compositions and starting images, never parts, assets or aspects', () => {
  for (const purpose of ['general', 'composition', 'exact_target', 'starting_image']) assert.ok(isPictureReference({ purpose }), purpose);
  for (const purpose of ['likeness', 'palette', 'material', 'pose', 'lighting', 'inspiration', 'fitted']) assert.ok(!isPictureReference({ purpose }), purpose);
  assert.ok(!isPictureReference({ purpose: 'general', part_kind: 'part' }));
  assert.ok(!isPictureReference({ purpose: 'general', role: 'asset' }));
  assert.ok(!isPictureReference({ purpose: 'general', role: 'underpainting' }));
  assert.ok(isPictureReference({ purpose: 'palette', roles: ['starting_image'] }), 'the artist\'s own roles win');
});

test('reconstruction: every goal without a direction; with one, exact targets, faithful directions, and plain references while composition and palette are held', () => {
  assert.equal(reconstructionDefault({ references: [goal] }), true, 'legacy');
  assert.equal(reconstructionDefault({ references: [{ purpose: 'palette' }] }), false, 'no picture');
  assert.equal(reconstructionDefault({ references: [goal], creative_direction: direction('faithful') }), true, 'Faithful reconstruction');
  assert.equal(reconstructionDefault({ references: [goal], creative_direction: direction('faithful_spin') }), true, 'Faithful with a spin keeps the composition and adapts the palette: the transfer lays them');
  assert.equal(reconstructionDefault({ references: [goal], creative_direction: direction('creative_studio') }), false, 'palette freely reinterpreted: no transfer of its colours');
  assert.equal(reconstructionDefault({ references: [goal], creative_direction: direction('free') }), false, 'composition free');
  assert.equal(reconstructionDefault({ references: [{ ...goal, purpose: 'composition' }], creative_direction: direction('creative_studio') }), false,
    'a composition reference never becomes an exact target by itself (brief §7)');
  assert.equal(reconstructionDefault({ references: [{ ...goal, purpose: 'exact_target' }], creative_direction: direction('free') }), true, 'an exact target is reconstructed');
  assert.equal(reconstructionDefault({ references: [{ ...goal, roles: ['exact_target'] }], creative_direction: direction('free') }), true);
  assert.equal(reconstructionDefault(null), false);
});

test('likeness compares what the direction keeps', () => {
  assert.deepEqual(likenessChannels(null), { mode: 'full' });
  assert.equal(likenessChannels(bandsOf(builtinPreset('faithful')!.values)).mode, 'full');
  assert.equal(likenessChannels(bandsOf(builtinPreset('faithful_spin')!.values)).mode, 'full', 'palette and light are Adapt: still compared');
  assert.equal(likenessChannels(bandsOf(builtinPreset('creative_studio')!.values)).mode, 'lightness', 'palette freely reinterpreted');
  assert.equal(likenessChannels(bandsOf({ ...builtinPreset('creative_studio')!.values, lighting: 30 })).mode, 'masses');
  assert.equal(likenessChannels(bandsOf(builtinPreset('free')!.values)).mode, 'measure', 'composition free: measured, never enforced');
});

// A goal grid with a warm left half, and the same picture recoloured blue at the same lightness.
const SIDE = 16;
const grid = (cell: (x: number, y: number) => [number, number, number]): Grid => {
  const lab = new Float32Array(SIDE * SIDE * 3);
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) lab.set(cell(x, y), (y * SIDE + x) * 3);
  return { width: SIDE, height: SIDE, lab };
};
const goalGrid = grid(x => x < 8 ? [60, 40, 50] : [30, 0, 0]);
const recoloured = grid(x => x < 8 ? [60, -10, -50] : [30, 0, 0]);
const darkened = grid(x => x < 8 ? [20, 40, 50] : [30, 0, 0]);
const target = [0, 0, 160, 160];

test('a recolour of the goal reads unchanged with palette free and worse with palette strict', () => {
  assert.ok(clearlyWorse(measure(...applyChannels('full', goalGrid, goalGrid, recoloured), target)), 'full: the recolour is worse');
  const free = measure(...applyChannels('lightness', goalGrid, goalGrid, recoloured), target);
  assert.equal(free.whole.change, 0); assert.ok(!clearlyWorse(free));
  assert.ok(clearlyWorse(measure(...applyChannels('lightness', goalGrid, goalGrid, darkened), target)), 'lightness still counts');
  const coarse = applyChannels('masses', goalGrid, goalGrid, darkened);
  assert.equal(coarse[0].width, 4); assert.ok(clearlyWorse(measure(...coarse, target)), 'a mass made much darker still counts');
  assert.deepEqual(applyChannels(undefined, goalGrid, goalGrid, recoloured), [goalGrid, goalGrid, recoloured]);
});

test('brushwork and texture comparisons follow the bands; flaws are guided away except under Strict detail', () => {
  assert.ok(brushworkCompared(null) && textureCompared(null));
  const spin = bandsOf(builtinPreset('faithful_spin')!.values);
  assert.equal(brushworkCompared(spin), false); assert.equal(textureCompared(spin), true);
  assert.equal(flawGuidance(null), null, 'legacy prompts unchanged');
  assert.match(flawGuidance(spin)!, /AI-image glitches/);
  assert.equal(flawGuidance(bandsOf({ ...builtinPreset('faithful')!.values, detail: 100 })), null);
});

test('a move\'s bands are its element\'s, overrides inherited', () => {
  let d = direction('faithful_spin');
  d = applyChange(d, { type: 'add_override', target: { kind: 'element', id: 'snow' }, values: { brushwork: 5, palette: 10 } });
  assert.equal(moveBands(null), null);
  assert.equal(moveBands(d)!.palette, 'adapt');
  assert.equal(moveBands(d, { id: 'snow' })!.palette, 'reinvent');
  assert.equal(likenessChannels(moveBands(d, { id: 'snow' })).mode, 'lightness');
});
