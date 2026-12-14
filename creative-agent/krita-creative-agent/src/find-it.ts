// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Find it for me (openspec element-scoped-painting goal 1, "Select object"; the artist, 2026-10-24): the artist names a part
// ("the sky") or clicks a point on it, and the shapes model (SAM 2.1 base-plus, src/shapes) finds that object's outline on
// the painting. A named part is found on the goal image when a whole-picture transfer placed it on the canvas, and the
// mask mapped through that placement (rehearsal 2026-10-24: on a dabbed underpainting "the sky" found the moon, the towers
// and a spire, 4%; on the sharp goal, the sky, 21%); without a goal, and for a click, on the canvas view. The panel loads
// it as a normal Krita selection (marching ants) the artist can still change with Freehand (Shift adds, Alt subtracts)
// before pressing Paint only here or Use this.
//
//   const found = await findArea(host, { part: 'the sky' });         // or { points: [[x, y, 1]] } in canvas pixels
//   // -> { mask_path (.shapes/found-<24 hex>.png, 255 inside, cropped to bounds), bounds, canvas, share, score, ms, cached }
//
// - A clicked point is one prompt: the object under it.
// - A name goes through a box locator (find-it-box.ts: a vision model's box for the part, refined on a crop when small, on
//   the canvas view or on the placed goal alike). The shapes model is asked that one box, and then the points the vision
//   model put on the part; an outline that does not span the box is dropped and the box itself is the area. The outline is
//   kept inside the box grown a little (LIVE 2026-10-25, 6000 x 4500 canvases). There is no grid fallback: no box (no
//   model, no answer, "not there") is a not_found.
// - The study (the image encoder) runs once per view: findShape keys it by the view's content, so a later shape the
//   painter asks for on the same view reuses it. The result is cached in the chat folder's .shapes by (finder version, model
//   revision, view content, request): the same request on the same revision of the painting answers at once.
// - Timings (view, locate, shapes, total) come back with the result for the status line and the diagnostics.
// Mechanism only: the studio passes a host (the view, its pixels, the shapes service, the box locator); no .mjs imports.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { findShape, type Found, type FoundCandidate, type ShapeHost } from './shapes/use.ts';
import { decodePlane, encodePlane } from './shapes/png.ts';
import { SHAPES_MODEL } from './shapes/model.ts';
import { boxPixels, type Rgba } from './find-it-locate.ts';
import { BOX_GROW, BOX_SPAN, BOX_THIN, BOX_PIECE, type BoxLocator } from './find-it-box.ts';

export const FINDER_VERSION = 7;                         // 2: a named part is found on the goal when it is placed (goal());
                                                         // 3: a thin part is looked at again, enlarged (find-it-locate.ts);
                                                         // 4: a small part is one box around the few cells showing it;
                                                         // 5: kept near its cells; clusters of cells asked as boxes;
                                                         // 6: the grid is retired: a part is found by its box, on the goal too;
                                                         // 7: the shapes model's candidate masks compete (chooseMask) when a judge is there
/** The goal is looked at as a copy of at most this many pixels (the studio's host.pixels, bounded-image.ts): the shapes
 * model works at 1024 a side and the box locator at BOX_PIXELS, so a goal sharpened 4x (25 million pixels) is
 * never decoded whole for Find it (LIVE rehearsal 2, 2026-10-24: 4.7 s of trace_reference on Krita's GUI thread). */
export const FIND_PIXELS = 2_000_000;
/** A small part's mask is kept when at least this share of it lies in its box (not something larger passing through). */
export const IN_BOX = 0.5;
/** Two candidate masks are one outline when their overlap over their union is at least this. */
export const DISTINCT_IOU = 0.9;
/** A clicked point's mask below this score is still loaded (the artist sees it and adjusts), with a note. */
export const UNSURE = 0.6;
/** Found areas kept in a chat's .shapes. */
export const FOUND_KEPT = 8;
const FOUND_FILE = /^found-[0-9a-f]{24}\.png$/;
const NAME_LIMIT = 60;

