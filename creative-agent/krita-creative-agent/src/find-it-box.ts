// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Find it by a box (openspec repaint-from-asset 8.10; the artist, 2026-11-23: "can't we work with the large qwen vl that we
// call as well"). The grid of cells it replaced (find-it-locate.ts, now retired from Find it)
// asked a decision model a yes or no a cell; on an underpainting, with no goal picture, it lost thin and partly hidden
// parts (the arched bridge came back as the river, the woman as her head and the car's boot). A vision model trained to point (Qwen3 VL, the planner by default) answers with the part's box
// in one request, and it can be shown the element's own picture beside the painting ("this is what to look for"):
//
//   const locate = boxLocator(async () => reader);                 // reader: folder-study.ts piReader, or null
//   const found = await locate('the arched bridge', view, like);   // { box: [left, top, right, bottom] as 0-1, ms, model, cost } | null
//
// Measured 2026-11-23 on a test underpainting with each of its twelve element studies beside it (qwen3-vl-235b,
// about 2 s and 1,200 input tokens a part): eleven boxes on the part, the bridge and the woman among them; "lamps and
// trees" a box over the left of the street. find-it.ts gives the box to the shapes model as one box prompt, so a thin
// part is outlined from its box, not from points at cell centres; an outline that does not span the box (BOX_SPAN) is
// dropped and the box itself is the area (repaint-from-asset.ts then fits the element's own outline into it).
// hierarchicalBoxLocator refines a small box on a crop of the bounded view at its own resolution. Null whenever there is
// no box (no model, no answer, "not there"): the part is not found; there is no grid fallback. No .mjs imports.
import { encodeRgb } from './shapes/png.ts';
import { reduceRgba } from './bounded-image.ts';
import type { Box, Rgba } from './find-it-locate.ts';
import type { StudyReader } from './folder-study.ts';

/** The painting is shown at most this large. */
export const BOX_PIXELS = 1024 * 1024;
/** The element's own picture is shown at most this large. */
export const BOX_LIKE_PIXELS = 640 * 640;
/** A box under this share of the picture a side is no box. */
export const BOX_MIN = 0.005;
/** The outline is kept inside the box grown by this share of its longer side. */
export const BOX_GROW = 0.08;
/** The outline's own box must cover at least this share of the located box; under it the box itself is the area. */
export const BOX_SPAN = 0.5;
/** And its pixels at least this share of the box (specks scattered across a box span it and are nothing). */
export const BOX_THIN = 0.03;
/** Of an outline in several pieces, those under this share of the largest are dropped. */
export const BOX_PIECE = 0.1;
export const BOX_TIMEOUT_MS = 45_000;

/** `points`: places on the part itself, as proportions of the view (the typed locator gives them). */
export type BoxFound = { box: Box; ms: number; model?: string; cost?: number; points?: [number, number][] };
export type BoxLocator = (part: string, view: Rgba, like: Rgba | null, signal?: AbortSignal) => Promise<BoxFound | null>;

/** The first four numbers in square brackets of a reply, as a box on a 0-1000 scale: [left, top, right, bottom] as 0-1,
 * corners in order, inside the picture; null when there is none or it has no size. */
export function readBox(text: string): Box | null {
  const match = /\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]/.exec(text);
  if (!match) return null;
  const [a, b, c, d] = match.slice(1, 5).map(value => Math.min(1, Math.max(0, Number(value) / 1000))) as [number, number, number, number];
  const box: Box = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  return box[2] - box[0] >= BOX_MIN && box[3] - box[1] >= BOX_MIN ? box : null;
}

export const finderPng = (picture: Rgba, pixels: number) => {
  const shown = reduceRgba(picture, pixels), rgb = new Uint8Array(shown.width * shown.height * 3);
  for (let k = 0; k < shown.width * shown.height; k++) for (let n = 0; n < 3; n++) rgb[k * 3 + n] = shown.data[k * 4 + n] ?? 0;
  return { data: encodeRgb({ width: shown.width, height: shown.height, data: rgb }).toString('base64'), mimeType: 'image/png' };
};

