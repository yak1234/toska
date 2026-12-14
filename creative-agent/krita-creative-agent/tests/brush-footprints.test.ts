import { minimumBrushSize, brushFootprint } from '../src/brush-footprints.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { measure, requireDev } from '../scripts/brush-footprints.ts';

test('the probe rejects stable, nonempty, occupied or unavailable bridges', () => {
  const state = { settings_folder: 'ToskaDev', bridge_port: 5680, has_canvas: false };
  const chat = { session_active: false, native_paths: true };
  requireDev(state, chat);
  for (const patch of [{settings_folder:'KritaAgent'}, {bridge_port:5679}, {has_canvas:true}])
    assert.throws(() => requireDev({...state, ...patch}, chat));
  assert.throws(() => requireDev(state, {...chat, session_active:true}));
  assert.throws(() => requireDev(state, {}));
});

test('footprint spans the gap, counts actual ink and detects separate bristles', () => {
  const data = Buffer.alloc(4 * 7 * 4, 255);
  for (const y of [2,4]) for (let x = 0; x < 3; x++) data.fill(0, (4*y+x)*4, (4*y+x)*4+3);
  assert.deepEqual(measure({width:4, height:7, data}, 0, 0, 4, 7),
    { span:2.25, ink:1.5, continuity:0.75, split:0.75 });
  assert.deepEqual(measure({width:4, height:7, data}, 3, 0, 1, 7),
    { span:0, ink:0, continuity:0, split:0 });
});

test('minimum is the first tested size with a consistent mark at the nearest pen settings', () => {
  assert.equal(minimumBrushSize('f) Bristles-1 Details'), 24);
  // A streak at 10px disappears at 12px before returning at 16px.
  assert.equal(minimumBrushSize('f) Bristles-2 Flat Rough', 0.69, 0.55), 16);
  assert.equal(minimumBrushSize('f) Bristles-2 Flat Rough', 1, 1), 10);
  assert.equal(minimumBrushSize('b) Basic-5 Size'), 4);
  assert.equal(minimumBrushSize('b) Basic-5 Size', 0.35, 0), 24);
  assert.equal(minimumBrushSize('b) Basic-5 Size Opacity'), null);
});

test('nearest measured footprint reports actual settings and preserves distinct speeds', () => {
  const sample = brushFootprint('b) Basic-5 Size', 33, 0.68, 0.85);
  assert.equal(sample?.size,32);
  assert.equal(sample?.pressure,0.7);
  assert.equal(sample?.speed,1);
  assert.equal(sample?.span,16);
  assert.equal(brushFootprint('unknown',4),null);
});
