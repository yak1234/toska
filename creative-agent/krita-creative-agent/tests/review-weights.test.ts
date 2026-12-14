// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Reviewer priorities (review-weights.ts, creative-direction D10). Pure functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewWeights, fidelityAspects, reviewDirection } from '../src/review-weights.ts';
import { builtinPreset, createDirection } from '../src/creative-direction.ts';

const values = (id: string) => builtinPreset(id)!.values;

test('Creative studio gets the brief’s starting weights; faithful leans to fidelity, free to contribution; each sums to 100', () => {
  assert.deepEqual(reviewWeights(values('creative_studio')), { artistic_intent: 30, composition_geometry: 20, brushwork_quality: 15, visual_cohesion: 15, creative_contribution: 15, reference_fidelity: 5 });
  const faithful = reviewWeights(values('faithful')), free = reviewWeights(values('free'));
  assert.ok(faithful.reference_fidelity > 30 && faithful.creative_contribution === 0);
  assert.ok(free.reference_fidelity === 0 && free.creative_contribution === 20);
  for (const w of [faithful, free, reviewWeights(values('faithful_spin'))]) assert.equal(Object.values(w).reduce((a, b) => a + b, 0), 100);
});

test('fidelity is asked only for aspects at Adapt or above, and mandatory items lead the review section', () => {
  assert.deepEqual(fidelityAspects(values('free')), []);
  assert.ok(fidelityAspects(values('creative_studio')).includes('composition'));
  assert.ok(!fidelityAspects(values('creative_studio')).includes('brushwork'));
  assert.equal(reviewDirection(null), undefined);
  const section = reviewDirection(createDirection('creative_studio', { at: '2026-12-14T00:00:00Z' }), { requirements: ['The bride wears red'], asks: ['a', 'b', 'c', 'Make the snow heavier'] })!;
  assert.deepEqual(section.mandatory, ['The bride wears red', 'b', 'c', 'Make the snow heavier']);
  assert.match(section.rule, /one that fails makes the review incomplete/);
});
