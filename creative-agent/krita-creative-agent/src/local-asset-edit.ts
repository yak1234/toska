// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The unified local-crop asset edit (spec 2026-12-07 unified asset painting, 4.1): every "paint this asset into this
// region" entry point (the chat's tool, a folder element step, /canvas-edit-ref) shares this one state machine.
//
//   Allowance gate  AI images at 0 for the chat: stop in 'allowance' (asset_edit_allowance) before any image is made;
//                   continueAfterAllowance enables them (the artist's click) and goes on.
//   Stage 1 region  a selection the entry point holds, else Krita's active selection (used directly: the region viewer is
//                   skipped), else the Element Registry's bounds for the part, else the Finder's box, else no box: the
//                   viewer opens ready to drag one. Never an error and never a grid.
//   Stage 2 preview the rough box grown by REDRAW_GROW, clamped to the canvas, is cropped and sent with 1..MAX_ASSETS
//                   assets to the image model; the feathered difference mask inside the box (local-diff-mask.ts) and a
//                   border drift check go with it to the viewer's preview (Stage 3: Try again, mask toggle, mark).
//   Stage 4 paint   the approved picture is sharpened when enlarged over SHARPEN_ABOVE and, for Use as the new goal,
//                   blended into the goal, both before the move opens (Krita lands an open move after 120 s without
//                   agent work, so no AI work and no vision check runs inside it). Then Paint only here is set to the
//                   mask and ONE bridge move holds the coarse dab base (coarseBaseBudget), the local Finish under the mask
//                   ('fine' up to WIDE_FINISH_SHARE of the canvas, 'normal' above) and the local Accents (MOST, no ask).
//                   endMove and clearing the mask always run, each on its own, whatever failed or was stopped; the
//                   element is registered only when every pass painted.
//
// The studio's calls come in as LocalAssetEditHost (built in studio.mjs), so this module imports no .mjs.
import { randomUUID } from 'node:crypto';
import { resized, type Mark, type Rect, type Rgba } from './canvas-reference.ts';
import type { ElementRecord } from './element-registry.ts';
import { buildLocalDiffMask, maskOnCanvas, type MaskMode } from './local-diff-mask.ts';
import type { Plane } from './shapes/png.ts';
import { maskedBaseBudget } from './coarse-base.ts';
import { MOST } from './accents-tool.ts';

export type { Mark, Rect, Rgba } from './canvas-reference.ts';
export type { MaskMode } from './local-diff-mask.ts';

/** The crop around the rough box: grown by this share of its longer side each way (what stands around tells the model
 * where it is and in what light). */
export const REDRAW_GROW = 0.20;
/** At most this many asset pictures go with the canvas crop. */
export const MAX_ASSETS = 4;
/** A picture enlarged more than this onto its crop is sharpened (4x, on this computer) before it is painted: the crisp pass
 * paints in strokes of 1.5-2 canvas pixels, so any real enlargement shows (1.99x, just under the old limit of 2, blurred a
 * figure's eye and mouth). */
export const SHARPEN_ABOVE = 1.25;
/** A mask over this share of the canvas runs the local Finish at 'normal' ('fine' is refused there). */
export const WIDE_FINISH_SHARE = 0.35;

/** `part`: where it goes. `subject`: what is painted there (the element's name), when the two differ. */
export type LocalAssetEditRequest = { part: string; subject?: string; instruction: string; assetIds: string[]; entry: 'chat' | 'folder' | 'command'; existingSelection?: Rect | null;
  /** Where the painter puts something that is not in the painting yet, canvas pixels: there is nothing for the Finder to find. */ place?: Rect | null };