/** A locator that asks a vision model for the part's box on the view, the element's own picture beside it when there is one. */
export function boxLocator(reader: () => Promise<StudyReader | null>): BoxLocator {
  return async (part, view, like, signal) => {
    const started = performance.now(), name = part.trim().replace(/[.?!]+$/, '');
    const read = await reader().catch(() => null);
    if (!read) return null;
    const limit = AbortSignal.timeout(BOX_TIMEOUT_MS);
    try {
      const reply = await read({ signal: signal ? AbortSignal.any([signal, limit]) : limit, images: [
        { label: 'PAINTING: a painting in progress, possibly an early underpainting (soft, without detail).', picture: finderPng(view, BOX_PIXELS) },
        ...(like ? [{ label: `REFERENCE: a separate study of "${name}" as it will look when painted. Its place and size in the painting are not given by this picture.`, picture: finderPng(like, BOX_LIKE_PIXELS) }] : [])],
        prompt: `Locate "${name}" in the PAINTING (the first image): all of it, and as little else as possible. Output only JSON: {"bbox_2d":[x1,y1,x2,y2]} `
          + 'with coordinates relative to the first image on a 0-1000 scale. If it is not in the painting, output {"bbox_2d":null}.' });
      const box = readBox(reply.text);
      return box ? { box, ms: Math.round(performance.now() - started), model: reply.model, cost: reply.cost } : null;
    } catch (error) { if (signal?.aborted) throw error; return null; }
  };
}

/** A request to the typed locator (kritamcp/find_box_helper.py, Pydantic AI in Toska's Python): the pictures as base64. */
export type TypedRequest = { part: string; painting: string; like: string | null };
/** Its answer: the box and points on a 0-1000 scale; or an error. */
export type TypedAnswer = { present?: boolean; box?: number[] | null; points?: number[][]; model?: string; mode?: string; ms?: number; error?: string; message?: string };
/** A locator that asks the typed helper through `ask` (null: it is not there, not set up or did not answer in time). The
 * answer is validated there (Tool Output, temperature 0: the same box each time, live 2026-11-24); here only its scale. */
export function typedLocator(ask: (request: TypedRequest, signal?: AbortSignal) => Promise<TypedAnswer | null>): BoxLocator {
  return async (part, view, like, signal) => {
    const started = performance.now();
    let answer: TypedAnswer | null;
    try { answer = await ask({ part, painting: finderPng(view, BOX_PIXELS).data, like: like ? finderPng(like, BOX_LIKE_PIXELS).data : null }, signal); }
    catch (error) { if (signal?.aborted) throw error; return null; }
    const given = answer?.box;
    if (!answer || answer.error || !answer.present || !Array.isArray(given) || given.length !== 4 || !given.every(Number.isFinite)) return null;
    const box = readBox(JSON.stringify(given));
    if (!box) return null;
    const points = (answer.points ?? []).filter(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))
      .map(([x = 0, y = 0]) => [Math.min(1, Math.max(0, x / 1000)), Math.min(1, Math.max(0, y / 1000))] as [number, number]);
    return { box, points, ms: Math.round(performance.now() - started), ...(answer.model ? { model: answer.model } : {}) };
  };
}
/** A coarse box under this share of the view's area is refined on a crop. */
export const SMALL_BOX_SHARE = 0.15;
/** The crop is the coarse box grown on every side by this share of its longer side. */
export const CROP_PAD_SHARE = 0.5;
/** A view whose longer side is not above this is already looked at near its own resolution: no refinement. */
export const REFINE_MIN_SIDE = 1400;

/** Hierarchical grounding: the view is shown to a model at BOX_PIXELS, so a small part is a few dozen pixels of what it sees.
 * When the coarse box is small and the view has detail to give, the padded view around the box is cut out at its own resolution
 * and `base` asked again on it; its box and points come back in the whole view's 0-1 coordinates. The coarse box stands when
 * the second look fails or finds nothing (an abort is not swallowed). */
