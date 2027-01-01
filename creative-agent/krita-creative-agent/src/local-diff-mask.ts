// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The mask of a local-crop asset edit (local-asset-edit.ts, Stage 2): where the image model's picture of the crop differs
// from the canvas crop, inside the rough box (or the artist's mark), as a soft alpha plane.
//
//   1. differenceMask (canvas-reference.ts): tone-normalised, blurred, CIELAB ΔE with threshold, spread and fine passes,
//      specks dropped and small holes filled, grown by MASK_RULES.dilate;
//   2. grown again by LOCAL_DILATE of the long side, so the union of the old silhouette and the new one is covered (a car
//      moved a little must not leave its old outline: Istanbul's doubled silhouettes);
//   3. every enclosed hole filled (a low-contrast body inside a changed outline is part of the change);
//   4. kept inside the rough box, or inside the mark when the artist drew one (the mark adds or restricts). A change that
//      runs past the rough box but lies mostly in it is one subject larger than the box: it is kept whole (`spill: 'kept'`),
//      never cut in a straight line (The Briefcase, 2026-12-31: a man without shoes or hair). One that cannot be kept (mostly
//      outside, cut off by the picture itself, or a `strict` box, the artist's own selection) ends at the box: 'cut';
//   5. feathered inward over LOCAL_FEATHER of the long side: full inside, fading to nothing at its edge, so the paint has no
//      seam and nothing lands outside that area.
// 'whole_box' is steps 4-5 alone. A difference that finds nothing gives the whole box (`found: false`).
import { differenceMask, dilate, markPlane, type Mark, type Rect, type Rgba } from './canvas-reference.ts';
import { resizeBilinear } from './shapes/image.ts';
import type { Plane } from './shapes/png.ts';

/** The extra growth, as a share of the crop's long side, past the difference's own. */
export const LOCAL_DILATE = 0.02;
/** The inward feather, as a share of the crop's long side (at least MIN_FEATHER pixels). */
export const LOCAL_FEATHER = 0.015;
const MIN_FEATHER = 2;
/** A change with at most this share of it outside the rough box is the box's own subject, and is kept whole. */
export const SPILL_MOST = 0.35;
/** Less than this share outside the box is its soft edge, not a part cut off. */
const SPILL_LEAST = 0.02;
/** A change meeting the picture's edge over at least this share of its own width (or height) there is cut off by the picture.
 * Less is a streak of the image model's drift joined to the subject (the skirting beside The Briefcase's man). */
const EDGE_CUT = 0.2;
/** A gap inside one change, up to this share of its height (down a column) or width (along a row), is part of it: a dark
 * coat before dark marble hardly differs from it, and its hem was left out. The gap is painted from the same picture, so
 * ground caught in it is painted as the ground it is. */
const NOTCH = 1 / 3;

export type MaskMode = 'auto_diff' | 'whole_box';
/** A soft mask over the crop picture: alpha 0-255, the share of its pixels at or over 128, the bounds of every pixel over 0. */
export type LocalMask = { width: number; height: number; data: Uint8Array; share: number; bounds: Rect | null; found: boolean;
  /** The change ran past the rough box: kept whole, or cut off at the box. Null: it ended inside. */
  spill: 'kept' | 'cut' | null };

/** Every hole of `mask` (4-connected zeros that do not reach the picture's border) filled. Returns a new plane. */
export function fillEnclosed(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = Uint8Array.from(mask, v => (v >= 128 ? 255 : 0)), outside = new Uint8Array(mask.length), stack = new Int32Array(mask.length);
  let top = 0;
  const push = (p: number) => { if (!outside[p] && !out[p]) { outside[p] = 1; stack[top++] = p; } };
  for (let x = 0; x < width; x++) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { push(y * width); push(y * width + width - 1); }
  while (top) {
    const p = stack[--top]!, x = p % width;
    if (x > 0) push(p - 1);
    if (x < width - 1) push(p + 1);
    if (p >= width) push(p - width);
    if (p + width < mask.length) push(p + width);
  }
  for (let p = 0; p < out.length; p++) if (!out[p] && !outside[p]) out[p] = 255;
  return out;
}