/** Nothing was found, and the painter is there to say where: it calls again with `place` instead of the artist being asked. */
export class PlaceNeeded extends Error {}
export type LocalAssetEditState = { id: string; stage: 'allowance' | 'region' | 'preview'; request: LocalAssetEditRequest; roughBox: Rect | null; crop: Rect | null;
  editImagePath?: string; editSize?: [number, number]; maskMode: MaskMode; maskPath?: string; maskBounds?: Rect; maskShare?: number; driftWarning?: string | null;
  /** The image model's picture as the chat keeps it (a reference the passes read). */
  editReferenceId?: string; mark?: Mark | null;
  /** The box is the artist's own selection: a change is never followed past it. */
  strictBox?: boolean;
  /** The new picture's subject runs past the area and ends at its edge. */
  cutOff?: boolean };
/** The image model's picture of the crop, kept by the host as a chat reference. `size`: its own pixels. */
export type EditedCrop = { referenceId: string; path: string; size: [number, number] };
export type MaskFile = { path: string; bounds: Rect };
export type PassResult = { groupId?: string | null; layerIds?: string[] };
export type EditRequest = { crop: Rect; canvasCrop: Rgba; assetIds: string[]; part: string; subject?: string; instruction: string; prompt: string; from: EditedCrop | null };
export type PaintRun = { name: string; edit: EditedCrop; crop: Rect };
export type HybridCrispResult = { moveName: string; groupId: string | null; layerIds: string[]; sharpened: boolean; finishDetail: 'fine' | 'normal'; accentCount: number; split?: unknown };

export interface LocalAssetEditHost {
  /** AI images this chat may still make (0: off; the default). */
  allowance(): number;
  /** The artist's one-click Enable AI images for this chat. */
  enableAiImages(): Promise<void>;
  canvasSize(): [number, number];
  /** Krita's active selection's bounds (canvas pixels), or null. */
  activeSelection(): Promise<Rect | null>;
  lookupElement(part: string): ElementRecord | null;
  /** A box to propose in the region viewer when the registry has none (the artist's pinned area), or null. */
  proposedBox?(): Rect | null;
  /** The Finder's box for the part or spot (hierarchicalBoxLocator), canvas pixels, or null. */
  locateBox(part: string, signal?: AbortSignal): Promise<Rect | null>;
  /** True while the painter can still choose the place itself (Auto-approve): with no box it is asked, not the artist. */
  painterPlaces?(): boolean;
  /** The canvas over `crop`, at any size with the crop's proportions. */
  cropCanvas(crop: Rect, signal?: AbortSignal): Promise<Rgba>;
  /** The image model's picture of the crop (spends one AI image), kept as a chat reference. */
  editCropWithAi(request: EditRequest, signal?: AbortSignal): Promise<EditedCrop & { image: Rgba }>;
  /** A soft mask plane (alpha 0-255, canvas pixels at `bounds`) written for Paint only here and the passes; its path. */
  saveMask(plane: Plane, bounds: Rect, mode: MaskMode): Promise<string>;
  /** Luna's edit_drift on the ring outside the box (`box`: in the pictures' pixels): a warning in words, or null. */
  checkBorderDrift(check: { before: Rgba; after: Rgba; box: Rect; edit: EditedCrop }, signal?: AbortSignal): Promise<string | null>;
  /** The picture sharpened 4x and kept as a reference, or null when it cannot be. */
  sharpenCrop(edit: EditedCrop, signal?: AbortSignal): Promise<EditedCrop | null>;
  /** The viewer in Region mode (roughBox null: ready to drag). */
  openViewerStage1(state: LocalAssetEditState): void | Promise<void>;
  /** The viewer in Preview mode. */
  openViewerStage3(state: LocalAssetEditState): void | Promise<void>;
  setPaintOnlyMask(mask: MaskFile): Promise<void>;
  /** Clears the transient area (restoring an artist-pinned one). */
  clearPaintOnlyMask(): Promise<void>;
  /** bridge.beginMove(name, chat id). */
  beginMove(name: string): Promise<unknown>;
  /** bridge.endMove(chat id): never meant to throw; its reply may carry `split`. */
  endMove(): Promise<unknown>;
  /** paint_from_reference of the picture onto the crop, the standard transfer preset, `budget` strokes. */
  runCoarseBase(run: PaintRun & { budget: number }, signal?: AbortSignal): Promise<PassResult>;
  /** runFinish(..., { insideShape: mask }) from the picture. */
  runLocalFinish(run: PaintRun & { mask: MaskFile; detail: 'fine' | 'normal' | 'crisp' }, signal?: AbortSignal): Promise<PassResult>;
  /** runAccents(..., { skipConfirm: true }) against the picture inside the mask. */
  runLocalAccents(run: PaintRun & { mask: MaskFile; max: number; skipConfirm: true }, signal?: AbortSignal): Promise<PassResult & { count: number }>;
  /** blendIntoGoal of the picture over `crop` with the feathered mask, into the goal and its sharpened view. */
  updateGoalFromLocalCrop(update: { edit: EditedCrop; crop: Rect; mask: MaskFile }, signal?: AbortSignal): Promise<void>;
  /** registerElement into the chat (pass fitted_id and asset_name every time). */
  registerPaintedElement(entry: { name: string; group_id: string | null; layer_ids: string[]; bounds: Rect; fitted_id: string | null; asset_name: string | null; source_ids?: string[] }): void | Promise<void>;
  /** An asset's name for the prompt and the move. */
  assetLabel?(id: string): string | null;
  emit(event: Record<string, unknown>): void;
}

