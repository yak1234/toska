// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Pass provenance (provenance.ts, creative-direction D13): derived from the tool and its arguments. Pure functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { provenanceOf, provenanceLine } from '../src/provenance.ts';

test('each painting tool has its provenance, from its name and arguments', () => {
  assert.deepEqual(provenanceOf('paint_from_reference', {}), ['transfer']);
  assert.deepEqual(provenanceOf('repaint_from_asset', { reference_id: 'a' }), ['transfer']);
  assert.deepEqual(provenanceOf('paint_pass', {}), ['authored']);
  assert.deepEqual(provenanceOf('adjust_layer', {}), ['filter']);
  assert.deepEqual(provenanceOf('make_brush', { material: 'oil' }), ['generated_brush']);
  assert.deepEqual(provenanceOf('make_brush', { material: 'stone', reference_id: 'tower', crop: { x: 0 } }), ['reference_derived_brush']);
  assert.deepEqual(provenanceOf('stamp_material', {}), ['authored']);
  assert.deepEqual(provenanceOf('observe_canvas', {}), []);
});

test('a paint_batch gives its actions’ provenances once each, and the report line counts them', () => {
  assert.deepEqual(provenanceOf('paint_batch', { actions: [{ tool: 'paint_pass' }, { tool: 'fill_region' }, { tool: 'paint_accents' }, { tool: 'nope' }] }), ['authored', 'transfer']);
  assert.deepEqual(provenanceOf('paint_batch', {}), []);
  assert.equal(provenanceLine({ authored: 6, transfer: 2, filter: 0 }), 'transfer 2, authored 6');
  assert.equal(provenanceLine(null), '');
});
