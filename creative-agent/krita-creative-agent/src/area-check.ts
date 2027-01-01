// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// A found area checked before it is used (openspec repaint-from-asset 5.3). Find it locates a named part on the painting
// and the shapes model outlines it; on an underpainting, with no goal picture to look at, the outline is often something
// larger or something else (live 2026-11-23, twelve elements without a goal: "the arched bridge" came back as 22% of the
// canvas, "lamps and trees" as nearly all of it, "the domed church" as scattered bits). The fit measure then refuses the
// asset, rightly, and the artist is told only that it does not fit. So the outline is shown to the decision model first:
//
//   const verdict = await checkArea(decider, { part, view, canvas, area, like });   // null: the model did not answer
//   const { found, why, tried } = await checkedArea(part, find, check);            // found again by a tighter name on a no
//
// - the picture: the painting dimmed outside the area, a bright line along its outline; the element's own picture beside
//   it when there is one ("this is what it looks like");
// - three questions: is it the part; is it only the part; is all of the part inside. The first two must be a yes and
//   the third not a clear no (live 2026-11-23: "Woman back view" came back as her head and the car's boot, and passed
//   on the first two alone);
// - a no: the part is looked for once more by a tighter name; when that outline does not pass either, none is used and
//   the reason is said, so the artist selects the part themselves.
// A model that does not answer checks nothing: the outline is used as it was before this check. No .mjs imports.
import { encodeRgb } from './shapes/png.ts';
import { reduceRgba } from './bounded-image.ts';
import type { Decider, Rgba } from './find-it-locate.ts';

/** An answer at or over this is a yes. */
export const SURE = 0.5;
/** "Is all of the part inside" under this is a clear no. It need not be a yes: a part behind other things (a sky behind
 * towers) is never all inside by a strict reading (live 2026-11-23: a good sky outline answered 0.38, the woman's head
 * with the car's boot 0.02). */
export const MISSING = 0.2;
/** The painting is shown at most this large. */
export const CHECK_PIXELS = 1024 * 1024;
/** The element's own picture is shown at most this large. */
export const LIKE_PIXELS = 512 * 512;
/** How dark the painting is outside the area (its share of its own colour). */
export const DIM = 0.4;
/** The name a part is looked for by after its first outline was turned away. */
export const TIGHTER_WORDS = ' itself, without what is around it';
export const TIGHTER = (part: string) => part.trim().replace(/[.?!]+$/, '') + TIGHTER_WORDS;

/** An area in canvas pixels: its box and, over the box, 255 inside. */
export type AreaShape = { bounds: number[]; data: Uint8Array };
export type AreaVerdict = { ok: boolean; is: number; only: number; all: number; why: string | null; ms: number; model?: string };
export type AreaRequest = { part: string; view: Rgba; canvas: [number, number]; area: AreaShape; like?: Rgba | null; signal?: AbortSignal;
  /** 'box': the part was located by a vision model's box (find-it-box.ts), shown the element's own picture and asked for
   * all of it, and the outline is kept inside that box: only "is it the part" then decides. Live 2026-11-23: "Historic
   * buildings", the tower of its study, answered all 0.02 since the painting has other old buildings; the bridge, well
   * outlined in its box, answered only 0.24 (the water under its arches). */
  located?: 'box' | null };

const MAGENTA = [255, 0, 255] as const;

