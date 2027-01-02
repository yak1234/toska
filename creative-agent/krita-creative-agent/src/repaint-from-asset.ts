// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Repaint from asset (openspec repaint-from-asset; the artist, 2026-11-16): "repaint the tower from this image". The
// underpainting on the canvas says where the part is, the asset says what it looks like. One tool, and the host runs every
// step of it, so the painter cannot wander off to an image model (chat c6928c35 made two AI images for a part the artist
// had attached a picture of).
//
// Since the unified asset painting (spec 2026-12-07, local-asset-edit.ts) every repaint is a local-crop AI edit; the
// non-AI direct fit (asset-fit.ts measuring the asset's outline against the area, asset-light.ts relighting a whole
// asset) is retired from this path (both modules stay in the tree for their own tests):
//
//   A. a host with the unified flow (`localEdit`, wired by the studio in Task 8) hands the repaint to it: the set area is
//      its region (else the Element Registry or the Finder proposes one in the viewer), the allowance gate, the preview
//      and the Hybrid Crisp paint pass run there, driven by the viewer. The call ends at once and says what is open;
//   B. a host without it (the studio until Task 8) keeps the live tool working with the redraw (8.12; the artist,
//      2026-11-24: "why not just have it do a photo edit for each one"): the part's area (set, or asked with the area
//      question, or the found outline), the canvas around it (REDRAW_GROW) and the study go to the image model, and the
//      result, see-through outside the area, is kept as a reference and transferred onto the crop. With no image model,
//      AI images off, or a failed redraw, nothing is painted and it says why.
//
// The studio's calls come in as a small host, so this module imports no .mjs.
import { Type, type Static } from 'typebox';
import type { AgentToolResult, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { FITTED_PIXELS, type Rgba, type Shape } from './asset-fit.ts';
import { localCrop, type LocalAssetEditRequest, type LocalAssetEditState, type Rect } from './local-asset-edit.ts';
import { placeSchema } from './studio-asset-edit.ts';
export { REDRAW_GROW } from './local-asset-edit.ts';

/** A found part covering at least this share of its asset is the asset all over (a sky filling its frame). Kept for the
 * studio's folder checks; the repaint itself no longer fits whole assets. */
export const ASSET_WHOLE = 0.85;
/** A redraw enlarged more than this over its crop is sharpened first when the host can (local-asset-edit.ts SHARPEN_ABOVE). */
export const REDRAW_SHARPEN_ABOVE = 2;
/** The image model's picture of the crop, or why it was not asked (the allowance). */
export type Redrawn = { picture: Rgba; model?: string; cost?: number | null; sharpened?: boolean } | { refused: string };
export type AssetRef = { id: string; name?: string; width: number; height: number };
/** An area on the canvas: the artist's Paint only here area, or a found outline (bounds in canvas pixels, its mask file). */
export type CanvasArea = { bounds: number[]; mask_path: string; name?: string | null };
type Result = AgentToolResult<unknown>;
export type Recipe = { name: string; reference_id: string; preset: string; source: number[]; target: number[] };
/** The unified flow as the studio offers it: `start` is startLocalAssetEdit over the studio's LocalAssetEditHost, the
 * state kept by the studio for the viewer's answers. */
export type LocalEditOutcome = LocalAssetEditState | { id: string; stage: 'painted'; result: { sharpened?: boolean } } | { id: string; stage: 'failed'; message: string };
/** `painted`: Autopilot ran the edit unattended to its paint (studio-asset-edit.ts autoRun); `failed`: it could not. */
export type LocalEditSeam = { start(request: LocalAssetEditRequest, signal?: AbortSignal): Promise<LocalEditOutcome> };

export type RepaintHost = {
  /** An attached reference or asset of the chat, or null. */
  reference(id: string): AssetRef | null;
  /** Whether this is the goal picture the whole underpainting was transferred from (its parts are painted by a scoped transfer). */
  placedGoal?(reference: AssetRef): Promise<boolean>;
  /** The unified local-crop edit (A); absent, the redraw (B) runs. */
  localEdit?: LocalEditSeam;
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
  /** The redrawn picture kept in the chat as a reference of its own. */
  keep(reference: AssetRef, part: string, picture: Rgba): Promise<AssetRef>;
  /** The reference transfer (paint_from_reference). */
  transfer(id: string, recipe: Recipe, signal?: AbortSignal): Promise<Result>;
  /** The canvas over `crop` (canvas pixels) redrawn by an image model with the asset's detail, the part kept where it is.
   * `refused`: the artist's AI image allowance does not permit it, in words for them. Null: this host cannot. */
  redraw?(asset: AssetRef, part: string, crop: number[], signal?: AbortSignal): Promise<Redrawn | null>;
  /** One area was repainted from the asset: the host keeps it from the passes that read the goal (repaint-kept.ts). */
  painted?(done: { part: string; asset: string; fitted: AssetRef; bounds: number[] }): void;
  /** Nothing was painted: the host lets the move end without painting. */
  refused?(why: string): void;
  /** The canvas's size, for where an area sits on it. */
  canvas?(): [number, number] | null;
  /** Why no AI image may be made for this chat now (the allowance), in words for the artist; null when one may. Checked
   * before the area question, so nothing is asked or searched when the repaint could not be painted. */
  aiRefusal?(): string | null;
  /** Retired with the direct fit (the studio still passes them until Task 8 drops them from tools.mjs). */
  findInAsset?(reference: AssetRef, part: string, signal?: AbortSignal): Promise<Shape | null>;
  pixels?(reference: AssetRef): Promise<Rgba>;
  sharpen?(reference: AssetRef, signal?: AbortSignal): Promise<AssetRef | null>;
  canvasPixels?(bounds: number[]): Promise<Rgba | null>;
  emit(event: Record<string, unknown>): void;
  record?(event: Record<string, unknown>): void;
};

const schema = Type.Object({
  reference_id: Type.String({ minLength: 1, maxLength: 200, description: 'The attached asset or reference to repaint from.' }),
  part: Type.String({ minLength: 1, maxLength: 60, description: 'The part, as the artist said it: "the tower", "the car", "the sky".' }),
  preset: Type.String({ minLength: 1, maxLength: 200, description: 'The brush preset for the dabs, as paint_from_reference takes it.' }),
  place: Type.Optional(placeSchema),
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 80, description: 'A name for the layers; by default the part and the asset.' })),
}, { additionalProperties: false });
type Args = Static<typeof schema>;

