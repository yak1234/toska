// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Repaint from asset (openspec repaint-from-asset; the artist, 2026-11-16): "repaint the tower from this image". The
// underpainting on the canvas says where the part is, the asset says what it looks like, and the canvas's outline wins.
// One tool, and the host runs every step of it, so the painter cannot wander off to an image model (chat c6928c35 made
// two AI images for a part the artist had attached a picture of):
//
//   1. the part's area on the canvas: the one set, or the area question ask_for_selection asks ("Is this the tower?",
//      the shapes model's outline selected on the painting); the call ends there and is made again after the answer;
//   2. the same part in the asset, by the shapes model (null: the asset is its part all over, a sky filling its frame);
//   3. the fit, measured before any paint (asset-fit.ts); a poor one paints nothing and says why. An asset too small is
//      sharpened once first when the host can;
//   4. an asset that is its part all over takes the canvas's light and a soft edge first (asset-light.ts);
//   3b. a study that does not fit as it is (other proportions, another view, its part not found in it) is redrawn (8.12;
//      the artist, 2026-11-24: "why not just have it do a photo edit for each one", as Istanbul was painted): the canvas
//      around the area and the study go to the image model, which repaints the part where it is, in the canvas's view,
//      with the study's detail; the result is painted inside the area only. The artist's AI image allowance decides;
//   5. the fitted picture kept in the chat as a reference of its own and transferred onto the area's box with the
//      reference transfer as it is (it skips see-through pixels and keeps to the artist's area).
//
// The studio's calls come in as a small host, so this module imports no .mjs.
import { Type, type Static } from 'typebox';
import type { AgentToolResult, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { keepLight } from './asset-light.ts';
import { fillHoles, fitAsset, isBox, matchPieces, measureFit, pieces, shapeInto, FITTED_PIXELS, MAX_SCALE, MAX_UNEVEN, MIN_OVERLAP, type Fit, type Rgba, type Shape } from './asset-fit.ts';

/** A found part covering at least this share of its asset is the asset all over (a sky filling its frame): used whole. */
export const ASSET_WHOLE = 0.85;
/** Pieces matched one by one are painted only when they are at least this share of the area, and of the asset's part. */
export const PIECES_MOST = 0.5;
/** A redraw's crop: the area's box grown by this share of its longer side each way (what stands around the part tells the
 * image model where it is and in what light). */
export const REDRAW_GROW = 0.2;
/** A redraw enlarged more than this over its crop is sharpened first when the host can (as MAX_SCALE for a study). */
export const REDRAW_SHARPEN_ABOVE = 2;
/** The image model's picture of the crop, or why it was not asked (the allowance). */
export type Redrawn = { picture: Rgba; model?: string; cost?: number | null; sharpened?: boolean } | { refused: string };
export type AssetRef = { id: string; name?: string; width: number; height: number };
/** An area on the canvas: the artist's Paint only here area, or a found outline (bounds in canvas pixels, its mask file). */
export type CanvasArea = { bounds: number[]; mask_path: string; name?: string | null };
type Result = AgentToolResult<unknown>;
export type Recipe = { name: string; reference_id: string; preset: string; source: number[]; target: number[] };

export type RepaintHost = {
  /** An attached reference or asset of the chat, or null. */
  reference(id: string): AssetRef | null;
  /** Whether this is the goal picture the whole underpainting was transferred from (its parts are painted by a scoped transfer). */
  placedGoal?(reference: AssetRef): Promise<boolean>;
  /** The artist's Paint only here area, when one is set. */
  area(): CanvasArea | null;
  /** The area question for `part` (paint-only-here.ts askForArea). */
  ask(part: string): Promise<{ asked: boolean; adopted?: CanvasArea; negated?: boolean; reply: string }>;
  /** The artist answered the area question for `part` without an area (Paint everywhere). */
  passed(part: string): boolean;
  /** The shapes model's outline of `part` on the canvas, or null. */
  propose(part: string): Promise<CanvasArea | null>;
  /** An area's shape, read from its mask file. */
  shape(area: CanvasArea): Promise<Shape>;
  /** The part's shape in the asset's own pixels; null when the asset is that part all over. Throws when it is not found. */
  findInAsset(reference: AssetRef, part: string, signal?: AbortSignal): Promise<Shape | null>;
  pixels(reference: AssetRef): Promise<Rgba>;
  /** The asset sharpened (its larger picture), or null when it cannot be. */
  sharpen?(reference: AssetRef, signal?: AbortSignal): Promise<AssetRef | null>;
  /** The fitted picture kept in the chat as a reference of its own. */
  keep(reference: AssetRef, part: string, picture: Rgba): Promise<AssetRef>;
  /** The reference transfer (paint_from_reference). */
  transfer(id: string, recipe: Recipe, signal?: AbortSignal): Promise<Result>;
  /** The canvas over `crop` (canvas pixels) redrawn by an image model with the asset's detail, the part kept where it is.
   * `refused`: the artist's AI image allowance does not permit it, in words for them. Null: this host cannot. */
  redraw?(asset: AssetRef, part: string, crop: number[], signal?: AbortSignal): Promise<Redrawn | null>;
  /** One area was repainted from the asset: the host keeps it from the passes that read the goal (repaint-kept.ts). */
  painted?(done: { part: string; asset: string; fitted: AssetRef; bounds: number[] }): void;
  /** The fit was refused and nothing was painted: the host lets the move end without painting. */
  refused?(why: string): void;
  /** The canvas's size, for where an area sits on it. */
  canvas?(): [number, number] | null;
  /** The canvas as it is over `bounds` (any size: its preview will do), for the light an asset takes (asset-light.ts). */
  canvasPixels?(bounds: number[]): Promise<Rgba | null>;
  emit(event: Record<string, unknown>): void;
  record?(event: Record<string, unknown>): void;
};

const schema = Type.Object({
  reference_id: Type.String({ minLength: 1, maxLength: 200, description: 'The attached asset or reference to repaint from.' }),
  part: Type.String({ minLength: 1, maxLength: 60, description: 'The part, as the artist said it: "the tower", "the car", "the sky".' }),
  preset: Type.String({ minLength: 1, maxLength: 200, description: 'The brush preset for the dabs, as paint_from_reference takes it.' }),
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 80, description: 'A name for the layers; by default the part and the asset.' })),
}, { additionalProperties: false });
type Args = Static<typeof schema>;

