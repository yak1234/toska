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

test('a figure that runs past the rough box is kept whole, not cut in a straight line; drift elsewhere stays out', () => {
  // Live 2026-12-31 (The Briefcase): the box ended above the man's shoes and just over his hair, and both were cut off.
  const before = flat(200, 400), box: Rect = [60, 80, 80, 240];
  const man = paint(before, [80, 84, 40, 256]);                    // his soles at 340, 20 px under the box; his hair 4 px under its top
  const mask = buildLocalDiffMask(before, man, box, 'auto_diff', null);
  assert.equal(mask.spill, 'kept');
  assert.equal(mask.data[336 * 200 + 100], 255, 'the shoes are painted');
  assert.equal(mask.data[86 * 200 + 100], 255, 'the hair is not faded at the box edge');
  // The same with a thin streak of drift that joins him to the picture's edge, as the real picture had.
  const streak = buildLocalDiffMask(before, paint(man, [0, 250, 82, 8]), box, 'auto_diff', null);
  assert.equal(streak.spill, 'kept');
  assert.equal(streak.data[336 * 200 + 100], 255);
  // A separate change outside the box is the image model's drift: it stays out, and is not a spill.
  const drift = paint(paint(before, [80, 120, 40, 120]), [10, 10, 24, 24]);
  const kept = buildLocalDiffMask(before, drift, box, 'auto_diff', null);
  assert.equal(kept.spill, null);
  assert.equal(kept.data[20 * 200 + 20], 0);
});

test('a part of a figure as dark as what stands behind it is not left out as a notch', () => {
  // The Briefcase: the hem of a dark coat before black marble hardly differed from it, and dissolved into the wall.
  const before = flat(200, 400), box: Rect = [60, 60, 80, 300];
  const man = paint(before, [80, 80, 40, 240]), hem = man.data.slice();
  for (let y = 180; y < 230; y++) for (let x = 95; x < 120; x++) hem.set([122, 120, 120, 255], (y * 200 + x) * 4);
  const mask = buildLocalDiffMask(before, { ...man, data: hem }, box, 'auto_diff', null);
  assert.ok(mask.data[205 * 200 + 110]! >= 250, `${mask.data[205 * 200 + 110]}`);
  // Two separate changes are not joined across the space between them.
  const two = buildLocalDiffMask(before, paint(paint(before, [80, 80, 40, 50]), [80, 290, 40, 50]), box, 'auto_diff', null);
  assert.equal(two.data[205 * 200 + 100], 0);
});

test('the area does not grow for a change mostly outside the box, one the picture itself cuts off, a strict selection, a mark or whole_box', () => {
  const before = flat(200, 400), box: Rect = [60, 80, 80, 240], row = (y: number) => y * 200 + 100;
  const mostlyOut = paint(before, [80, 290, 40, 90]);
  assert.equal(buildLocalDiffMask(before, mostlyOut, box, 'auto_diff', null).spill, 'cut');
  assert.equal(buildLocalDiffMask(before, mostlyOut, box, 'auto_diff', null).data[row(350)], 0);
  const offPicture = paint(before, [80, 100, 40, 300]);
  assert.equal(buildLocalDiffMask(before, offPicture, box, 'auto_diff', null).spill, 'cut');
  const man = paint(before, [80, 84, 40, 256]);
  const strict = buildLocalDiffMask(before, man, box, 'auto_diff', null, true);
  assert.equal(strict.spill, 'cut');
  assert.equal(strict.data[row(336)], 0);
  assert.equal(buildLocalDiffMask(before, man, box, 'whole_box', null).data[row(336)], 0);
  assert.equal(buildLocalDiffMask(before, man, box, 'auto_diff', [[0, 0], [1, 0], [1, 0.5], [0, 0.5]]).data[row(336)], 0);
});