export type Rect = [number, number, number, number];
type Point = [number, number, number];
/** The painting's current view: the file the plugin wrote (about 1024 px), and the canvas's own size. */
export type View = { documentId?: string | null; path: string; width: number; height: number; revision?: string | null };
export type FindRequest = { part?: string | null; points?: number[][] | null;
  /** A picture of the part itself (a folder element's study), shown to the box locator beside the painting. */
  like?: { sha: string; pixels: Rgba } | null };
export type FindTiming = { view: number; locate: number; shapes: number; total: number };
export type FoundArea = { part: string | null; mask_path: string; bounds: Rect; canvas: [number, number]; share: number; score: number;
  prompts: number; kept: number; cached: boolean; ms: FindTiming; revision: string | null; note?: string; located_by?: string;
  /** Where the outline was found: the canvas view, or the goal image mapped onto the canvas through its placement. */
  found_on: 'canvas' | 'goal';
  /** The picture the outline was found on (the view, or the goal's bounded copy). */
  looked_at?: [number, number];
  /** 'box' when the part was located by a vision model's box (find-it-box.ts), `located_box` [x, y, w, h] in canvas pixels;
   * absent for a clicked point. */
  located?: 'box'; located_box?: Rect;
  /** 'box': the area is the located box itself (the shapes model's outline did not span it); 'points': the outline came
   * from the points the vision model put on the part, the box's own outline not spanning it. */
  outline?: 'box' | 'points' };
/** The goal image as a whole-picture transfer placed it: `source` [x,y,w,h] of the goal's pixels lies on `target` of the canvas. */
export type PlacedGoal = { path: string; width: number; height: number; placement: { source: Rect; target: Rect } };
export type FindHost = ShapeHost & {
  /** The chat folder: found areas go to its .shapes. */
  directory: string;
  view(): Promise<View>;
  pixels(path: string): Promise<{ sha: string; pixels: Rgba }>;
  /** A vision model that answers with the part's box (find-it-box.ts), asked for a part named on the canvas or on a placed
   * goal. Absent, null or no box: the part is not found (there is no grid fallback); only a clicked point can be found. */
  box?: BoxLocator | null;
  /** The goal placed on the canvas by a whole-picture transfer, or null (rehearsal 2026-10-24: on a dabbed underpainting
   * "the sky" found the moon and the towers; on the sharp goal, the sky). A named part is found on it when there is one. */
  goal?: (() => Promise<PlacedGoal | null>) | null;
  /** Picks which of the shapes model's candidate masks is the named part when at least two differ (IoU under
   * DISTINCT_IOU); absent, null or no pick: the best-scored candidate, as before. */
  chooseMask?: MaskChooser | null;
  signal?: AbortSignal;
};
/** The decision between the shapes model's candidate masks for a named part (choose-mask.ts): `view` is the picture the
 * masks were found on, each candidate's `bounds` and `mask` (cropped to them, 255 inside) are in its pixels, `index` is
 * its place among the model's candidates (best score first). Gives the index of the one that is the part, or null for
 * no opinion. */
export type MaskChooser = (part: string, view: Rgba, candidates: { index: number; score: number; bounds: Rect; mask: Uint8Array }[],
  signal?: AbortSignal) => Promise<number | null>;
export type FindErrorCode = 'invalid' | 'not_found';
export class FindError extends Error {
  readonly code: FindErrorCode;
  constructor(code: FindErrorCode, message: string) {
    super(message); this.name = 'FindError'; this.code = code;
  }
}
/** What the panel says when a part could not be found by name: Find it takes names only, and the artist can always draw
 * the area with Freehand themselves (the canvas click was removed, review 2026-10-24). */
export const FREEHAND = 'Try again, or select it with the Freehand tool.';