const inside = (shape: Shape) => { let n = 0; for (let i = 0; i < shape.data.length; i++) if (shape.data[i]! >= 128) n++; return n; };
const round2 = (value: number) => Math.round(value * 100) / 100;
const reply = (text: string, details: Record<string, unknown> = {}): Result => ({ content: [{ type: 'text', text }], details });
const NO_IMAGE = 'Do not call make_asset in its place unless the artist asks for an AI image.';

/** The steps of one repaint (see the head of this file). */
export async function repaintFromAsset(host: RepaintHost, id: string, args: Args, signal?: AbortSignal): Promise<Result> {
  let asset = host.reference(args.reference_id);
  if (!asset) throw new Error('Use an attached reference or asset ID.');
  const part = args.part.trim().slice(0, 60), label = asset.name ?? asset.id;
  if (await host.placedGoal?.(asset).catch(() => false)) return reply(`${label} is the goal picture the underpainting was transferred from, already in place on the canvas: `
    + `paint ${part} from it with paint_from_reference inside its area (ask_for_selection first), then paint_finish and paint_accents there.`, { goal: true });
  let area = host.area();
  if (!area && !host.passed(part)) {
    const outcome = await host.ask(part);
    if (outcome.asked) return reply(`${outcome.reply} When the artist has answered, call repaint_from_asset again with the same arguments.`, { asked: true });
    if (outcome.negated) return reply(outcome.reply, { negated: true });
    area = outcome.adopted ?? null;
  }
  // No area (the artist chose Paint everywhere, or Autopilot does not stop): the found outline is the shape to fit into.
  area ??= await host.propose(part).catch(() => null);
  if (!area) return reply(`Repaint from asset needs ${part}’s area on the painting, and the shapes model did not find it. Ask the artist to select it (ask_for_selection), `
    + `then call repaint_from_asset again. ${NO_IMAGE}`, { needs_area: true });
  // An area that is a plain box (a rectangular selection, or the box Find it gives for a thin or soft part the shapes
  // model could not outline) says where the part is and how large; its outline is then the asset's own, stretched onto
  // the box (live 2026-11-23: the bridge's box was exact, the outline found in it a speck).
  const given = await host.shape(area), boxed = isBox(given), where = area;
  let onCanvas = given;
  // The redraw (3b). A Result: it was painted. A string: it may not be made, and why. Null: no redraw here, or it failed.
  const redraw = async (why: string): Promise<Result | string | null> => {
    if (!host.redraw) return null;
    const from = asset as AssetRef, crop = redrawCrop(where.bounds, host.canvas?.() ?? null), note = { type: 'repaint_redraw', part, asset: from.id, why, crop };
    let made: Redrawn | null;
    try { made = await host.redraw(from, part, crop, signal); }
    catch (error) { signal?.throwIfAborted(); host.record?.({ ...note, painted: false, message: String((error as Error).message).slice(0, 200) }); return null; }
    if (!made) return null;
    if ('refused' in made) { host.record?.({ ...note, painted: false, refused: made.refused }); return made.refused; }
    const fitted = await host.keep(from, part, redrawnInto(made.picture, crop, given));
    const recipe: Recipe = { name: (args.name ?? `${part} from ${label}`).slice(0, 76), reference_id: fitted.id, preset: args.preset, source: [0, 0, fitted.width, fitted.height], target: crop };
    const result = await host.transfer(id, recipe, signal);
    host.painted?.({ part, asset: label, fitted, bounds: where.bounds.slice(0, 4) });
    host.record?.({ ...note, painted: true, picture: [made.picture.width, made.picture.height], ...(made.model ? { model: made.model } : {}), ...(made.cost != null ? { cost: made.cost } : {}), ...(made.sharpened ? { sharpened: true } : {}) });
    host.emit({ type: 'action', seconds: 0, message: `${label} does not fit ${part} on the painting as it is (${why}), so the image model redrew ${part} where it is from it, and that was painted inside its area.` });
    return { content: [...result.content, { type: 'text', text: JSON.stringify({ repainted: { part, asset: label, redrawn: `${label} did not fit as it is (${why}): the image model redrew ${part} in place from it, and only its area was painted. Say so in your reply`,
      note: 'The canvas’s outline was kept: only this area changed. This paint is finished as it is: do not run paint_finish, surface, edge or refine passes over it (they read the underpainting and would blur it back). End the move.' } }) }],
      details: { ...(result.details as object), repaint: { part, asset: from.id, redrawn: true, crop } } };
  };
  const notAllowed = (refusal: string | null) => refusal ? ` The image model could redraw it in place from ${label}, but ${refusal}` : '';

  const find = async (from: AssetRef): Promise<Shape | null | Error> => {
    try {
      const found = await host.findInAsset(from, part, signal), filled = found && fillHoles(found);
      if (!filled || boxed) return filled;
      // The underpainting's outline wins. The part in its image came back as a plain box (`box`: the shapes model could
      // not outline it there), or it was located there by a vision model's box (`boxed`) and its outline is another shape
      // than the area's while the two boxes have the same proportions (live 2026-11-23: the woman fills her study, and the
      // outline found in it was her fur collar and a patch of background, 39% of her shape on the painting): the area's
      // outline, stretched onto the part's box in the image, is the part's.
      const marks = found as { box?: boolean; boxed?: boolean }, fit = marks.box || !marks.boxed ? null : measureFit(filled, given, from);
      if (!marks.box && !(fit && fit.overlap < MIN_OVERLAP && fit.uneven <= MAX_UNEVEN)) return filled;
      host.record?.({ type: 'repaint_outline', part, asset: from.id, from: 'area', ...(fit ? { overlap: fit.overlap, uneven: fit.uneven } : { box: true }) });
      return shapeInto(given, filled.bounds);
    } catch (error) { signal?.throwIfAborted(); return error as Error; }
  };
  let inAsset = await find(asset);
  const notFound = async () => {
    const again = await redraw(`${part} was not found in it`);
    if (again !== null && typeof again !== 'string') return again;
    const said = typeof again === 'string' ? again : null;
    host.emit({ type: 'action', seconds: 0, message: `I could not find ${part} in ${label}, so nothing was painted from it.${notAllowed(said)}` });
    return reply(`The shapes model could not find ${part} in ${label}. Nothing was painted.${notAllowed(said)} Tell the artist; they can name the part as it appears in that image, `
      + `or cut it out themselves (the reference’s Select a part in Krita). ${NO_IMAGE}`, { not_found: true });
  };
  if (inAsset instanceof Error) return notFound();
  // An asset that is its part all over (a sky, water, a wall) has no outline of its own to keep, and the area's shape
  // cuts it: a window of it with the area's proportions is taken, never a stretch, from the side of the asset the area is
  // on in the canvas (a sky at the top takes the asset's top). Only its size then decides (live 2026-11-23: the sky
  // asset was refused as "stretched 2.48 times" for the band of sky on the painting).
  let whole: Shape | null = null;
  const measure = (from: AssetRef, found: Shape | null): Fit => {
    whole = null; onCanvas = found && boxed ? shapeInto(found, given.bounds) : given;
    if (found) return measureFit(found, onCanvas, from);
    const view = assetWindow(from, onCanvas.bounds, host.canvas?.() ?? null), fit = measureFit(view, onCanvas, from), small = fit.scale > MAX_SCALE;
    whole = view;
    return { ...fit, uneven: 1, fits: !small, why: small ? `it is too small for this area (enlarged ${fit.scale.toFixed(2)} times, it would be painted blurred)` : null };
  };
  let fit: Fit = measure(asset, inAsset);
  if (!fit.fits && fit.scale > MAX_SCALE && fit.why?.includes('too small') && host.sharpen) {
    // The size before: the host may sharpen the chat's own record in place (live 2026-11-23: it did, the size was compared
    // with itself, and a sharpened sky stayed "too small").
    const was = asset.width, sharper = await host.sharpen(asset, signal).catch(() => null);
    if (sharper && sharper.width > was) {
      asset = sharper; inAsset = await find(asset);
      if (inAsset instanceof Error) return notFound();
      fit = measure(asset, inAsset);
    }
  }
  const window = (whole as Shape | null)?.bounds ?? null;
  // One name, several things (a facade and a tower; the tower with a slice of what stands beside it): each piece of the
  // asset's part is fitted to the piece of the area it matches, and the area's other pieces keep their paint.
  type Pair = { part: Shape | null; area: Shape; fit: Fit };
  let turnedAway: Record<string, number> | null = null;
  let pairs: Pair[] = fit.fits ? [{ part: inAsset ?? (whole as Shape | null), area: onCanvas, fit }] : [], left = 0;
  if (!pairs.length && inAsset) {
    const matched = matchPieces(pieces(inAsset), pieces(onCanvas));
    pairs = matched.pairs; left = pairs.length ? matched.areaLeft.length : 0;
    // The matched pieces must be most of the area and most of the asset's part: one small piece that happens to have the
    // shape is not the element (live 2026-11-23, twelve elements: the car's area came back as most of the lower canvas,
    // one small piece of it matched, and a tiny car was painted bottom left).
    if (pairs.length) {
      const area_share = round2(pairs.reduce((sum, pair) => sum + inside(pair.area), 0) / Math.max(1, inside(onCanvas)));
      const part_share = round2(pairs.reduce((sum, pair) => sum + inside(pair.part as Shape), 0) / Math.max(1, inside(inAsset)));
      if (area_share < PIECES_MOST || part_share < PIECES_MOST) {
        turnedAway = { area_share, part_share, pieces: pairs.length };
        fit = { ...fit, why: `${fit.why ?? 'it does not fit'}; the piece${pairs.length === 1 ? '' : 's'} of it that did match ${area_share < PIECES_MOST
          ? `cover${pairs.length === 1 ? 's' : ''} only ${Math.round(area_share * 100)}% of the area` : `${pairs.length === 1 ? 'is' : 'are'} only ${Math.round(part_share * 100)}% of it in the image`}` };
        pairs = []; left = 0;
      }
    }
  }
  host.record?.({ type: 'repaint_fit', part, asset: asset.id, ...fit, whole: !inAsset, ...(boxed && inAsset ? { boxed: true } : {}), ...(window ? { window } : {}), area: area.bounds,
    pieces: pairs.map(pair => ({ area: pair.area.bounds, overlap: pair.fit.overlap, covered: pair.fit.covered, uneven: pair.fit.uneven, scale: pair.fit.scale })), left, ...(turnedAway ? { turned_away: turnedAway } : {}) });
  if (!pairs.length) {
    const again = await redraw(fit.why ?? 'it does not fit');
    if (again !== null && typeof again !== 'string') return again;
    const said = typeof again === 'string' ? again : null;
    host.refused?.(fit.why ?? 'it does not fit');
    host.emit({ type: 'action', seconds: 0, message: `${label} does not fit ${part} on the painting: ${fit.why}. Nothing was painted.${notAllowed(said)}` });
    return reply(`${label} does not fit ${part} on the painting: ${fit.why}${turnedAway ? '' : ', and no piece of it matched a piece of the area'}. Nothing was painted.${notAllowed(said)} ${JSON.stringify({ fit })} `
      + `Tell the artist plainly; they can adjust the area, name one thing in it, choose another image, or ask for it to be painted by hand. ${NO_IMAGE}`, { fit, painted: false });
  }

  const pixels = await host.pixels(asset), content: Result['content'] = [], repainted: Record<string, unknown>[] = [];
  let details: Record<string, unknown> = {};
  for (const [index, pair] of pairs.entries()) {
    // An asset that is its part all over takes the canvas's light and a soft edge (8.7); a found part keeps its own.
    const seen = inAsset ? null : await host.canvasPixels?.(pair.area.bounds.slice(0, 4)).catch(() => null) ?? null;
    if (!inAsset) host.record?.({ type: 'repaint_light', part, kept: !!seen, ...(seen ? { view: [seen.width, seen.height] } : {}) });
    const own = fitAsset(pixels, pair.part, pair.area), picture = seen ? keepLight(own, seen, pair.area) : own, fitted = await host.keep(asset, part, picture);
    const recipe: Recipe = { name: (args.name ?? `${part} from ${label}`).slice(0, 76) + (pairs.length > 1 ? ` ${index + 1}` : ''), reference_id: fitted.id, preset: args.preset,
      source: [0, 0, fitted.width, fitted.height], target: pair.area.bounds.slice(0, 4) };
    const result = await host.transfer(index ? `${id}-${index + 1}` : id, recipe, signal);
    content.push(...result.content); details = { ...(result.details as object) };
    host.painted?.({ part, asset: label, fitted, bounds: recipe.target });
    repainted.push({ area: pair.area.bounds, fitted: fitted.id, fit: pair.fit, ...(seen ? { light: true } : {}) });
  }
  if (left) host.emit({ type: 'action', seconds: 0, message: `${left} separate piece${left === 1 ? '' : 's'} of the area matched nothing in ${label} and kept ${left === 1 ? 'its' : 'their'} paint.` });
  return { content: [...content, { type: 'text', text: JSON.stringify({ repainted: { part, asset: label, pieces: repainted,
    ...(left ? { left_as_it_was: `${left} separate piece${left === 1 ? '' : 's'} of the area matched nothing in the image: say so in your reply` } : {}),
    note: 'The canvas’s outline was kept: only this area changed. This paint is finished as it is: do not run paint_finish, surface, edge or refine passes over it (they read the underpainting and would blur it back). End the move.' } }) }],
    details: { ...details, repaint: { part, asset: asset.id, pieces: repainted, left } } };
}