/** The pictures of a preview, kept for mask toggles and marks (the newest few edits). */
const pictures = new Map<string, { before: Rgba; after: Rgba; edit: EditedCrop }>();
const KEPT_PICTURES = 8;
const remember = (id: string, value: { before: Rgba; after: Rgba; edit: EditedCrop }) => {
  pictures.delete(id); pictures.set(id, value);
  while (pictures.size > KEPT_PICTURES) pictures.delete(pictures.keys().next().value!);
};

/** The crop around a rough box (REDRAW_GROW), inside the canvas. */
export function localCrop([x, y, w, h]: Rect, [cw, ch]: [number, number]): Rect {
  const grow = Math.round(Math.max(w, h) * REDRAW_GROW);
  const left = Math.max(0, x - grow), top = Math.max(0, y - grow), right = Math.min(cw, x + w + grow), bottom = Math.min(ch, y + h + grow);
  return [left, top, right - left, bottom - top];
}

/** Told with a preview whose subject runs past an area that may not grow. */
export const CUT_WARNING = 'part of the new picture reaches outside the area and will be cut off: make the area larger, then generate again';

const labels = (host: LocalAssetEditHost, ids: string[]) => ids.map(id => host.assetLabel?.(id) ?? id);
/** The image model's prompt: the canvas crop first, then each asset by name. */
export function assetEditPrompt(part: string, instruction: string, assets: string[]): string {
  const where = part.trim() ? ` (${part.trim()})` : '';
  const given = assets.length ? ` The next image${assets.length > 1 ? 's are' : ' is'} ${assets.map((name, i) => `image ${i + 2}: "${name}"`).join(', ')}: use ${assets.length > 1 ? 'them' : 'it'} for what the change shows.` : '';
  return `The first image is a crop of a painting in progress.${given} ${instruction.trim() || 'Paint the part from the images'}${where}, inside the middle of the crop, `
    + 'fitted to the painting’s view, scale and light, in its painted brushwork. Keep everything else in the first image exactly as it is. Output the first image at the same framing.';
}

const boxIn = ([x, y, w, h]: Rect, crop: Rect, picture: { width: number; height: number }): Rect => {
  const sx = picture.width / crop[2], sy = picture.height / crop[3];
  return [Math.round((x - crop[0]) * sx), Math.round((y - crop[1]) * sy), Math.round(w * sx), Math.round(h * sy)];
};
const union = (a: Rect, b: Rect | undefined): Rect => {
  if (!b) return a;
  const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
};
const markIn = (mark: Mark, crop: Rect, [cw, ch]: [number, number]): Mark => mark.map(([x, y]) => [(x * cw - crop[0]) / crop[2], (y * ch - crop[1]) / crop[3]]);