/** One change (`part`, pixel indices, in the bounds x0..x1, y0..y1) with its notches filled (NOTCH). */
function fillNotches(part: number[], width: number, x0: number, x1: number, y0: number, y1: number): number[] {
  const w = x1 - x0 + 1, h = y1 - y0 + 1, own = new Uint8Array(w * h), out = [...part];
  for (const p of part) { const x = p % width; own[((p - x) / width - y0) * w + x - x0] = 1; }
  const filled = Uint8Array.from(own);
  const line = (start: number, step: number, count: number) => {
    for (let i = 0, last = -1; i < count; i++) if (own[start + i * step]) {
      if (last >= 0 && i - last > 1 && i - last - 1 <= count * NOTCH) for (let j = last + 1; j < i; j++) filled[start + j * step] = 1;
      last = i;
    }
  };
  for (let x = 0; x < w; x++) line(x, w, h);
  for (let y = 0; y < h; y++) line(y * w, 1, w);
  for (let q = 0; q < filled.length; q++) if (filled[q] && !own[q]) { const x = q % w; out.push(((q - x) / w + y0) * width + x + x0); }
  return out;
}

/** `mask` kept to the box (`within`), with each connected change that is mostly in the box kept whole (see step 4). */
function keepSubjects(mask: Uint8Array, within: Uint8Array, width: number, height: number, [bx, by, bw, bh]: Rect, strict: boolean): { kept: Uint8Array; spill: LocalMask['spill'] } {
  const kept = new Uint8Array(mask.length), seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length);
  let spill: LocalMask['spill'] = null;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const part: number[] = []; let top = 0, outside = 0, x0 = width, x1 = -1, y0 = height, y1 = -1;
    const edge = { left: 0, right: 0, top: 0, bottom: 0 };
    const push = (p: number) => { if (mask[p] && !seen[p]) { seen[p] = 1; stack[top++] = p; } };
    push(start);
    while (top) {
      const p = stack[--top]!, x = p % width, y = (p - x) / width;
      part.push(p);
      if (within[p]! < 128) outside++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      // The picture's edge, where the box itself does not reach it (at the canvas's own edge it does).
      if (x === 0 && bx > 0) edge.left++;
      if (x === width - 1 && bx + bw < width) edge.right++;
      if (y === 0 && by > 0) edge.top++;
      if (y === height - 1 && by + bh < height) edge.bottom++;
      if (x > 0) push(p - 1);
      if (x < width - 1) push(p + 1);
      if (y > 0) push(p - width);
      if (y < height - 1) push(p + width);
    }
    if (outside === part.length) continue;                          // wholly outside: the image model's drift
    const offPicture = Math.max(edge.left, edge.right) >= (y1 - y0 + 1) * EDGE_CUT || Math.max(edge.top, edge.bottom) >= (x1 - x0 + 1) * EDGE_CUT;
    const whole = outside > 0 && !strict && !offPicture && outside <= part.length * SPILL_MOST;
    for (const p of fillNotches(part, width, x0, x1, y0, y1)) if (whole || within[p]! >= 128) kept[p] = 255;
    if (outside > part.length * SPILL_LEAST) spill = whole ? spill ?? 'kept' : 'cut';
  }
  return { kept, spill };
}

/** `mask` (>= 128 inside) as alpha fading from 255 at `r` pixels in to nothing at its edge. Beyond the picture counts as
 * inside: a mask reaching the crop's border reaches the canvas's edge there (the crop has a margin everywhere else). */