/** What the image model is asked for a redraw: its first image is the canvas's crop, its second the study. */
export const redrawPrompt = (part: string): string => { const name = part.trim().replace(/[.?!]+$/, ''); return `The first image is a crop of a painting in progress (a soft underpainting). The second image is a detailed study of ${name}. `
  + `Repaint ${name} in the first image with the detail, colours and materials of the study, keeping it exactly where it is in the first image: the same position, size, outline, viewing angle and light. `
  + 'Keep everything else in the first image as it is, whatever stands in front of it included, and keep the same painted brushwork. Output the first image at the same framing.'; };
/** The crop a redraw is made over: the area's box with what is around it (REDRAW_GROW), inside the canvas. */
export function redrawCrop(bounds: number[], canvas: [number, number] | null): number[] {
  const [x, y, w, h] = bounds as [number, number, number, number], grow = Math.round(Math.max(w, h) * REDRAW_GROW);
  const left = Math.max(0, x - grow), top = Math.max(0, y - grow), right = Math.min(canvas?.[0] ?? Infinity, x + w + grow), bottom = Math.min(canvas?.[1] ?? Infinity, y + h + grow);
  return [left, top, right - left, bottom - top];
}
/** The redrawn crop as the picture to transfer onto it: in the crop's proportions (the image model's own size, never
 * larger than the crop or FITTED_PIXELS), see-through everywhere but inside the area, so only the area is painted. */
