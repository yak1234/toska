// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The underpainting's light kept (openspec repaint-from-asset 8.7). An asset that is its part all over (a sky, water, a
// wall) repainted into its area brought its own colours: live 2026-11-23, the repainted sky lost the warm glow at the
// skyline and the moon, and stood against the buildings as a cut-out. The underpainting wins on colour and light as it
// does on outline:
//
//   const picture = keepLight(fitted, canvas, area);   // fitted: asset-fit.ts fitAsset; canvas: the canvas over the area's box
//
//   - its large-scale colour is the canvas's (the asset's own is taken out, the canvas's put in), its detail the asset's;
//   - a strong thing of the underpainting's own that the asset has not got there (a moon) is left as it is: see-through;
//   - toward the area's edge it goes over into the canvas as it is, and outside the area it is see-through.
//
// Pure arithmetic on a small grid, then one pass over the fitted picture. No files, no .mjs imports.
import type { Rgba, Shape } from './asset-fit.ts';

/** The light is what is left after a blur this wide, as a share of the area's longer side. */
export const LIGHT_RADIUS = 0.06;
/** The width of the soft edge, as a share of the area's longer side. */
export const EDGE_SOFT = 0.012;
/** A thing of the underpainting's own: this much lighter or darker than its surroundings (of 255) starts to keep it, and at the second value keeps it whole. */
export const FEATURE: [number, number] = [20, 50];
/** The grid's longer side. */
export const LIGHT_GRID = 160;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const step = (value: number) => clamp01((value - FEATURE[0]) / (FEATURE[1] - FEATURE[0]));