const reply = (text: string, details: Record<string, unknown> = {}): Result => ({ content: [{ type: 'text', text }], details });
const NO_IMAGE = 'Do not call make_asset in its place unless the artist asks for an AI image.';
const STOP = 'Stop here and end your turn: the artist answers in the viewer, and the host paints the edit itself (one move, Keep or Undo) after Paint it.';

/** A: the repaint handed to the unified local-crop edit; the call ends at once and says what is open. */
async function handOver(seam: LocalEditSeam, asset: AssetRef, part: string, area: CanvasArea | null, place: Rect | null, signal?: AbortSignal): Promise<Result> {
  const label = asset.name ?? asset.id;
  const state = await seam.start({ part, instruction: place ? `Add ${part} here, from ${label}: the whole of it, standing on its ground, in the light of the scene.` : `Repaint ${part} from ${label}.`, assetIds: [asset.id], entry: 'chat', ...(place ? { place } : {}),
    existingSelection: area ? area.bounds.slice(0, 4) as Rect : null }, signal);
  const details = { local_edit: { id: state.id, stage: state.stage, part, asset: asset.id } };
  if (state.stage === 'painted') return reply(`Repainted ${part} from ${label} inside its area (coarse dabs, Finish and Accents${state.result.sharpened ? ', from a sharpened picture' : ''}). `
    + 'The repainted area is finished: call finish_move.', details);
  if (state.stage === 'failed') return reply(`Nothing was painted: ${state.message} Tell the artist plainly and call finish_move. ${NO_IMAGE}`, details);
  if (state.stage === 'allowance') return reply(`Nothing was painted yet: repainting ${part} from ${label} asks the image model for a local picture, and AI images are off for this chat. `
    + `The artist was shown Enable AI images for this chat. ${STOP} ${NO_IMAGE}`, details);
  if (state.stage === 'region') return reply(`The region viewer is open for ${part}${state.roughBox ? ', with a proposed box' : ': no box was found, so the artist drags one'}. `
    + `The artist confirms the region, then sees a preview of ${part} from ${label}. ${STOP} ${NO_IMAGE}`, details);
  return reply(`A preview of ${part} from ${label} is open in the viewer, made inside its area${state.driftWarning ? ` (warning: ${state.driftWarning})` : ''}. ${STOP} ${NO_IMAGE}`, details);
}

