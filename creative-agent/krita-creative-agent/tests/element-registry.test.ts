// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Persistent Element Registry: which named elements were painted into which layer group, in which move.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerElement, findElement, removeElementsForMove, normalizeElementName, type ElementRecord } from '../src/element-registry.ts';

test('registerElement upserts by normalized name and preserves aliases', () => {
  let list = registerElement([], { name: 'Vintage convertible', group_id: 'g1', layer_ids: ['l1', 'l2', 'l3'], bounds: [0, 1600, 6000, 2900], move: 2 });
  list = registerElement(list, { name: 'the vintage convertible', aliases: ['car'], group_id: 'g2', layer_ids: ['l4'], bounds: [10, 1600, 5900, 2800], move: 4 });
  assert.equal(list.length, 1);
  assert.equal(findElement(list, 'car')?.group_id, 'g2');
  assert.equal(findElement(list, 'Vintage Convertible')?.move, 4);
});

test('removeElementsForMove drops entries painted in an undone move', () => {
  const list = [
    ...registerElement([], { name: 'Moonlit sky', group_id: 'g1', layer_ids: ['l1'], bounds: [0, 0, 6000, 1400], move: 1 }),
    ...registerElement([], { name: 'Arched bridge', group_id: 'g2', layer_ids: ['l2'], bounds: [1000, 1800, 2000, 600], move: 2 }),
  ];
  const kept = removeElementsForMove(list, 2);
  assert.equal(kept.length, 1);
  assert.equal(findElement(kept, 'Arched bridge'), null);
  assert.equal(findElement(kept, 'Moonlit sky')?.move, 1);
});

test('normalizeElementName drops leading articles, punctuation, case and extra whitespace', () => {
  assert.equal(normalizeElementName('The  Vintage   Convertible!'), 'vintage convertible');
  assert.equal(normalizeElementName('a red barn.'), 'red barn');
  assert.equal(normalizeElementName('An arched bridge'), 'arched bridge');
  assert.equal(normalizeElementName('  Moonlit-sky, '), 'moonlit sky');
  assert.equal(normalizeElementName('Theatre'), 'theatre', 'an article is only dropped as a whole first word');
});

test('findElement matches the normalized name, then an alias, and ignores articles and case', () => {
  const list = registerElement([], { name: 'The arched bridge', aliases: ['Stone Bridge'], group_id: 'g1', layer_ids: [], bounds: [0, 0, 1, 1], move: 1 });
  assert.equal(findElement(list, 'arched BRIDGE')?.name, 'The arched bridge');
  assert.equal(findElement(list, 'the stone bridge')?.name, 'The arched bridge');
  assert.equal(findElement(list, '   '), null, 'an empty query finds nothing');
  assert.equal(findElement(undefined, 'arched bridge'), null, 'no elements yet');
});

test('a one-word query finds an element only when exactly one record contains it as a whole word', () => {
  let list = registerElement([], { name: 'Brick chimney', group_id: 'g1', layer_ids: [], bounds: [0, 0, 1, 1], move: 1 });
  list = registerElement(list, { name: 'Chimney smoke', group_id: 'g2', layer_ids: [], bounds: [0, 0, 1, 1], move: 2 });
  assert.equal(findElement(list, 'chimney'), null, 'ambiguous: two records contain the word');
  assert.equal(findElement(list, 'brick')?.group_id, 'g1', 'unique whole-word containment');
  assert.equal(findElement(list, 'chim'), null, 'a part of a word is not a match');
});

test('registerElement and removeElementsForMove never mutate their inputs', () => {
  const base = registerElement([], { name: 'Moonlit sky', aliases: ['sky'], group_id: 'g1', layer_ids: ['l1'], bounds: [0, 0, 6000, 1400], move: 1 });
  const snapshot = structuredClone(base);
  const frozen: ElementRecord[] = Object.freeze([...base]) as ElementRecord[];

  const added = registerElement(frozen, { name: 'Arched bridge', group_id: 'g2', layer_ids: ['l2'], bounds: [1000, 1800, 2000, 600], move: 2, updated_at: '2026-12-10T00:00:00.000Z' });
  const replaced = registerElement(frozen, { name: 'moonlit sky', aliases: ['dusk'], group_id: 'g3', layer_ids: ['l9'], bounds: [0, 0, 6000, 1000], move: 3 });
  const removed = removeElementsForMove(frozen, 1);

  assert.deepEqual(base, snapshot, 'the input records are unchanged');
  assert.equal(frozen.length, 1);
  assert.notEqual(added, frozen);
  assert.notEqual(replaced, frozen);
  assert.equal(added.length, 2);
  assert.equal(replaced[0]?.group_id, 'g3');
  assert.deepEqual(replaced[0]?.aliases.sort(), ['dusk', 'sky']);
  assert.equal(removed.length, 0);
});
