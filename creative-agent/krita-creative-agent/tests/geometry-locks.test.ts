// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Geometry locks against the element registry (geometry-locks.ts, creative-direction 4.2). Pure functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { geometryViolations } from '../src/geometry-locks.ts';

const locks = [{ kind: 'position', target: { id: 'e1', name: 'The protagonist' }, description: 'Keep her where she is' },
  { kind: 'scale', target: { id: 'car' }, description: 'Same size' }, { kind: 'pose', target: { id: 'e1', name: 'The protagonist' }, description: 'pose' }];

test('a locked position breaks when the element moves beyond the tolerance; small shifts do not', () => {
  assert.deepEqual(geometryViolations(locks, 'protagonist', [100, 100, 200, 400], [105, 102, 200, 400]), []);
  const moved = geometryViolations(locks, 'the Protagonist', [100, 100, 200, 400], [180, 100, 200, 400]);
  assert.equal(moved.length, 1); assert.match(moved[0], /moved \(80, 0 px\).*Keep her where she is/);
});

test('a locked scale breaks when the area changes by more than 15%; unlocked elements and missing boxes never break', () => {
  assert.match(geometryViolations(locks, 'car', [0, 0, 100, 100], [0, 0, 130, 130])[0], /changed size/);
  assert.deepEqual(geometryViolations(locks, 'car', [0, 0, 100, 100], [0, 0, 105, 105]), []);
  assert.deepEqual(geometryViolations(locks, 'tree', [0, 0, 100, 100], [500, 0, 300, 300]), []);
  assert.deepEqual(geometryViolations(locks, 'car', null, [0, 0, 1, 1]), []);
  assert.deepEqual(geometryViolations(undefined, 'car', [0, 0, 1, 1], [9, 9, 9, 9]), []);
});