/** The view (the whole canvas, any size) as RGB: dimmed outside the area, as it is inside, a magenta line along the outline. */
export function outlinedPicture(view: Rgba, canvas: [number, number], area: AreaShape): { width: number; height: number; data: Uint8Array } {
  const { width, height } = view, [bx = 0, by = 0, bw = 0, bh = 0] = area.bounds, kx = canvas[0] / width, ky = canvas[1] / height;
  const inside = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const j = Math.floor((y + 0.5) * ky) - by;
    if (j < 0 || j >= bh) continue;
    for (let x = 0; x < width; x++) {
      const i = Math.floor((x + 0.5) * kx) - bx;
      if (i >= 0 && i < bw && (area.data[j * bw + i] ?? 0) >= 128) inside[y * width + x] = 1;
    }
  }
  const rgb = new Uint8Array(width * height * 3), line = Math.max(1, Math.round(Math.max(width, height) / 400));
  for (let k = 0; k < width * height; k++) { const dim = inside[k] ? 1 : DIM; for (let n = 0; n < 3; n++) rgb[k * 3 + n] = Math.round((view.data[k * 4 + n] ?? 0) * dim); }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const k = y * width + x;
    if (!inside[k]) continue;
    const edge = x === 0 || y === 0 || x === width - 1 || y === height - 1 || !inside[k - 1] || !inside[k + 1] || !inside[k - width] || !inside[k + width];
    if (!edge) continue;
    for (let dy = -line + 1; dy < line; dy++) for (let dx = -line + 1; dx < line; dx++) {
      const px = x + dx, py = y + dy;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      rgb.set(MAGENTA, (py * width + px) * 3);
    }
  }
  return { width, height, data: rgb };
}
const plain = (picture: Rgba) => {
  const rgb = new Uint8Array(picture.width * picture.height * 3);
  for (let k = 0; k < picture.width * picture.height; k++) for (let n = 0; n < 3; n++) rgb[k * 3 + n] = picture.data[k * 4 + n] ?? 0;
  return { width: picture.width, height: picture.height, data: rgb };
};

/** Whether the outlined area is the part and only the part, as the decision model sees it; null when it does not answer. */
export async function checkArea(decider: Decider, { part, view, canvas, area, like, signal, located }: AreaRequest): Promise<AreaVerdict | null> {
  const started = performance.now(), name = part.trim().replace(/[.?!]+$/, '');
  const png = encodeRgb(outlinedPicture(reduceRgba(view, CHECK_PIXELS), canvas, area));
  const shown = like ? encodeRgb(plain(reduceRgba(like, LIKE_PIXELS))) : null;
  const questions = {
    is_part: { type: 'noul', instructions: `Is the thing inside the magenta outline ${name}?` },
    only_part: { type: 'noul', instructions: `Is the region inside the magenta outline only ${name}: no large part of it the sky, the ground, water or other things that are not ${name}?` },
    all_part: { type: 'noul', instructions: `Is all of ${name} inside the magenta outline?` },
  };
  let result: Awaited<ReturnType<Decider['decide']>>;
  try {
    result = await decider.decide({ purpose: 'check-area', signal, questions, parts: [
      `PAINTING, an early underpainting (soft, without detail). One region is outlined in magenta and everything outside it is darkened. It was outlined as "${name}".`,
      { data: png.toString('base64'), mimeType: 'image/png' },
      ...(shown ? [`REFERENCE: a separate picture of ${name} as it will look when painted (its place and size in the painting are not given by this picture).`, { data: shown.toString('base64'), mimeType: 'image/png' }] : [])] });
  } catch (error) { if (signal?.aborted) throw error; return null; }
  if (!result.answers) return null;
  const answer = (key: string): number | null => { const given = result.answers?.[key]; return given?.type === 'noul' && typeof given.noul === 'number' && Number.isFinite(given.noul) ? given.noul : null; };
  const is = answer('is_part'), only = answer('only_part'), all = answer('all_part');
  if (is === null || only === null || all === null) return null;
  const why = is < SURE ? `the outline found is not ${name}` : located === 'box' ? null : only < SURE ? `the outline found holds more than ${name}`
    : all < MISSING ? `the outline found misses much of ${name}` : null;
  return { ok: !why, is, only, all, why, ms: Math.round(performance.now() - started), ...(result.model ? { model: result.model } : {}) };
}

export type Tried<T> = { name: string; found: T | null; verdict: AreaVerdict | null };
/** The part's area, checked: found by its name; turned away, found once more by a tighter name; turned away again, none
 * (with the reason). An outline the model gave no verdict on is used as it is. */
export async function checkedArea<T>(part: string, find: (name: string) => Promise<T | null>, check: (found: T, name: string) => Promise<AreaVerdict | null>):
  Promise<{ found: T | null; why: string | null; tried: Tried<T>[] }> {
  const tried: Tried<T>[] = [];
  let why: string | null = null;
  for (const name of [part, TIGHTER(part)]) {
    const found = await find(name);
    if (!found) { tried.push({ name, found: null, verdict: null }); if (!tried.some(t => t.verdict)) return { found: null, why: null, tried }; break; }
    const verdict = await check(found, name);
    tried.push({ name, found, verdict });
    if (!verdict || verdict.ok) return { found, why: null, tried };
    why ??= verdict.why;
  }
  return { found: null, why, tried };
}