function allowanceStop(host: LocalAssetEditHost, state: LocalAssetEditState): LocalAssetEditState {
  const paused: LocalAssetEditState = { ...state, stage: 'allowance' };
  host.emit({ type: 'asset_edit_allowance', id: state.id, part: state.request.part, message: 'This edit asks the image model for a picture, and AI images are off for this chat.' });
  return paused;
}

/** Starts an edit: the allowance gate, then Stage 1. */
export async function startLocalAssetEdit(host: LocalAssetEditHost, req: LocalAssetEditRequest, signal?: AbortSignal): Promise<LocalAssetEditState> {
  const state: LocalAssetEditState = { id: randomUUID().slice(0, 12), stage: 'region', request: { ...req, assetIds: [...req.assetIds] }, roughBox: null, crop: null, maskMode: 'auto_diff' };
  if (host.allowance() <= 0) return allowanceStop(host, state);
  return region(host, state, signal);
}

/** The artist enabled AI images on the allowance card: they are enabled and the edit goes on to Stage 1. */
export async function continueAfterAllowance(host: LocalAssetEditHost, state: LocalAssetEditState, signal?: AbortSignal): Promise<LocalAssetEditState> {
  await host.enableAiImages();
  if (host.allowance() <= 0) return allowanceStop(host, state);
  return region(host, { ...state, stage: 'region' }, signal);
}

async function region(host: LocalAssetEditHost, state: LocalAssetEditState, signal?: AbortSignal): Promise<LocalAssetEditState> {
  const { part, existingSelection } = state.request;
  const selected = existingSelection ?? await host.activeSelection().catch(() => null);
  if (selected) return generatePreview(host, { ...state, strictBox: true }, { roughBox: selected }, signal);
  signal?.throwIfAborted();
  let roughBox: Rect | null = null;
  if (part.trim()) {
    let element: ElementRecord | null = null;
    try { element = host.lookupElement(part); } catch { element = null; }          // an unreadable registry: the Finder looks
    if (element) roughBox = [...element.bounds] as Rect;
  }
  // The registry wins; then the painter's place for something new; then the Finder; then, only when both found nothing, a box the host proposes (the artist's pinned
  // area: shown in the viewer, never used unseen, and never for a part it was not pinned for when something else found it).
  if (!roughBox && state.request.place) roughBox = state.request.place;
  if (!roughBox && part.trim()) roughBox = await host.locateBox(part, signal).catch(() => { signal?.throwIfAborted(); return null; });
  if (!roughBox && host.painterPlaces?.()) throw new PlaceNeeded(`${part.trim() || 'The part'} was not found on the canvas. If it is not in the painting yet, look at the canvas, choose where it goes and call this again with \`place\` = [x, y, width, height] in canvas pixels around the whole of it. Do not ask the artist where.`);
  if (!roughBox) { try { roughBox = host.proposedBox?.() ?? null; } catch { roughBox = null; } }
  const next: LocalAssetEditState = { ...state, stage: 'region', roughBox };
  await host.openViewerStage1(next);
  return next;
}

/** Stage 2: the local-crop picture and its mask, then the viewer's preview. Try again with `retryFromPreview` edits the
 * last picture (Describe edits); without it a new picture is made from the canvas. */