/** One box blur of `values` (w x h), edges repeated. */
function box(values: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass = (from: Float32Array, n: number, lines: number, at: (line: number, i: number) => number) => {
    const out = new Float32Array(from.length), size = 2 * r + 1;
    for (let line = 0; line < lines; line++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += from[at(line, Math.min(n - 1, Math.max(0, i)))]!;
      for (let i = 0; i < n; i++) {
        out[at(line, i)] = sum / size;
        sum += from[at(line, Math.min(n - 1, i + r + 1))]! - from[at(line, Math.max(0, i - r))]!;
      }
    }
    return out;
  };
  return pass(pass(values, w, h, (y, x) => y * w + x), h, w, (x, y) => y * w + x);
}
/** `values` blurred three times, counting each cell by `weight`: cells outside the area give nothing to their neighbours. */
function low(values: Float32Array, weight: Float32Array, w: number, h: number, r: number): Float32Array {
  let num: Float32Array = values.map((v, i) => v * weight[i]!), den: Float32Array = weight;
  for (let i = 0; i < 3; i++) { num = box(num, w, h, r); den = box(den, w, h, r); }
  return num.map((v, i) => den[i]! > 1e-4 ? v / den[i]! : 0);
}
/** A picture's colours and cover on the grid: each cell the mean of the pixels in it. */
function shrink(picture: Rgba, gw: number, gh: number): { rgb: [Float32Array, Float32Array, Float32Array]; cover: Float32Array } {
  const rgb: [Float32Array, Float32Array, Float32Array] = [new Float32Array(gw * gh), new Float32Array(gw * gh), new Float32Array(gw * gh)];
  const cover = new Float32Array(gw * gh), count = new Float32Array(gw * gh);
  const stride = Math.max(1, Math.floor(Math.min(picture.width / gw, picture.height / gh) / 4));
  for (let y = 0; y < picture.height; y += stride) {
    const gy = Math.min(gh - 1, Math.floor(y * gh / picture.height));
    for (let x = 0; x < picture.width; x += stride) {
      const cell = gy * gw + Math.min(gw - 1, Math.floor(x * gw / picture.width)), at = (y * picture.width + x) * 4, a = picture.data[at + 3]! / 255;
      for (let k = 0; k < 3; k++) rgb[k]![cell]! += picture.data[at + k]! * a;
      cover[cell]! += a; count[cell]! += 1;
    }
  }
  for (let cell = 0; cell < gw * gh; cell++) {
    if (!count[cell]) {                                                // a picture smaller than the grid: the pixel this cell lies in
      const x = Math.min(picture.width - 1, Math.floor((cell % gw + 0.5) * picture.width / gw)), y = Math.min(picture.height - 1, Math.floor((Math.floor(cell / gw) + 0.5) * picture.height / gh));
      const from = (y * picture.width + x) * 4, a = picture.data[from + 3]! / 255;
      for (let k = 0; k < 3; k++) rgb[k]![cell] = picture.data[from + k]! * a;
      cover[cell] = a; count[cell] = 1;
    }
    for (let k = 0; k < 3; k++) rgb[k]![cell] = cover[cell]! > 0 ? rgb[k]![cell]! / cover[cell]! : 0;
    cover[cell] = count[cell]! > 0 ? cover[cell]! / count[cell]! : 0;
  }
  return { rgb, cover };
}
/** A value of the grid at a place of the picture (u, v in 0..1), between its cells. */
function at(grid: Float32Array, gw: number, gh: number, u: number, v: number): number {
  const fx = Math.min(gw - 1, Math.max(0, u * gw - 0.5)), fy = Math.min(gh - 1, Math.max(0, v * gh - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
  return (grid[y0 * gw + x0]! * (1 - tx) + grid[y0 * gw + x1]! * tx) * (1 - ty) + (grid[y1 * gw + x0]! * (1 - tx) + grid[y1 * gw + x1]! * tx) * ty;
}
const grey = (rgb: [Float32Array, Float32Array, Float32Array]) => rgb[0].map((r, i) => 0.299 * r + 0.587 * rgb[1][i]! + 0.114 * rgb[2][i]!);

/** The fitted picture with the canvas's light: `canvas` is the canvas over the area's box (any size), `area` the area's shape. */
export function keepLight(fitted: Rgba, canvas: Rgba, area: Shape): Rgba {
  const { width, height } = fitted, longer = Math.max(width, height), scale = Math.min(1, LIGHT_GRID / longer);
  const gw = Math.max(1, Math.round(width * scale)), gh = Math.max(1, Math.round(height * scale));
  const [, , aw, ah] = area.bounds, mask = new Uint8Array(aw * ah * 4);
  for (let i = 0; i < aw * ah; i++) mask[i * 4 + 3] = area.data[i]! >= 128 ? 255 : 0;
  const inside = shrink({ width: aw, height: ah, data: mask }, gw, gh).cover;
  const mine = shrink(fitted, gw, gh), theirs = shrink(canvas, gw, gh), every = new Float32Array(gw * gh).fill(1);
  const r = Math.max(2, Math.round(Math.max(gw, gh) * LIGHT_RADIUS)), fine = Math.max(1, Math.round(r / 6));
  // The canvas's light counts only inside the area (the lit buildings beside a sky are not the sky's light).
  const shift = [0, 1, 2].map(k => { const a = low(mine.rgb[k]!, mine.cover, gw, gh, r), b = low(theirs.rgb[k]!, inside, gw, gh, r); return b.map((v, i) => v - a[i]!); });
  const lit = grey(theirs.rgb), own = grey(mine.rgb);
  const there = low(lit, inside, gw, gh, fine).map((v, i) => v), around = low(lit, inside, gw, gh, r);
  const here = low(own, mine.cover, gw, gh, fine), about = low(own, mine.cover, gw, gh, r);
  const keep = there.map((v, i) => { const d = v - around[i]!; return inside[i]! > 0.5 ? step(Math.abs(d)) * (1 - step((here[i]! - about[i]!) * Math.sign(d))) : 0; });
  const edge = Math.max(1, Math.round(Math.max(gw, gh) * EDGE_SOFT));
  let soft: Float32Array = inside;
  for (let i = 0; i < 3; i++) soft = box(soft, gw, gh, edge);
  soft = soft.map(v => { const t = clamp01((v - 0.5) * 2); return t * t * (3 - 2 * t); });

  const data = new Uint8Array(width * height * 4), source = fitted.data, cw = canvas.width, ch = canvas.height;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height, cy = Math.min(ch - 1, Math.max(0, v * ch - 0.5)), j0 = Math.floor(cy), j1 = Math.min(ch - 1, j0 + 1), ty = cy - j0;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width, out = (y * width + x) * 4, s = at(soft, gw, gh, u, v), k = at(keep, gw, gh, u, v);
      if (s < 0.05 || k > 0.9 || !source[out + 3]) continue;          // see-through: the canvas stays as it is
      const cx = Math.min(cw - 1, Math.max(0, u * cw - 0.5)), i0 = Math.floor(cx), i1 = Math.min(cw - 1, i0 + 1), tx = cx - i0;
      const a = (j0 * cw + i0) * 4, b = (j0 * cw + i1) * 4, c = (j1 * cw + i0) * 4, d = (j1 * cw + i1) * 4;
      for (let n = 0; n < 3; n++) {
        const seen = (canvas.data[a + n]! * (1 - tx) + canvas.data[b + n]! * tx) * (1 - ty) + (canvas.data[c + n]! * (1 - tx) + canvas.data[d + n]! * tx) * ty;
        const mixed = (source[out + n]! + at(shift[n]!, gw, gh, u, v)) * (1 - k) + seen * k;
        data[out + n] = Math.round(Math.min(255, Math.max(0, seen * (1 - s) + mixed * s)));
      }
      data[out + 3] = source[out + 3]!;
    }
  }
  return { width, height, data };
}