/** Whether `path` is a found area of the chat folder `directory`: <directory>/.shapes/found-<24 hex>.png. */
export const foundPath = (directory: string, path: unknown): path is string =>
  typeof path === 'string' && isAbsolute(path) && FOUND_FILE.test(basename(path)) && dirname(path) === resolve(directory, '.shapes');

/** The request as the cache and the worker see it: a part name (trimmed, lower case, at most 60 characters), or 1-16
 * points [x, y, label] in canvas pixels inside the canvas. */
export function checkRequest(request: FindRequest, canvas: { width: number; height: number }): { part: string } | { points: number[][] } {
  if (request.points?.length) {
    const points = request.points;
    if (points.length > 16 || points.some(p => !Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite) || (p[2] !== 0 && p[2] !== 1)))
      throw new FindError('invalid', 'Find it takes 1-16 points [x, y, label] on the canvas (label 1 on the part, 0 beside it).');
    if (!points.some(p => p[2] === 1)) throw new FindError('invalid', 'Click on the part itself.');
    if (points.some(([x = 0, y = 0]) => x < 0 || y < 0 || x > canvas.width || y > canvas.height)) throw new FindError('invalid', 'Click inside the painting.');
    return { points: points.map(([x = 0, y = 0, label]) => [Math.round(x), Math.round(y), label === 1 ? 1 : 0]) };
  }
  const part = String(request.part ?? '').trim().replace(/\s+/g, ' ').slice(0, NAME_LIMIT);
  if (!part) throw new FindError('invalid', 'Say what to find (“the sky”).');
  return { part: part.toLowerCase() };
}

/** The share of a found mask (view pixels) lying in the given rectangles, [x0, y0, x1, y1) in view pixels. */
export function leakShare(found: { bounds: Rect; data: Uint8Array }, rects: Rect[], width: number, height: number): number {
  const [bx, by, bw, bh] = found.bounds;
  let inside = 0, leaked = 0;
  const blocked = new Uint8Array(width * height);
  for (const [x0, y0, x1, y1] of rects) for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) blocked.fill(1, y * width + Math.max(0, x0), y * width + Math.min(width, x1));
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
    if ((found.data[j * bw + i] ?? 0) < 128) continue;
    inside++;
    if (blocked[(by + j) * width + bx + i]) leaked++;
  }
  return inside ? leaked / inside : 0;
}

/** Overlap over union of two masks given as cropped planes (255 inside, at least 128 counts) at their bounds. */
export function maskIou(a: { bounds: Rect; data: Uint8Array }, b: { bounds: Rect; data: Uint8Array }): number {
  const count = (m: { data: Uint8Array }) => { let n = 0; for (const v of m.data) if (v >= 128) n++; return n; };
  const [ax, ay, aw, ah] = a.bounds, [bx, by, bw, bh] = b.bounds;
  const x0 = Math.max(ax, bx), y0 = Math.max(ay, by), x1 = Math.min(ax + aw, bx + bw), y1 = Math.min(ay + ah, by + bh);
  let inter = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++)
    if ((a.data[(y - ay) * aw + x - ax] ?? 0) >= 128 && (b.data[(y - by) * bw + x - bx] ?? 0) >= 128) inter++;
  const union = count(a) + count(b) - inter;
  return union > 0 ? inter / union : 1;
}
/** The candidates (best first) that differ: each is kept only when under DISTINCT_IOU against every one kept before it.
 * `index` is the candidate's place in the given list. */
export function distinctCandidates(candidates: FoundCandidate[]): (FoundCandidate & { index: number })[] {
  const kept: (FoundCandidate & { index: number })[] = [];
  candidates.forEach((candidate, index) => { if (kept.every(k => maskIou(k, candidate) < DISTINCT_IOU)) kept.push({ ...candidate, index }); });
  return kept;
}

/** Holes smaller than this share of the view are filled (a star, a window lit inside the sky). */
export const HOLE_SHARE = 0.001;
/** The merged mask cleaned in place: only the connected pieces holding a seed point stay (specks a mask left elsewhere,
 * in the river on New Moscow, go), and holes smaller than HOLE_SHARE of the view are filled. 4-connected. */
