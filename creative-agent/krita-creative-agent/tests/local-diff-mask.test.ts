// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The local-crop edit's mask (local-diff-mask.ts): filled, grown, kept to the box or mark, feathered, placed on the canvas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalDiffMask, fillEnclosed, maskOnCanvas } from '../src/local-diff-mask.ts';
import type { Rect, Rgba } from '../src/canvas-reference.ts';

const flat = (width: number, height: number, value = 120): Rgba => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([value, value, value, 255], i);
  return { width, height, data };
};
const paint = (image: Rgba, [x, y, w, h]: Rect, thick = 0): Rgba => {
  const data = image.data.slice();
  for (let j = y; j < Math.min(image.height, y + h); j++) for (let i = x; i < Math.min(image.width, x + w); i++) {
    if (thick && i >= x + thick && i < x + w - thick && j >= y + thick && j < y + h - thick) continue;
    data.set([220, 30, 30, 255], (j * image.width + i) * 4);
  }
  return { ...image, data };
};

test('the diff mask fills holes, dilates past the change, and the whole_box toggle covers the rough box', () => {
  const before = flat(280, 180), box: Rect = [40, 40, 200, 100];
  const ring = paint(before, [80, 50, 80, 70], 6);                 // a hollow outline: its middle did not change
  const auto = buildLocalDiffMask(before, ring, box, 'auto_diff', null);
  assert.equal(auto.found, true);
  assert.equal(auto.data[(85) * 280 + 120]! >= 128, true, 'the enclosed middle is filled');
  assert.ok(auto.bounds![0] < 80 && auto.bounds![1] < 50, 'grown past the old and new silhouettes');
  for (let j = 0; j < 180; j++) for (let i = 0; i < 280; i++) {
    const inside = i >= 40 && i < 240 && j >= 40 && j < 140;
    if (!inside) assert.equal(auto.data[j * 280 + i], 0, `nothing outside the box at ${i},${j}`);
  }
  const whole = buildLocalDiffMask(before, ring, box, 'whole_box', null);
  assert.deepEqual(whole.bounds, box);
  assert.equal(whole.data[90 * 280 + 140], 255);
  assert.ok(whole.data[40 * 280 + 140]! < 128, 'feathered softly at the box edge');
  // A mark (0-1 of the crop) limits the mask instead of the box.
  const marked = buildLocalDiffMask(before, ring, box, 'whole_box', [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]]);
  assert.deepEqual(marked.bounds, [0, 0, 140, 90]);
  // Nothing changed: no diff found, the whole box stands in.
  const none = buildLocalDiffMask(before, before, box, 'auto_diff', null);
  assert.equal(none.found, false);
  assert.deepEqual(none.bounds, box);
  // fillEnclosed alone.
  const plane = new Uint8Array(25); for (const p of [6, 7, 8, 11, 13, 16, 17, 18]) plane[p] = 255;
  assert.equal(fillEnclosed(plane, 5, 5)[12], 255);
});

test('maskOnCanvas scales the crop’s mask onto the crop in canvas pixels, keeps it soft, and measures it on the whole canvas', () => {
  const before = flat(140, 90), box: Rect = [20, 20, 100, 50];
  const local = buildLocalDiffMask(before, before, box, 'whole_box', null);
  const placed = maskOnCanvas(local, [360, 260, 280, 180], [1000, 800])!;
  const [x, y, w, h] = placed.bounds;
  assert.ok(Math.abs(x - 400) <= 2 && Math.abs(y - 300) <= 2 && Math.abs(w - 200) <= 3 && Math.abs(h - 100) <= 3, `${placed.bounds}`);
  assert.equal(placed.plane.width * placed.plane.height, placed.plane.data.length);
  assert.ok(placed.plane.data.some(v => v > 0 && v < 255));
  assert.ok(placed.share > 0.02 && placed.share < 0.025, `${placed.share}`);
  assert.equal(maskOnCanvas({ ...local, data: new Uint8Array(local.data.length) }, [0, 0, 280, 180], [1000, 800]), null);
});