/** The steps of one repaint (see the head of this file). */
export async function repaintFromAsset(host: RepaintHost, id: string, args: Args, signal?: AbortSignal): Promise<Result> {
  const asset = host.reference(args.reference_id);
  if (!asset) throw new Error('Use an attached reference or asset ID.');
  const part = args.part.trim().slice(0, 60), label = asset.name ?? asset.id;
  if (await host.placedGoal?.(asset).catch(() => false)) return reply(`${label} is the goal picture the underpainting was transferred from, already in place on the canvas: `
    + `paint ${part} from it with paint_from_reference inside its area (ask_for_selection first), then paint_finish and paint_accents there.`, { goal: true });
  // A: the viewer asks for the region itself (Stage 1), so the area question is not asked here.
  if (host.localEdit) return handOver(host.localEdit, asset, part, host.area(), (args.place as Rect | undefined) ?? null, signal);
  // B paints only through the image model: with AI images off nothing is asked or searched, and the panel shows the
  // one-click Enable AI images card (asset_edit_allowance) with the call to make again.
  const refusal = host.aiRefusal?.() ?? null;
  if (refusal) {
    const reason = refusal.split(/(?<=\.)\s+/)[0]!;            // its first sentence (the studio's goes on to "paint this by hand")
    host.refused?.(reason);
    host.emit({ type: 'asset_edit_allowance', tool: 'repaint_from_asset', reference_id: asset.id, asset: label, part,
      message: `Repainting ${part} from ${label} needs one AI image (a local picture of that area made from it), and ${reason} Enable AI images for this chat to repaint it.`,
      retry: { tool: 'repaint_from_asset', args: { ...args } } });
    return reply(`Nothing was painted: repainting ${part} from ${label} needs the image model to make a local picture of its area, and ${reason} `
      + `The artist was shown Enable AI images for this chat. Call finish_move and tell the artist plainly; once they enable AI images they can ask again. ${NO_IMAGE}`, { painted: false, allowance: true });
  }
  let area = host.area();
  if (!area && !host.passed(part)) {
    const outcome = await host.ask(part);
    if (outcome.asked) return reply(`${outcome.reply} When the artist has answered, call repaint_from_asset again with the same arguments.`, { asked: true });
    if (outcome.negated) return reply(outcome.reply, { negated: true });
    area = outcome.adopted ?? null;
  }
  // No area (the artist chose Paint everywhere, or Autopilot does not stop): the found outline is the area.
  area ??= await host.propose(part).catch(() => null);
  if (!area) return reply(`Repaint from asset needs ${part}’s area on the painting, and the shapes model did not find it. Ask the artist to select it (ask_for_selection), `
    + `then call repaint_from_asset again. ${NO_IMAGE}`, { needs_area: true });
  // B: the redraw over the area.
  const given = await host.shape(area), crop = localCrop(area.bounds.slice(0, 4) as Rect, host.canvas?.() ?? [Infinity, Infinity]);
  const note = { type: 'repaint_redraw', part, asset: asset.id, crop };
  const nothing = (why: string) => {
    host.refused?.(why);
    host.emit({ type: 'action', seconds: 0, message: `Nothing was painted from ${label} for ${part}: ${why}` });
    return reply(`Nothing was painted: ${part} is repainted from ${label} by the image model, in place, and ${why} Tell the artist plainly; they can allow AI images, `
      + `choose another image, or ask for it to be painted by hand. ${NO_IMAGE}`, { painted: false });
  };
  if (!host.redraw) return nothing('this host has no image model to redraw it.');
  let made: Redrawn | null;
  try { made = await host.redraw(asset, part, crop, signal); }
  catch (error) {
    signal?.throwIfAborted();
    const message = String((error as Error)?.message ?? error).slice(0, 200);
    host.record?.({ ...note, painted: false, message });
    return nothing(`the redraw failed (${message}).`);
  }
  if (!made) return nothing('the image model could not be asked.');
  if ('refused' in made) { host.record?.({ ...note, painted: false, refused: made.refused }); return nothing(made.refused); }
  const fitted = await host.keep(asset, part, redrawnInto(made.picture, crop, given));
  const recipe: Recipe = { name: (args.name ?? `${part} from ${label}`).slice(0, 76), reference_id: fitted.id, preset: args.preset, source: [0, 0, fitted.width, fitted.height], target: crop };
  const result = await host.transfer(id, recipe, signal);
  host.painted?.({ part, asset: label, fitted, bounds: area.bounds.slice(0, 4) });
  host.record?.({ ...note, painted: true, picture: [made.picture.width, made.picture.height], ...(made.model ? { model: made.model } : {}), ...(made.cost != null ? { cost: made.cost } : {}), ...(made.sharpened ? { sharpened: true } : {}) });
  host.emit({ type: 'action', seconds: 0, message: `The image model redrew ${part} where it is from ${label}, and that was painted inside its area.` });
  return { content: [...result.content, { type: 'text', text: JSON.stringify({ repainted: { part, asset: label, redrawn: `The image model redrew ${part} in place from ${label}, and only its area was painted. Say so in your reply`,
    note: 'The canvas’s outline was kept: only this area changed. This paint is finished as it is: do not run paint_finish, surface, edge or refine passes over it (they read the underpainting and would blur it back). End the move.' } }) }],
    details: { ...(result.details as object), repaint: { part, asset: asset.id, redrawn: true, crop } } };
}