export function cleanMask(mask: Uint8Array, width: number, height: number, seeds: number[][]): void {
  const label = new Int32Array(width * height), queue = new Int32Array(width * height);
  const flood = (start: number, inside: boolean, id: number): number[] => {
    let head = 0, tail = 0; const members: number[] = [];
    queue[tail++] = start; label[start] = id;
    while (head < tail) {
      const k = queue[head++]!, x = k % width; members.push(k);
      for (const n of [x > 0 ? k - 1 : -1, x < width - 1 ? k + 1 : -1, k - width, k + width]) {
        if (n < 0 || n >= width * height || label[n] || (mask[n]! >= 128) !== inside) continue;
        label[n] = id; queue[tail++] = n;
      }
    }
    return members;
  };
  const keep = new Set<number>();
  let id = 0;
  for (const [x = -1, y = -1] of seeds) {
    const k = Math.floor(y) * width + Math.floor(x);
    if (x < 0 || y < 0 || x >= width || y >= height || mask[k]! < 128) continue;
    if (!label[k]) flood(k, true, ++id);
    keep.add(label[k]!);
  }
  for (let k = 0; k < mask.length; k++) {
    if (mask[k]! >= 128) { if (!label[k]) flood(k, true, ++id); if (!keep.has(label[k]!)) mask[k] = 0; }
  }
  const hole = HOLE_SHARE * width * height;
  label.fill(0); id = 0;
  for (let k = 0; k < mask.length; k++) {
    if (mask[k]! >= 128 || label[k]) continue;
    const members = flood(k, false, ++id);
    const edge = members.some(m => { const x = m % width, y = Math.floor(m / width); return x === 0 || y === 0 || x === width - 1 || y === height - 1; });
    if (!edge && members.length < hole) for (const m of members) mask[m] = 255;
  }
}

/** The mask's connected pieces (4-connected) of at least BOX_PIECE of the largest: the others are cleared in place. Their
 * pixel count, their box [x0, y0, x1, y1) and one seed in each. */
function sizeablePieces(mask: Uint8Array, width: number, height: number): { count: number; box: Rect; seeds: number[][] } {
  const label = new Int32Array(width * height), queue = new Int32Array(width * height), sizes: number[] = [0], starts: number[] = [0];
  for (let k = 0; k < mask.length; k++) {
    if (mask[k]! < 128 || label[k]) continue;
    const id = sizes.length; let head = 0, tail = 0;
    queue[tail++] = k; label[k] = id;
    while (head < tail) {
      const m = queue[head++]!, x = m % width;
      for (const n of [x > 0 ? m - 1 : -1, x < width - 1 ? m + 1 : -1, m - width, m + width]) {
        if (n < 0 || n >= mask.length || label[n] || mask[n]! < 128) continue;
        label[n] = id; queue[tail++] = n;
      }
    }
    sizes.push(tail); starts.push(k);
  }
  const least = BOX_PIECE * Math.max(...sizes), seeds: number[][] = [];
  let count = 0, x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let k = 0; k < mask.length; k++) {
    if (!label[k]) continue;
    if (sizes[label[k]!]! < least) { mask[k] = 0; continue; }
    const x = k % width, y = Math.floor(k / width);
    count++; if (x < x0) x0 = x; if (x >= x1) x1 = x + 1; if (y < y0) y0 = y; if (y >= y1) y1 = y + 1;
  }
  for (let id = 1; id < sizes.length; id++) if (sizes[id]! >= least) seeds.push([starts[id]! % width + 0.5, Math.floor(starts[id]! / width) + 0.5, 1]);
  return { count, box: [x0, y0, x1, y1], seeds };
}