export async function generatePreview(host: LocalAssetEditHost, state: LocalAssetEditState, opts: { roughBox: Rect; assetIds?: string[]; instruction?: string; retryFromPreview?: boolean },
  signal?: AbortSignal): Promise<LocalAssetEditState> {
  const assetIds = [...(opts.assetIds ?? state.request.assetIds)];
  if (assetIds.length > MAX_ASSETS) throw new Error(`At most ${MAX_ASSETS} pictures go with one edit: choose ${MAX_ASSETS} or fewer.`);
  const request: LocalAssetEditRequest = { ...state.request, assetIds, instruction: opts.instruction?.trim() || state.request.instruction };
  if (host.allowance() <= 0) return allowanceStop(host, { ...state, request, roughBox: opts.roughBox });
  const canvas = host.canvasSize(), roughBox = [...opts.roughBox] as Rect, crop = localCrop(roughBox, canvas);
  host.emit({ type: 'status', phase: 'asset', message: `Making a local picture of ${request.part || 'the area'}…` });
  const before = await host.cropCanvas(crop, signal);
  const previous = opts.retryFromPreview ? pictures.get(state.id)?.edit ?? null : null;
  const made = await host.editCropWithAi({ crop, canvasCrop: before, assetIds, part: request.part, ...(request.subject ? { subject: request.subject } : {}), instruction: request.instruction,
    prompt: assetEditPrompt(request.part, request.instruction, labels(host, assetIds)), from: previous }, signal);
  const edit: EditedCrop = { referenceId: made.referenceId, path: made.path, size: made.size };
  const after = resized(made.image, before.width, before.height);
  remember(state.id, { before, after, edit });
  const masked = await remask(host, { ...state, request, roughBox, crop, editImagePath: edit.path, editSize: edit.size, editReferenceId: edit.referenceId,
    mark: null }, state.maskMode, null);
  // A subject kept whole past the box is the change itself: only what lies outside the grown area is checked as drift.
  const box = boxIn(union(roughBox, masked.maskBounds), crop, before);
  const drift = await host.checkBorderDrift({ before, after, box, edit }, signal).catch(() => { signal?.throwIfAborted(); return null; });
  const driftWarning = [masked.cutOff ? CUT_WARNING : null, drift].filter(Boolean).join('; ') || null;
  const next: LocalAssetEditState = { ...masked, driftWarning, stage: 'preview' };
  await host.openViewerStage3(next);
  return next;
}

/** The mask of a preview in another mode, or under the artist's mark (canvas 0-1); saved, and the state that holds it. */
async function remask(host: LocalAssetEditHost, state: LocalAssetEditState, mode: MaskMode, mark: Mark | null): Promise<LocalAssetEditState> {
  const seen = pictures.get(state.id);
  if (!seen || !state.crop || !state.roughBox) throw new Error('This preview’s pictures are gone: generate the preview again.');
  const canvas = host.canvasSize(), local = buildLocalDiffMask(seen.before, seen.after, boxIn(state.roughBox, state.crop, seen.before), mode,
    mark ? markIn(mark, state.crop, canvas) : null, !!state.strictBox);
  const placed = maskOnCanvas(local, state.crop, canvas);
  if (!placed) throw new Error('The marked area is too small: mark it again in the picture.');
  const used: MaskMode = mode === 'auto_diff' && !local.found ? 'whole_box' : mode;
  if (used !== mode) host.emit({ type: 'action', seconds: 0, message: 'No clear change was found inside the box, so the whole box is the area.' });
  const maskPath = await host.saveMask(placed.plane, placed.bounds, used);
  return { ...state, maskMode: used, maskPath, maskBounds: placed.bounds, maskShare: placed.share, cutOff: local.spill === 'cut', mark };
}

/** The viewer's mask toggle (Auto diff / Whole rough box) or mark, on a preview. */
export async function setMaskMode(host: LocalAssetEditHost, state: LocalAssetEditState, mode: MaskMode, mark: Mark | null = null): Promise<LocalAssetEditState> {
  if (state.stage !== 'preview') throw new Error('The mask is chosen on a preview.');
  return remask(host, state, mode, mark);
}