/** What the image model is asked for a redraw: its first image is the canvas's crop, its second the study. */
export const redrawPrompt = (part: string): string => { const name = part.trim().replace(/[.?!]+$/, ''); return `The first image is a crop of a painting in progress (a soft underpainting). The second image is a detailed study of ${name}. `
  + `Repaint ${name} in the first image with the detail, colours and materials of the study, keeping it exactly where it is in the first image: the same position, size, outline, viewing angle and light. `
  + 'Keep everything else in the first image as it is, whatever stands in front of it included, and keep the same painted brushwork. Output the first image at the same framing.'; };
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

export function repaintTools(host: RepaintHost): ToolDefinition<any, unknown>[] {
  return [{
    name: 'repaint_from_asset', label: 'Repainting from an asset', executionMode: 'sequential', parameters: schema,
    description: 'When the artist names an attached image for one part of the painting ("paint the buildings with this reference", "repaint the tower from '
      + '02-historic-buildings"): repaint that part from the image in brush strokes, where it already is on the canvas. The host does every step: the part’s area '
      + '(the one set, or asked for, or found), a local picture of that area made by the image model from the image (it needs the artist’s AI image allowance; '
      + 'with none, nothing is painted and it says why), and the paint inside the area only. The canvas’s outline wins: nothing outside the area changes. '
      + 'For something that is not in the painting yet, use paint_with_asset when it is offered; give `place` either way. '
      + 'Use this, never make_asset, for an image the artist attached; the image is never placed as a layer. When it says a question or the viewer is open, stop; '
      + 'after an area question, call it again with the same arguments once the artist has answered. The repainted area is finished paint: end the move after it; '
      + 'passes that read the goal are refused there.',
    execute: async (id: string, args: Args, signal?: AbortSignal): Promise<Result> => repaintFromAsset(host, id, args, signal),
  }];
}