/** The merged mask (view pixels) resampled to the canvas (bilinear, so the edge stays soft) and cut to its bounds. */
export function toCanvas(union: Uint8Array, view: { width: number; height: number }, canvas: { width: number; height: number }): { bounds: Rect; data: Uint8Array; inside: number } | null {
  return mapToCanvas(union, view, canvas, { ax: view.width / canvas.width, bx: 0, ay: view.height / canvas.height, by: 0 }, [0, 0, canvas.width, canvas.height]);
}

/** The view pixels of a goal's mask as a placement puts the goal on the canvas: view = a * canvas + b on each axis. */
export function goalMapping(goal: PlacedGoal, view: { width: number; height: number }): { ax: number; bx: number; ay: number; by: number } {
  const [sx, sy, sw] = goal.placement.source, [tx, ty, tw] = goal.placement.target, scale = tw / sw;
  const kx = view.width / goal.width, ky = view.height / goal.height;
  return { ax: kx / scale, bx: kx * (sx - tx / scale), ay: ky / scale, by: ky * (sy - ty / scale) };
}

/** The mask (view pixels) on the canvas under `map` (view = a * canvas + b), inside `clip` (the canvas, or the placement's
 * target), resampled bilinearly and cut to its bounds; null when nothing of it lands there. */
export function mapToCanvas(union: Uint8Array, view: { width: number; height: number }, canvas: { width: number; height: number },
  map: { ax: number; bx: number; ay: number; by: number }, clip: Rect): { bounds: Rect; data: Uint8Array; inside: number } | null {
  let x0 = view.width, y0 = view.height, x1 = -1, y1 = -1;
  for (let y = 0; y < view.height; y++) for (let x = 0; x < view.width; x++) if (union[y * view.width + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const { ax, bx, ay, by } = map;
  const left = Math.max(0, clip[0], Math.floor((x0 - bx) / ax)), top = Math.max(0, clip[1], Math.floor((y0 - by) / ay));
  const right = Math.min(canvas.width, clip[0] + clip[2], Math.ceil((x1 + 1 - bx) / ax)), bottom = Math.min(canvas.height, clip[1] + clip[3], Math.ceil((y1 + 1 - by) / ay));
  if (right <= left || bottom <= top) return null;
  const w = right - left, h = bottom - top, data = new Uint8Array(w * h);
  const at = (i: number, j: number) => i < 0 || j < 0 || i >= view.width || j >= view.height ? 0 : union[j * view.width + i] ?? 0;
  let inside = 0;
  for (let y = 0; y < h; y++) {
    const sy = (top + y + 0.5) * ay + by - 0.5, j = Math.floor(sy), fy = sy - j;
    for (let x = 0; x < w; x++) {
      const sx = (left + x + 0.5) * ax + bx - 0.5, i = Math.floor(sx), fx = sx - i;
      const value = Math.round((at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy);
      data[y * w + x] = value; if (value >= 128) inside++;
    }
  }
  return inside ? { bounds: [left, top, w, h], data, inside } : null;
}

async function pruneFound(folder: string, keep = FOUND_KEPT): Promise<void> {
  let names: string[];
  try { names = (await readdir(folder)).filter(name => FOUND_FILE.test(name)); } catch { return; }
  const dated = await Promise.all(names.map(async name => ({ name, time: await stat(join(folder, name)).then(info => info.mtimeMs, () => 0) })));
  dated.sort((a, b) => b.time - a.time || a.name.localeCompare(b.name));
  await Promise.all(dated.slice(keep).flatMap(({ name }) => [join(folder, name), join(folder, name.replace(/\.png$/, '.json'))]).map(file => unlink(file).catch(() => {})));
}

const elapsed = (since: number) => Math.round(performance.now() - since);

/** The part's outline on the current painting, written into the chat folder's .shapes. Throws a FindError the panel can
 * show as it is (nothing found, no locator for a name, an invalid click); a ShapeError from the shapes service (declined,
 * out of memory) passes through. */
export async function findArea(host: FindHost, request: FindRequest): Promise<FoundArea> {
  const started = performance.now();
  const view = await host.view();
  if (!(view.width > 0 && view.height > 0) || typeof view.path !== 'string') throw new FindError('invalid', 'Open your painting first: Find it looks at the painting.');
  const checked = checkRequest(request, view);
  // A named part on the goal when a whole-picture transfer placed it (a click is on the canvas itself).
  const goal = 'part' in checked ? await host.goal?.().catch(() => null) ?? null : null;
  const { sha, pixels } = await host.pixels(goal ? goal.path : view.path);
  const boxing = 'part' in checked && !!host.box;
  const viewMs = elapsed(started);
  const folder = join(host.directory, '.shapes');
  const key = createHash('sha256').update(JSON.stringify([FINDER_VERSION, SHAPES_MODEL.revision, sha, checked,
    // Identical downsampled previews can hide a fine edit or come from different documents.
    ...(goal ? [] : [view.documentId ?? null, view.revision ?? null, view.width, view.height]),
    ...(goal ? [goal.placement, [view.width, view.height]] : []), ...(boxing ? ['box', request.like?.sha ?? null, !!host.chooseMask] : [])])).digest('hex').slice(0, 24);
  const mask_path = join(folder, 'found-' + key + '.png'), record = join(folder, 'found-' + key + '.json');
  const part = 'part' in checked ? String(request.part).trim().slice(0, NAME_LIMIT) : null;
  try {                                                   // the same request on the same view: at once, no model
    const kept = JSON.parse(await readFile(record, 'utf8'));
    await stat(mask_path);
    return { found_on: 'canvas', ...kept, revision: view.revision ?? null, part, mask_path, cached: true, ms: { view: viewMs, locate: 0, shapes: 0, total: elapsed(started) } };
  } catch { /* not found before */ }

  const view_w = pixels.width, view_h = pixels.height, kx = view_w / view.width, ky = view_h / view.height;
  const data = pixels.data instanceof Uint8Array ? pixels.data : new Uint8Array(pixels.data);
  let prompts: Point[][], locateMs = 0, undecided = false;
  // A named part (on the canvas or the placed goal): a vision model's box, the shapes model asked that one box (a thin or
  // partly hidden part has no cell to point at). Its outline is kept inside the box grown a little. No box: not found.
  let boxed: { union: Uint8Array; score: number; model?: string; box: Rect; seeds: number[][]; plain: boolean; by: 'box' | 'points'; asked: number } | null = null;
  if (boxing) {
    const locating = performance.now();
    const given = await host.box!(checked.part, { width: view_w, height: view_h, data }, request.like?.pixels ?? null, host.signal).catch(error => { if (host.signal?.aborted) throw error; return null; });
    locateMs = elapsed(locating);
    if (given) {
      const [x0, y0, x1, y1] = boxPixels(given.box, view_w, view_h), box: Rect = [x0, y0, x1 - x0, y1 - y0];
      if (box[2] >= 2 && box[3] >= 2) {
        const grow = Math.round(BOX_GROW * Math.max(box[2], box[3]));
        // One prompt's outline, kept inside the box grown a little. It must span the box and fill some of it: specks
        // scattered in it, a piece of the part, or something else altogether is no outline (a thin or soft part the shapes
        // model cannot outline on an underpainting: live 2026-11-23, the bridge's box was exact and the outline in it a few
        // specks).
        const outline = async (prompt: { box: Rect } | { points: Point[] }) => {
          host.signal?.throwIfAborted();
          const found = await findShape(host, `canvas:${sha.slice(0, 24)}`, { width: view_w, height: view_h, data }, prompt).catch(error => {
            if ((error as { code?: unknown }).code === 'empty' || /No shape was found/.test((error as Error).message)) return null; throw error; });
          if (!found) return null;
          // The model's candidates compete: the judge's pick is tried first, then the best-scored one.
          let order: FoundCandidate[] = [{ score: found.result.score, bounds: found.bounds, data: found.data }];
          const distinct = found.candidates ? distinctCandidates(found.candidates) : [];
          if (host.chooseMask && distinct.length >= 2) {
            let pick: number | null = null;
            try { pick = await host.chooseMask(part ?? checked.part, { width: view_w, height: view_h, data }, distinct.map(c => ({ index: c.index, score: c.score, bounds: c.bounds, mask: c.data })), host.signal); }
            catch (error) { if (host.signal?.aborted) throw error; }
            const chosen = pick === null ? undefined : distinct.find(c => c.index === pick);
            if (!chosen) undecided = true;       // no opinion: this result is not kept for a later find, when the judge may answer
            if (chosen && chosen.index !== 0) order = [chosen, ...order];
          }
          for (const candidate of order) {
            const kept = keepInBox(candidate);
            if (kept) return kept;
          }
          return null;
        };
        const keepInBox = (found: FoundCandidate) => {
          const union = new Uint8Array(view_w * view_h);
          if (leakShare(found, [[x0, y0, x1, y1]], view_w, view_h) < IN_BOX) return null;
          const [bx, by, bw, bh] = found.bounds;
          for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
            const x = bx + i, y = by + j;
            if ((found.data[j * bw + i] ?? 0) >= 128 && x >= x0 - grow && x < x1 + grow && y >= y0 - grow && y < y1 + grow) union[y * view_w + x] = 255;
          }
          const kept = sizeablePieces(union, view_w, view_h);
          const span = kept.count ? Math.max(0, Math.min(kept.box[2], x1) - Math.max(kept.box[0], x0)) * Math.max(0, Math.min(kept.box[3], y1) - Math.max(kept.box[1], y0)) / (box[2] * box[3]) : 0;
          return span < BOX_SPAN || kept.count < BOX_THIN * box[2] * box[3] ? null : { union, seeds: kept.seeds, score: found.score };
        };
        // The box first; then the points the model put on the part itself, all in one prompt; then the box itself is the
        // area, and says so (outline: 'box').
        const on = (given.points ?? []).map(([u, v]) => [Math.min(view_w - 1, u * view_w), Math.min(view_h - 1, v * view_h), 1] as Point)
          .filter(([x, y]) => x >= x0 && x < x1 && y >= y0 && y < y1);
        let by: 'box' | 'points' = 'box', got = await outline({ box });
        if (!got && on.length) { by = 'points'; got = await outline({ points: on }); }
        const union = got?.union ?? new Uint8Array(view_w * view_h);
        if (!got) for (let y = y0; y < y1; y++) union.fill(255, y * view_w + x0, y * view_w + x1);
        boxed = { union, score: got?.score ?? 0, box, seeds: got?.seeds ?? [[(x0 + x1) / 2, (y0 + y1) / 2, 1]], plain: !got, by, asked: on.length && (!got || by === 'points') ? 2 : 1,
          ...(given.model ? { model: given.model } : {}) };
      }
    }
  }
  if (boxed) prompts = [];
  else if ('points' in checked) prompts = [checked.points.map(([x = 0, y = 0, label = 1]) => [Math.min(view_w, x * kx), Math.min(view_h, y * ky), label] as Point)];
  else throw new FindError('not_found', `I could not see ${part} on the painting. Try another name for it, or select it with the Freehand tool.`);
  const shaping = performance.now(), union = boxed?.union ?? new Uint8Array(view_w * view_h), scores: number[] = boxed ? [boxed.score] : [];
  const studyKey = `${goal ? 'goal' : 'canvas'}:${sha.slice(0, 24)}`;   // canvasShape's key for the view: one study per picture
  const seeds = boxed ? boxed.seeds : prompts.flatMap(prompt => prompt.filter(point => point[2] === 1)) as number[][];
  const asked: ({ points: Point[] } | { box: Rect })[] = boxed ? Array.from({ length: boxed.asked }, () => ({ box: boxed!.box })) : [];
  /** One clicked point's outline, merged. */
  const ask = async (prompt: { points: Point[] }): Promise<void> => {
    host.signal?.throwIfAborted();
    asked.push(prompt);
    let found: Found;
    try { found = await findShape(host, studyKey, { width: view_w, height: view_h, data }, prompt); }
    catch (error) { if ((error as { code?: unknown }).code === 'empty' || /No shape was found/.test((error as Error).message)) return; throw error; }
    const [bx, by, bw, bh] = found.bounds;
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const k = (by + j) * view_w + bx + i;
      if ((found.data[j * bw + i] ?? 0) >= 128) union[k] = 255;
    }
    scores.push(found.result.score);
  };
  for (const points of prompts) await ask({ points });
  cleanMask(union, view_w, view_h, seeds);
  const shapesMs = elapsed(shaping);
  const merged = goal ? mapToCanvas(union, { width: view_w, height: view_h }, view, goalMapping(goal, { width: view_w, height: view_h }), goal.placement.target)
    : toCanvas(union, { width: view_w, height: view_h }, view);
  if (!merged) throw new FindError('not_found', part ? `No outline of ${part} was found. ${FREEHAND}` : 'No shape was found there. Click on the part itself.');
  await mkdir(folder, { recursive: true });
  await writeFile(mask_path, encodePlane({ width: merged.bounds[2], height: merged.bounds[3], data: merged.data }));
  const score = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length * 100) / 100;
  const result: Omit<FoundArea, 'part' | 'mask_path' | 'cached' | 'ms'> = { bounds: merged.bounds, canvas: [view.width, view.height],
    share: Math.round(merged.inside / (view.width * view.height) * 10000) / 10000, score, prompts: asked.length, kept: scores.length,
    revision: view.revision ?? null, found_on: goal ? 'goal' : 'canvas',
    ...(boxed ? { located: 'box' as const, ...(boxed.plain ? { outline: 'box' as const } : boxed.by === 'points' ? { outline: 'points' as const } : {}), located_box: [Math.round(boxed.box[0] / kx), Math.round(boxed.box[1] / ky), Math.round(boxed.box[2] / kx), Math.round(boxed.box[3] / ky)] as Rect, ...(boxed.model ? { located_by: boxed.model } : {}) } : {}),
    looked_at: [view_w, view_h],
    ...(!boxed && score < UNSURE ? { note: `The outline is uncertain (score ${score}): adjust it with Freehand (Shift adds, Alt subtracts), or click again.` } : {}) };
  if (!undecided) {                                      // a find whose judge had no opinion is not remembered
    const temporary = record + '.' + process.pid;
    await writeFile(temporary, JSON.stringify(result)); await rename(temporary, record);
  }
  await pruneFound(folder);
  return { ...result, part, mask_path, cached: false, ms: { view: viewMs, locate: locateMs, shapes: shapesMs, total: elapsed(started) } };
}

/** A found area's mask, read back (only from the chat folder's .shapes). */
export async function readFound(directory: string, found: { mask_path: unknown; bounds: number[] }): Promise<{ width: number; height: number; data: Uint8Array }> {
  if (!foundPath(directory, found.mask_path)) throw new Error('A found area is read only from this chat folder’s .shapes.');
  const [, , w = 0, h = 0] = found.bounds;
  return decodePlane(await readFile(found.mask_path), { width: w, height: h });
}

/** "Found the sky in 2.4 s" with what took the time, for the status line. */
export function timingLine(found: FoundArea): string {
  const s = (ms: number) => (ms / 1000).toFixed(1) + ' s', what = found.part ?? 'the part you clicked';
  if (found.cached) return `Found ${what} again at once (this painting has not changed since).`;
  const parts = [found.part ? `locating ${s(found.ms.locate)}` : '', `shapes model ${s(found.ms.shapes)}`].filter(Boolean).join(', ');
  return `Found ${what} in ${s(found.ms.total)} (${parts}): ${Math.max(1, Math.round(found.share * 100))}% of the canvas.`;
}
