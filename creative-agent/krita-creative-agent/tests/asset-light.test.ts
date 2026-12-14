// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The underpainting's light kept (openspec repaint-from-asset 8.7): the canvas's large-scale colour, the asset's detail,
// the underpainting's own strong things left alone, a soft edge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepLight } from '../src/asset-light.ts';
import type { Rgba, Shape } from '../src/asset-fit.ts';

const W = 320, H = 160;
const picture = (width: number, height: number, colour: (x: number, y: number) => [number, number, number]): Rgba => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...colour(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
};
const shape = (inside: (x: number, y: number) => boolean = () => true): Shape => {
  const data = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = inside(x, y) ? 255 : 0;
  return { bounds: [1000, 0, W, H], data };
};
// A cold blue asset with fine light specks (stars); a canvas that is warm at the left and blue at the right.
const stars = () => picture(W, H, (x, y) => (x % 8 === 3 && y % 8 === 3) ? [230, 230, 250] : [20, 30, 110]);
const glow = (width = W, height = H) => picture(width, height, x => { const t = x / (width - 1); return [Math.round(220 - 180 * t), Math.round(140 - 90 * t), Math.round(60 + 80 * t)]; });
const pixel = (p: Rgba, x: number, y: number) => [...p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];
const mean = (p: Rgba, x0: number, y0: number, size = 24) => {
  const sum = [0, 0, 0];
  for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) for (let k = 0; k < 3; k++) sum[k]! += p.data[(y * p.width + x) * 4 + k]!;
  return sum.map(v => v / (size * size));
};

test('the large-scale colour is the canvas’s, the detail is the asset’s', () => {
  const out = keepLight(stars(), glow(), shape());
  assert.equal(out.width, W); assert.equal(out.height, H);
  const left = mean(out, 40, 68), right = mean(out, 256, 68), seen = glow();
  assert.ok(left[0]! > left[2]! + 40, `warm at the left, as the canvas is: ${left}`);
  assert.ok(right[2]! > right[0]! + 40, `blue at the right: ${right}`);
  for (const [got, at] of [[left, 40], [right, 256]] as const) {
    const want = mean(seen, at, 68);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[k]! - want[k]!) < 14, `channel ${k} at ${at}: ${got[k]} against the canvas’s ${want[k]}`);
  }
  // A star still stands out of what is around it.
  const star = pixel(out, 43, 67), beside = pixel(out, 47, 71);
  assert.ok(star[0]! + star[1]! + star[2]! > beside[0]! + beside[1]! + beside[2]! + 150, `a star ${star} against ${beside}`);
  assert.equal(star[3], 255);
});

test('the canvas at another size (its preview) gives the same light', () => {
  const a = mean(keepLight(stars(), glow(), shape()), 40, 68), b = mean(keepLight(stars(), glow(80, 40), shape()), 40, 68);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(a[k]! - b[k]!) < 8, `${a} against ${b}`);
});

test('a strong thing of the underpainting’s own that the asset has not got there (a moon) is left as it is', () => {
  const moon = picture(W, H, (x, y) => Math.hypot(x - 220, y - 60) < 14 ? [250, 240, 200] : [40, 50, 130]);
  const out = keepLight(stars(), moon, shape());
  assert.equal(pixel(out, 220, 60)[3], 0, 'see-through at the moon: the paint there stays');
  assert.equal(pixel(out, 60, 120)[3], 255);
  // Where the asset has its own light thing at the same place, the asset's is painted.
  const both = keepLight(picture(W, H, (x, y) => Math.hypot(x - 220, y - 60) < 14 ? [240, 240, 230] : [20, 30, 110]), moon, shape());
  assert.equal(pixel(both, 220, 60)[3], 255);
});

test('outside the area it is see-through, and toward the area’s edge it goes over into the canvas', () => {
  const out = keepLight(picture(W, H, () => [20, 30, 110]), picture(W, H, x => x < 160 ? [200, 120, 40] : [200, 120, 40]), shape(x => x >= 160));
  assert.equal(pixel(out, 80, 80)[3], 0, 'outside the area');
  assert.equal(pixel(out, 150, 80)[3], 0);
  assert.equal(pixel(out, 300, 80)[3], 255, 'well inside');
  // A flat asset under a flat canvas is the canvas's colour everywhere it paints.
  for (const x of [170, 200, 300]) { const p = pixel(out, x, 80); if (p[3]) for (let k = 0; k < 3; k++) assert.ok(Math.abs(p[k]! - [200, 120, 40][k]!) < 6, `at ${x}: ${p}`); }
  // The light is read inside the area only: a bright thing just outside does not tint it.
  const beside = keepLight(picture(W, H, () => [20, 30, 110]), picture(W, H, x => x < 160 ? [255, 220, 120] : [30, 40, 120]), shape(x => x >= 160));
  const inside = mean(beside, 200, 68);
  assert.ok(inside[0]! < 60, `the sky beside lit buildings stays the sky’s colour: ${inside}`);
});

test('a see-through pixel of the fitted picture stays see-through', () => {
  const fitted = stars(); fitted.data[(80 * W + 100) * 4 + 3] = 0;
  assert.equal(pixel(keepLight(fitted, glow(), shape()), 100, 80)[3], 0);
});
