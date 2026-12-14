// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Technical vs artistic findings (check-policy.ts, creative-direction D8): which ones undo a call under the bands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { kindOf, undoable } from '../src/check-policy.ts';
import { QUESTIONS } from '../src/visual-checks.ts';
import { bandsOf, builtinPreset } from '../src/creative-direction.ts';

const bands = (id: string) => bandsOf(builtinPreset(id)!.values);

test('every failure type has a kind; a named covered feature is technical, an unnamed one artistic', () => {
  for (const [id, f] of Object.entries(QUESTIONS.pass.failures)) assert.ok(['technical', 'artistic'].includes((f as { kind?: string }).kind ?? ''), id);
  assert.equal(kindOf({ type: 'splice' }), 'technical');
  assert.equal(kindOf({ type: 'flat_block' }), 'technical', 'a pasted block is damage under every direction');
  assert.equal(kindOf({ type: 'hard_graphic' }), 'artistic');
  assert.equal(kindOf({ type: 'texture_over_forms' }), 'artistic');
  assert.equal(kindOf({ type: 'covered_feature', feature: 'Moon' }), 'technical');
  assert.equal(kindOf({ type: 'covered_feature' }), 'artistic');
});

test('technical findings always undo; artistic ones only on held aspects or without a direction', () => {
  assert.ok(undoable({ type: 'hard_graphic' }, null), 'no direction: as before');
  assert.ok(undoable({ type: 'flat_block' }, bands('free')), 'a pasted block always undoes');
  assert.ok(undoable({ type: 'duplicate' }, bands('free')));
  assert.ok(undoable({ type: 'covered_feature', feature: 'Moon' }, bands('free')));
  assert.ok(undoable({ type: 'hard_graphic' }, bands('faithful')), 'Faithful reconstruction keeps undoing a graphic look');
  assert.ok(!undoable({ type: 'stripes' }, bands('faithful_spin')), 'brushwork freely reinterpreted: advice');
  assert.ok(!undoable({ type: 'hard_graphic' }, bands('creative_studio')));
  assert.ok(!undoable({ type: 'covered_feature' }, bands('free')));
});

test('a copied reference flaw undoes, except when detail is Strict', () => {
  assert.ok(undoable({ type: 'reference_flaw' }, bands('free')));
  const strict = { ...bands('faithful'), detail: 'strict' as const };
  assert.ok(!undoable({ type: 'reference_flaw' }, strict));
});