export function featherInside(mask: Uint8Array, width: number, height: number, r: number): Uint8Array {
  const far = 1e9, d = new Float64Array(mask.length);
  for (let p = 0; p < mask.length; p++) d[p] = mask[p]! >= 128 ? far : 0;
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < width && y < height ? d[y * width + x]! : far);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    d[p] = Math.min(d[p]!, at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4);
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const p = y * width + x;
    d[p] = Math.min(d[p]!, at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4);
  }
  const out = new Uint8Array(mask.length);
  for (let p = 0; p < mask.length; p++) if (d[p]! > 0) out[p] = Math.min(255, Math.round(d[p]! / 3 / r * 255));
  return out;
}

function measure(data: Uint8Array, width: number, height: number): { share: number; bounds: Rect | null } {
  let n = 0, x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = data[y * width + x]!;
    if (!v) continue;
    if (v >= 128) n++;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { share: n / (width * height), bounds: x1 >= 0 ? [x0, y0, x1 - x0 + 1, y1 - y0 + 1] : null };
}

/** The local mask (see the head of this file). `before` and `after` are the crop at one size; `box` is the rough box in
 * their pixels; `mark` is the artist's mark in 0-1 of the crop, or null. `strict`: the box is the artist's selection, never
 * grown past. */
export function buildLocalDiffMask(before: Rgba, after: Rgba, box: Rect, mode: MaskMode, mark: Mark | null, strict = false): LocalMask {
  const { width, height } = before, long = Math.max(width, height);
  let within: Uint8Array;
  if (mark) within = markPlane(mark, width, height);
  else {
    within = new Uint8Array(width * height);
    const x0 = Math.max(0, Math.round(box[0])), y0 = Math.max(0, Math.round(box[1]));
    const x1 = Math.min(width, Math.round(box[0] + box[2])), y1 = Math.min(height, Math.round(box[1] + box[3]));
    for (let y = y0; y < y1; y++) within.fill(255, y * width + x0, y * width + Math.max(x0, x1));
  }
  let found = false, plane = within, spill: LocalMask['spill'] = null;
  if (mode === 'auto_diff') {
    const diff = differenceMask(before, after, { within: null });
    if (diff.bounds) {
      const grown = fillEnclosed(dilate(diff.data, width, height, Math.max(1, Math.round(long * LOCAL_DILATE))), width, height);
      const own = mark ? { kept: grown.map((v, p) => (v && within[p]! >= 128 ? 255 : 0)), spill: null }
        : keepSubjects(grown, within, width, height, box, strict);
      if (own.kept.some(v => v)) { plane = own.kept; spill = own.spill; found = true; }
    }
  }
  const data = featherInside(plane, width, height, Math.max(MIN_FEATHER, Math.round(long * LOCAL_FEATHER)));
  return { width, height, data, ...measure(data, width, height), found, spill };
}

/** The mask at canvas pixels: scaled from the crop picture onto `crop` (bilinear, so the feather stays soft) and cut to
 * the bounds of its pixels over 0. `share`: its pixels at or over 128 as a share of the whole canvas. Null: empty. */
export function maskOnCanvas(mask: LocalMask, crop: Rect, [cw, ch]: [number, number]): { plane: Plane; bounds: Rect; share: number } | null {
  const w = Math.max(1, Math.round(crop[2])), h = Math.max(1, Math.round(crop[3]));
  const full = mask.width === w && mask.height === h ? mask.data : resizeBilinear(mask.data, mask.width, mask.height, 1, w, h);
  const seen = measure(full, w, h);
  if (!seen.bounds) return null;
  const [bx, by, bw, bh] = seen.bounds, data = new Uint8Array(bw * bh);
  let inside = 0;
  for (let y = 0; y < bh; y++) {
    const row = full.subarray((by + y) * w + bx, (by + y) * w + bx + bw);
    data.set(row, y * bw);
    for (const v of row) if (v >= 128) inside++;
  }
  return { plane: { width: bw, height: bh, data }, bounds: [crop[0] + bx, crop[1] + by, bw, bh], share: inside / (cw * ch) };
}