export function hierarchicalBoxLocator(base: BoxLocator, opts: { smallShare?: number; padShare?: number; minSide?: number } = {}): BoxLocator {
  const { smallShare = SMALL_BOX_SHARE, padShare = CROP_PAD_SHARE, minSide = REFINE_MIN_SIDE } = opts;
  return async (part, view, like, signal) => {
    const coarse = await base(part, view, like, signal);
    if (!coarse || Math.max(view.width, view.height) <= minSide) return coarse;
    const [l, t, r, b] = coarse.box;
    if ((r - l) * (b - t) >= smallShare) return coarse;
    const pad = padShare * Math.max((r - l) * view.width, (b - t) * view.height);
    const x0 = Math.max(0, Math.floor(l * view.width - pad)), y0 = Math.max(0, Math.floor(t * view.height - pad));
    const x1 = Math.min(view.width, Math.ceil(r * view.width + pad)), y1 = Math.min(view.height, Math.ceil(b * view.height + pad));
    const cw = x1 - x0, ch = y1 - y0;
    if (cw < 2 || ch < 2 || cw * ch >= 0.9 * view.width * view.height) return coarse;
    const data = new Uint8Array(cw * ch * 4);
    for (let y = 0; y < ch; y++) data.set(view.data.subarray(((y0 + y) * view.width + x0) * 4, ((y0 + y) * view.width + x1) * 4), y * cw * 4);
    let fine: BoxFound | null;
    try { fine = await base(part, { width: cw, height: ch, data }, like, signal); }
    catch (error) { if (signal?.aborted) throw error; return coarse; }
    if (!fine) return coarse;
    const back = ([u, v]: [number, number]): [number, number] => [(x0 + u * cw) / view.width, (y0 + v * ch) / view.height];
    const [fa, fb] = back([fine.box[0], fine.box[1]]), [fc, fd] = back([fine.box[2], fine.box[3]]);
    const box: Box = [fa, fb, fc, fd];
    const points = fine.points ? fine.points.map(back) : coarse.points?.filter(([x, y]) => x >= fa && x <= fc && y >= fb && y <= fd);
    const cost = (coarse.cost ?? 0) + (fine.cost ?? 0);
    return { box, ms: coarse.ms + fine.ms, ...(fine.model ?? coarse.model ? { model: (fine.model ?? coarse.model)! } : {}),
      ...(coarse.cost !== undefined || fine.cost !== undefined ? { cost } : {}), ...(points?.length ? { points } : {}) };
  };
}
/** The first locator that gives a box. */
export const firstLocator = (...locators: BoxLocator[]): BoxLocator => async (part, view, like, signal) => {
  for (const locate of locators) { const found = await locate(part, view, like, signal); if (found) return found; }
  return null;
};

/** What the typed helper needs to reach a model: the provider as it knows it, the model's id, the artist's key for it and,
 * for any OpenAI-compatible endpoint, its address. Null without a key (none ships: the artist's own, from Settings) unless
 * the endpoint is the artist's own machine. */
export type FinderTarget = { provider: 'openrouter' | 'openai' | 'anthropic' | 'google' | 'compatible'; model: string; api_key: string; base_url?: string };
export async function finderTarget(model: { provider: string; id: string; baseUrl?: string; api?: string }, key: (provider: string) => Promise<string | null>): Promise<FinderTarget | null> {
  const api_key = await key(model.provider).catch(() => null) ?? '';
  const known = ({ openrouter: 'openrouter', openai: 'openai', anthropic: 'anthropic', google: 'google' } as const)[model.provider as 'openrouter'];
  if (known) return api_key ? { provider: known, model: model.id, api_key } : null;
  if (!model.baseUrl || (model.api && !model.api.startsWith('openai'))) return null;
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(model.baseUrl);
  return api_key || local ? { provider: 'compatible', model: model.id, api_key, base_url: model.baseUrl } : null;
}
