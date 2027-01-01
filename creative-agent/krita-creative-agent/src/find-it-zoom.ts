// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Find it, close up (the artist, 2026-12-31: "why can't it find shit easily"). Find it looks at the whole picture at about
// a thousand pixels, so a chair in a café at the end of a corridor is some forty pixels of it; and it gives one outline, so
// "front chair, two tables and second left sconce" came back as the furniture without the lamp (The Briefcase).
//
//   const found = await findZoomed(host, { part });        // a FoundArea, as findArea's; `window` when it was found close up
//
// - something the painting remembers by name (the element registry) is looked for where it is, on the painting itself
//   when it was painted after the goal was placed;
// - otherwise the whole picture first; a small find is looked for again in a window: the smallest recorded place around it
//   (the café, so its lamp is in the window too), else the find with room around it;
// - several things named at once are looked for one by one in that window and joined, only when every one was found;
// - whatever fails close up, the first look stands. Mechanism only: the studio passes the host. No .mjs imports.
import { reduceRgba, type Rgba } from './bounded-image.ts';
import { TIGHTER_WORDS } from './area-check.ts';
import { FindError, type FindRequest, type FoundArea, type Rect } from './find-it.ts';

/** A find whose box is under this share of the canvas is looked for again close up. */
export const SMALL_FIND = 0.04;
/** A recorded place is a window when it holds this share of the find's box and is at most this share of the canvas. */
export const PLACE_HOLDS = 0.8, PLACE_MOST = 0.25;
/** Room around a recorded place, and around a find with no place: shares of its longer side. */
export const PLACE_PAD = 0.1, FIND_PAD = 0.6;
/** Several things are looked for one by one up to this many. */
export const PARTS_MOST = 4;
/** A close-up's longer side is enlarged to this (at most ENLARGE_MOST times): a vision model sees a small picture coarsely. */
export const CLOSE_SIDE = 1280, ENLARGE_MOST = 4;
const CLOSE_PIXELS = 2_000_000;

export type Place = { bounds: Rect; foundation: boolean };
export type ZoomHost = {
  signal?: AbortSignal;
  /** Find it on the whole picture (findArea). */
  find(request: FindRequest): Promise<FoundArea>;
  /** Find it in `window` (canvas pixels, kept on the canvas: `window` of the answer), on the painting or on the goal placed on it. */
  findIn(part: string, window: Rect, on: 'canvas' | 'goal', like: FindRequest['like']): Promise<FoundArea>;
  join(found: readonly FoundArea[]): Promise<{ mask_path: string; bounds: Rect; canvas: [number, number]; share: number }>;
  /** What the painting remembers by this name, and every recorded place. */
  element(name: string): Place | null;
  places(): Rect[];
  /** A close-up that gave nothing, and why (diagnostics): the first look stands. */
  failed?(part: string, error: unknown): void;
};

/** The things a request names: split at commas and at "and", when each side can stand alone ("the black and white cat" is one). */
export function splitParts(name: string): string[] {
  if (name.endsWith(TIGHTER_WORDS)) return [name];            // one part, asked again
  const whole = name.trim(), comma = /[,;]/.test(whole);
  const parts = whole.split(/\s*[,;]\s*(?:and\s+)?|\s+(?:and|&|plus)\s+/i).map(p => p.trim()).filter(Boolean);
  const alone = (p: string) => /^(?:the|a|an|both|two|three|four|his|her|its|their)\s+\S/i.test(p) || /[^s]s$/i.test(p);
  return parts.length < 2 || parts.length > PARTS_MOST || !(comma || parts.every(alone)) ? [whole] : parts;
}

function padded([x, y, w, h]: Rect, pad: number, [cw, ch]: [number, number]): Rect {
  const by = Math.round(pad * Math.max(w, h)), x0 = Math.max(0, x - by), y0 = Math.max(0, y - by);
  return [x0, y0, Math.min(cw, x + w + by) - x0, Math.min(ch, y + h + by) - y0];
}
/** The window a find is looked for again in (canvas pixels). */
export function windowFor(box: Rect, places: readonly Rect[], canvas: [number, number]): Rect {
  const [x, y, w, h] = box, size = w * h;
  const holds = ([px, py, pw, ph]: Rect) => Math.max(0, Math.min(x + w, px + pw) - Math.max(x, px)) * Math.max(0, Math.min(y + h, py + ph) - Math.max(y, py)) >= PLACE_HOLDS * size;
  const place = places.filter(p => p[2] * p[3] >= 1.5 * size && p[2] * p[3] <= PLACE_MOST * canvas[0] * canvas[1] && holds(p)).sort((a, b) => a[2] * a[3] - b[2] * b[3])[0];
  return place ? padded(place, PLACE_PAD, canvas) : padded(box, FIND_PAD, canvas);
}