/** Stage 4: the deterministic Hybrid Crisp paint pass (see the head of this file). */
export async function executeHybridCrispPaint(host: LocalAssetEditHost, state: LocalAssetEditState, opts: { maskMode: MaskMode; mark?: Mark | null; asNewGoal?: boolean },
  signal?: AbortSignal): Promise<HybridCrispResult> {
  if (state.stage !== 'preview' || !state.crop || !state.editImagePath || !state.editSize || !state.editReferenceId)
    throw new Error('Nothing to paint yet: generate the preview first.');
  const mark = opts.mark ?? null;
  const ready = opts.maskMode !== state.maskMode || mark ? await remask(host, state, opts.maskMode, mark) : state;
  if (!ready.maskPath || !ready.maskBounds || ready.maskShare === undefined) throw new Error('This preview has no mask: generate the preview again.');
  const crop = state.crop, mask: MaskFile = { path: ready.maskPath, bounds: ready.maskBounds };
  const { part, assetIds } = state.request, subject = state.request.subject?.trim() || part.trim(), names = labels(host, assetIds);
  let edit: EditedCrop = { referenceId: state.editReferenceId, path: state.editImagePath, size: state.editSize }, sharpened = false;
  // AI work first: Krita lands an open move after 120 s without agent work in it.
  if (crop[2] / edit.size[0] > SHARPEN_ABOVE) {
    const sharper = await host.sharpenCrop(edit, signal).catch(error => {
      signal?.throwIfAborted();
      host.emit({ type: 'action', seconds: 0, message: `Sharpening failed (${String((error as Error)?.message ?? error).slice(0, 120)}), so the picture is painted as it is.` });
      return null;
    });
    if (sharper) { edit = sharper; sharpened = true; }
  }
  signal?.throwIfAborted();
  if (opts.asNewGoal) await host.updateGoalFromLocalCrop({ edit, crop, mask }, signal);
  signal?.throwIfAborted();
  const moveName = ((subject || 'Local edit') + (names.length ? ` from ${names.join(', ')}` : '')).slice(0, 76);
  const finishDetail: 'fine' | 'normal' = ready.maskShare <= WIDE_FINISH_SHARE ? 'fine' : 'normal';
  const [canvasWidth, canvasHeight] = host.canvasSize(), maskPixels = ready.maskShare * canvasWidth * canvasHeight;
  const run: PaintRun = { name: moveName, edit, crop }, layerIds: string[] = [];
  let groupId: string | null = null, accentCount = 0, closing: unknown;
  const keep = (pass: PassResult) => { layerIds.push(...(pass.layerIds ?? [])); groupId ??= pass.groupId ?? null; };
  try {
    await host.setPaintOnlyMask(mask);
    await host.beginMove(moveName);
    signal?.throwIfAborted();
    keep(await host.runCoarseBase({ ...run, budget: maskedBaseBudget(crop, maskPixels) }, signal));
    signal?.throwIfAborted();
    keep(await host.runLocalFinish({ ...run, mask, detail: finishDetail }, signal));
    signal?.throwIfAborted();
    // The small details and the outline, which the fine Finish's canvas-sized strokes and soft mask miss.
    if (finishDetail === 'fine') keep(await host.runLocalFinish({ ...run, mask, detail: 'crisp' }, signal));
    signal?.throwIfAborted();
    const accents = await host.runLocalAccents({ ...run, mask, max: MOST, skipConfirm: true }, signal);
    keep(accents); accentCount = accents.count;
    signal?.throwIfAborted();                       // Stop during the accents: nothing is registered
  } finally {
    try { closing = await host.endMove(); } catch (error) {
      const message = String((error as Error)?.message ?? error).slice(0, 160);
      closing = { status: 'error', error: message };
      host.emit({ type: 'action', seconds: 0, message: `The edit’s move could not be closed (${message}): Krita may still hold it open until it closes it itself.` });
    }
    try { await host.clearPaintOnlyMask(); } catch (error) { host.emit({ type: 'action', seconds: 0, message: `The edit’s Paint only here area could not be cleared: ${String((error as Error)?.message ?? error).slice(0, 160)}` }); }
  }
  const split = (closing as { split?: unknown } | null)?.split;
  if (split) host.emit({ type: 'asset_edit_split', id: state.id, split, message: 'Krita split this edit into two undo steps (a pause over 120 s inside it).' });
  await host.registerPaintedElement({ name: subject || moveName, group_id: groupId, layer_ids: [...layerIds], bounds: mask.bounds, fitted_id: edit.referenceId,
    source_ids: [...assetIds], asset_name: names.length ? names.join(', ') : null });
  return { moveName, groupId, layerIds, sharpened, finishDetail, accentCount, ...(split ? { split } : {}) };
}