export function redrawnInto(picture: Rgba, crop: number[], area: Shape): Rgba {
  const [cx, cy, cw, ch] = crop as [number, number, number, number], [ax, ay, aw, ah] = area.bounds, reduce = Math.max(1, cw / picture.width, Math.sqrt(cw * ch / FITTED_PIXELS));
  const width = Math.max(1, Math.round(cw / reduce)), height = Math.max(1, Math.round(ch / reduce)), data = new Uint8Array(width * height * 4), source = picture.data;
  for (let y = 0; y < height; y++) {
    const fy = Math.min(picture.height - 1, Math.max(0, (y + 0.5) / height * picture.height - 0.5)), j0 = Math.floor(fy), j1 = Math.min(picture.height - 1, j0 + 1), ty = fy - j0;
    const my = Math.floor(cy + (y + 0.5) / height * ch) - ay;
    for (let x = 0; x < width; x++) {
      const mx = Math.floor(cx + (x + 0.5) / width * cw) - ax, out = (y * width + x) * 4;
      if (mx < 0 || my < 0 || mx >= aw || my >= ah || area.data[my * aw + mx]! < 128) continue;
      const fx = Math.min(picture.width - 1, Math.max(0, (x + 0.5) / width * picture.width - 0.5)), i0 = Math.floor(fx), i1 = Math.min(picture.width - 1, i0 + 1), tx = fx - i0;
      const a = (j0 * picture.width + i0) * 4, b = (j0 * picture.width + i1) * 4, c = (j1 * picture.width + i0) * 4, d = (j1 * picture.width + i1) * 4;
      for (let k = 0; k < 3; k++) data[out + k] = Math.round((source[a + k]! * (1 - tx) + source[b + k]! * tx) * (1 - ty) + (source[c + k]! * (1 - tx) + source[d + k]! * tx) * ty);
      data[out + 3] = 255;
    }
  }
  return { width, height, data };
}