/** `rect` of a picture cut out, a small one enlarged (bilinear). */
export function closeUp(picture: Rgba, [rx, ry, rw, rh]: Rect): Rgba {
  const x0 = Math.max(0, Math.floor(rx)), y0 = Math.max(0, Math.floor(ry)), w = Math.min(picture.width, Math.ceil(rx + rw)) - x0, h = Math.min(picture.height, Math.ceil(ry + rh)) - y0;
  if (w < 2 || h < 2) throw new Error('The close-up is outside the picture.');
  const scale = Math.min(ENLARGE_MOST, Math.max(1, CLOSE_SIDE / Math.max(w, h))), width = Math.round(w * scale), height = Math.round(h * scale), data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(h - 1, y / scale), j = Math.floor(sy), fy = sy - j, j1 = Math.min(h - 1, j + 1);
    for (let x = 0; x < width; x++) {
      const sx = Math.min(w - 1, x / scale), i = Math.floor(sx), fx = sx - i, i1 = Math.min(w - 1, i + 1), out = (y * width + x) * 4;
      const at = (u: number, v: number, k: number) => picture.data[((y0 + v) * picture.width + x0 + u) * 4 + k] ?? 0;
      for (let k = 0; k < 4; k++) data[out + k] = Math.round((at(i, j, k) * (1 - fx) + at(i1, j, k) * fx) * (1 - fy) + (at(i, j1, k) * (1 - fx) + at(i1, j1, k) * fx) * fy);
    }
  }
  return reduceRgba({ width, height, data }, CLOSE_PIXELS);
}

export async function findZoomed(host: ZoomHost, request: FindRequest): Promise<FoundArea> {
  const name = String(request.part ?? '').trim();
  if (!name || request.points) return host.find(request);
  const started = performance.now();
  const inside = async (part: string, window: Rect, on: 'canvas' | 'goal'): Promise<FoundArea | null> => {
    try { const found = await host.findIn(part, window, on, request.like); return { ...found, window: found.window ?? window }; }
    catch (error) { if (host.signal?.aborted) throw error; host.failed?.(part, error); return null; }
  };
  const total = (found: FoundArea): FoundArea => ({ ...found, part: name, ms: { ...found.ms, total: Math.round(performance.now() - started) } });
  // A part of the placed picture is found as before (below); what was painted since is on the painting only.
  const known = host.element(name);
  if (known && !known.foundation) {
    const canvas: [number, number] = [Infinity, Infinity], found = await inside(name, padded(known.bounds, PLACE_PAD, canvas), 'canvas');
    if (found) return total(found);
  }
  const parts = request.like ? [name] : splitParts(name);
  let first: FoundArea | null = null, failure: unknown = null;
  try { first = await host.find(request); }
  catch (error) { if (host.signal?.aborted || parts.length < 2 || !(error instanceof FindError)) throw error; failure = error; }
  const box = first?.located_box ?? first?.bounds, small = !!first && !!box && box[2] * box[3] < SMALL_FIND * first.canvas[0] * first.canvas[1];
  if (first && !small && parts.length < 2) return first;
  const window = first && small && box ? windowFor(box, host.places(), first.canvas) : null, found: FoundArea[] = [];
  for (const part of parts) {
    // No window (the whole request was large, or not seen at all): each thing on the whole picture, close up in its turn.
    const one = window && first ? await inside(part, window, first.found_on)
      : await findZoomed({ ...host, element: () => null }, { part }).catch(error => { if (host.signal?.aborted) throw error; return null; });
    if (!one) { if (first) return first; throw failure; }
    found.push(one);
  }
  if (found.length === 1) return total(found[0]!);
  const joined = await host.join(found), sum = (key: 'locate' | 'shapes') => found.reduce((n, f) => n + f.ms[key], first?.ms[key] ?? 0);
  const { note: _note, outline: _outline, located_box: _box, window: seen, ...rest } = found[0]!;
  return total({ ...rest, ...joined, score: Math.min(...found.map(f => f.score)), cached: found.every(f => f.cached), ms: { view: found[0]!.ms.view, locate: sum('locate'), shapes: sum('shapes'), total: 0 },
    ...(window && seen ? { window: seen } : {}) });
}