/** The part of a whole asset that goes into an area: the largest window with the area's proportions, on the side of the
 * asset where the area sits in the canvas (centred when the canvas is not known). */
export function assetWindow(asset: { width: number; height: number }, bounds: number[], canvas: [number, number] | null): Shape {
  const [bx, by, bw, bh] = bounds as [number, number, number, number], wide = bw / bh > asset.width / asset.height;
  const w = Math.max(1, Math.round(wide ? asset.width : asset.height * bw / bh)), h = Math.max(1, Math.round(wide ? asset.width * bh / bw : asset.height));
  const side = (at: number, size: number, of: number | undefined) => of && of > size ? Math.min(1, Math.max(0, at / (of - size))) : 0.5;
  const x = Math.round((asset.width - w) * side(bx, bw, canvas?.[0])), y = Math.round((asset.height - h) * side(by, bh, canvas?.[1]));
  return { bounds: [x, y, w, h] as Shape['bounds'], data: new Uint8Array(w * h).fill(255) };
}

export function repaintTools(host: RepaintHost): ToolDefinition<any, unknown>[] {
  return [{
    name: 'repaint_from_asset', label: 'Repainting from an asset', executionMode: 'sequential', parameters: schema,
    description: 'When the artist names an attached image for one part of the painting ("paint the buildings with this reference", "repaint the tower from '
      + '02-historic-buildings"): repaint that part from the image in brush strokes, where it already is on the canvas. The host does every step: it asks the '
      + 'artist for the part’s area (the shapes model’s outline, selected on the painting) unless one is set, finds the same part in the image, checks that its '
      + 'shape fits the area, and transfers it into the area. An image that does not fit as it is (other proportions, another view) is redrawn in place by the image '
      + 'model from it and painted inside the area, when the artist allows AI images; otherwise nothing is painted and it says why. The canvas’s outline wins: nothing outside the area '
      + 'changes. Use this, never make_asset, for an image the artist attached; the image is never placed as a layer. After the question, stop; call it again '
      + 'with the same arguments once the artist has answered. The repainted area is finished paint: end the move after it; passes that read the goal are refused there.',
    execute: async (id: string, args: Args, signal?: AbortSignal): Promise<Result> => repaintFromAsset(host, id, args, signal),
  }];
}
