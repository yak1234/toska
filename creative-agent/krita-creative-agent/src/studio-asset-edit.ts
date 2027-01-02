// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The studio's side of the unified local-crop asset edit (spec 2026-12-07 unified asset painting, 4.1; the core is
// local-asset-edit.ts). Three entry points start the same edit:
//
//   A. the painter's paint_with_asset (1..4 attached pictures, a part or spot, an instruction) in an Agent move: the
//      turn ends with the viewer open; an unrelated message never starts one (the painter chooses to call it);
//   B. the panel's "Repaint from this" on a folder element row (repaint_from_element): that element's picture, its step;
//   C. /canvas-edit-ref <words>: only the pictures attached with that message start selected; the chat's other pictures
//      are chips in the viewer, opted in one by one (review focus #3).
//
// The panel's viewer answers with JSON-line commands (studioAssetEdits().command): enable_ai_images,
// asset_edit_generate, asset_edit_mask, asset_edit_paint, asset_edit_adjust_region, asset_edit_discard. Paint it runs
// Stage 4 as one host move (StudioAssetEditDeps.paintMove: the studio's move record, landing in move_ready with
// preserve_layers, so Keep leaves the coarse base, Finish and Accents layers editable). In Autopilot the edit runs
// unattended (autoRun): the proposed box and the automatic difference mask are accepted as they are.
//
// The studio's calls come in as StudioAssetEditDeps (built in studio.mjs), so this module imports no .mjs.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Type, type Static } from 'typebox';
import type { AgentToolResult, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { resized, type Mark, type Rect, type Rgba } from './canvas-reference.ts';
import { findElement, type ElementRecord } from './element-registry.ts';
import { continueAfterAllowance, executeHybridCrispPaint, generatePreview, MAX_ASSETS, setMaskMode, startLocalAssetEdit,
  type EditedCrop, type HybridCrispResult, type LocalAssetEditHost, type LocalAssetEditRequest, type LocalAssetEditState, type MaskMode,
  PlaceNeeded, type PassResult } from './local-asset-edit.ts';
import { encodePlane, encodeRgba, type Plane } from './shapes/png.ts';

/** The coarse dab base's preset (spec 4.5: the standard transfer preset). */
export const COARSE_PRESET = 'b) Basic-1';
/** The canvas crop sent to the image model, the diff and the core's preview cache: at most this long a side (a 6000 px
 * crop is never held at full size: the core keeps 8 pairs in memory). */
export const PREVIEW_SIDE = 1568;
/** AI images the one-click card allows above what the chat has used (each Generate preview is one, by the artist's click). */
export const ENABLE_AI_IMAGES = 5;
/** The longest instruction an edit takes, from the painter or typed in the viewer: room for a figure's look, pose, place,
 * size and light (300 characters refused the painter's own descriptions, live 2026-12-31). */
export const INSTRUCTION_MOST = 2000;
export const DRIFT_WARNING = 'something outside the box may have moved or changed in the picture: check its edges before painting';

export type PictureRef = { id: string; path: string; width: number; height: number; name?: string; role?: string; purpose?: string;
  folder_name?: string; source?: unknown; sharpened?: unknown };
/** The plan step a move paints (studio.mjs folderStepOf), and the folder element's reference id. */
export type StepInfo = { step?: number; step_key?: string | null; plan_revision?: number; element?: string };
/** A picture the viewer offers as a chip: `attached` came with the message that started the edit. */
export type AssetChip = { id: string; name: string; path: string; attached: boolean };
export type Picture = { data: Buffer; mimeType: string };
export type Entry = 'chat' | 'folder' | 'command';
/** One painting pass's tool result, as the studio's runners return it. */
export type PassReply = { details?: unknown; content?: unknown };
export type PaintInfo = { id: string; part: string; instruction: string; assets: string[]; step: StepInfo | null };

export interface StudioAssetEditDeps {
  directory(): string;
  mode(): string;
  canvasSize(): [number, number] | null;
  /** AI images this chat may still make (null allowance: Infinity). */
  allowance(): number;
  /** The artist's one click: AI images on for this chat (ENABLE_AI_IMAGES more than used). */
  enableAiImages(): Promise<void>;
  /** The artist's own Paint only here area (never one the host set): Stage 1's selection. */
  pinnedArea(): { bounds: number[] } | null;
  elements(): ElementRecord[];
  /** The Finder's box (find-it-box.ts hierarchicalBoxLocator) on the canvas, canvas pixels. */
  locate(part: string, signal?: AbortSignal): Promise<Rect | null>;
  /** The whole canvas as the viewer shows it (a view file in the chat folder). */
  canvasView(): Promise<{ path: string; width: number; height: number } | null>;
  /** The canvas over `crop` at view size (the plugin's observe region): its file and bytes. */
  observeCrop(crop: Rect, signal?: AbortSignal): Promise<{ path: string; data: Buffer }>;
  decode(data: Buffer): Promise<Rgba | null>;
  readPicture(path: string): Promise<Picture>;
  /** The image backend (the assets setting's: Codex or OpenRouter), an edit of the first input. */
  makeImage(request: { prompt: string; inputs: Picture[]; aspect: string; signal?: AbortSignal }): Promise<{ data: Buffer; model?: string }>;
  /** One AI image made: it counts against the chat's allowance. */
  countAiImage(): Promise<void>;
  reference(id: string): PictureRef | null;
  /** A picture the edit made, kept as a chat reference (the passes read it). */
  keepReference(reference: PictureRef & { notes: string }): Promise<void>;
  /** Luna's edit_drift on two pictures (the box greyed in both): true when something outside moved; null without Luna. */
  driftCheck?(before: Buffer, after: Buffer, signal?: AbortSignal): Promise<boolean | null>;
  /** The reference sharpened 4x in place (reference-sharpen.ts): the record after it, or null. */
  sharpen?(reference: PictureRef, signal?: AbortSignal): Promise<PictureRef | null>;
  /** The transient Paint only here area of Stage 4 (the artist's own is put back by clearArea). */
  setArea(mask: { path: string; bounds: Rect; name: string }): Promise<void>;
  clearArea(): Promise<void>;
  beginMove(name: string): Promise<unknown>;
  endMove(): Promise<unknown>;
  /** paint_from_reference at `budget` strokes. */
  transfer(recipe: { name: string; reference_id: string; preset: string; source: Rect; target: Rect }, budget: number, signal?: AbortSignal): Promise<PassReply>;
  /** runFinish(..., { insideShape }). */
  finish(args: { reference_id: string; source: Rect; target: Rect; detail: 'fine' | 'normal' | 'crisp' }, insideShape: { mask_path: string; bounds: Rect }, signal?: AbortSignal): Promise<PassReply>;
  /** runAccents(..., { skipConfirm: true }). */
  accents(args: { reference_id: string; source: Rect; target: Rect; count: number }, signal?: AbortSignal): Promise<PassReply>;
  /** Use as the new goal: the picture over `crop` with the feathered mask, into the goal and its sharpened view. */
  blendGoal(update: { id: string; editPath: string; crop: Rect; mask: { path: string; bounds: Rect } }, signal?: AbortSignal): Promise<void>;
  hasGoal(): boolean;
  /** Auto-approve is on: the box found for the part is used without the region viewer; the preview still waits. */
  unattended?(): boolean;
  /** registerElement into the chat (the record it replaces kept with the move for its Undo). */
  registerElement(entry: { name: string; group_id: string | null; layer_ids: string[]; bounds: Rect; fitted_id: string | null; asset_name: string | null; source_ids?: string[] }): Promise<void>;
  /** Stage 4 as one host move (Agent): the move record, move_ready, Keep / Undo. Throws when it may not paint now. */
  paintMove(info: PaintInfo, paint: (signal: AbortSignal | undefined, counted: () => void) => Promise<HybridCrispResult>): Promise<HybridCrispResult>;
  emit(event: Record<string, unknown>): void;
}

type Context = { entry: Entry; part: string; instruction: string; chips: AssetChip[]; auto: boolean; /** The painter's call is still open, so it can choose a place. */ calling: boolean; source: 'selection' | 'element' | 'painter' | 'finder' | null;
  crops: Map<string, string>; counted: (() => void) | null; goalUpdated: boolean; error: string | null };
type Held = { state: LocalAssetEditState; host: LocalAssetEditHost; context: Context; step: StepInfo | null };
export type AssetEditOutcome = LocalAssetEditState
  | { id: string; stage: 'painted'; result: HybridCrispResult; request: LocalAssetEditRequest }
  | { id: string; stage: 'failed'; message: string; request: LocalAssetEditRequest };
export type StartOptions = { auto?: boolean; chips?: AssetChip[]; step?: StepInfo | null };

const words = (error: unknown) => String((error as Error)?.message ?? error).replace(/\s+/g, ' ').trim().slice(0, 240);
const rect = (value: unknown, [cw, ch]: [number, number]): Rect | null => {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(v => Number.isFinite(v))) return null;
  const [x, y, w, h] = value.map(v => Math.round(Number(v))) as Rect;
  const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(cw, x + w), y1 = Math.min(ch, y + h);
  return x1 - x0 >= 2 && y1 - y0 >= 2 ? [x0, y0, x1 - x0, y1 - y0] : null;
};
const bounded = (picture: Rgba): Rgba => {
  const long = Math.max(picture.width, picture.height);
  if (long <= PREVIEW_SIDE) return picture;
  const k = PREVIEW_SIDE / long;
  return resized(picture, Math.max(1, Math.round(picture.width * k)), Math.max(1, Math.round(picture.height * k)));
};
/** The picture with the box flat grey, so a drift check sees only the ring around it. */
const ringOnly = (picture: Rgba, [x, y, w, h]: Rect): Rgba => {
  const data = Uint8Array.from(picture.data);
  for (let j = Math.max(0, y); j < Math.min(picture.height, y + h); j++)
    for (let i = Math.max(0, x); i < Math.min(picture.width, x + w); i++) data.set([128, 128, 128, 255], (j * picture.width + i) * 4);
  return { width: picture.width, height: picture.height, data };
};
/** A picture size near `width` with the crop's proportions as the reference transfer checks them (reference-generator.mjs
 * sameAspect: the picture's height drawn on the crop lands within one canvas pixel of it). Enlarged far, a rounded height is
 * off by more than a pixel, so a nearby width whose height rounds better is taken; failing that, the picture is made at
 * least half the crop's width (enlarged at most 2x, where any rounding fits). */
export function aspectSize(width: number, cw: number, ch: number): [number, number] {
  const fits = (w: number) => { const h = Math.max(1, Math.round(w * ch / cw)); return Math.abs(h * cw / w - ch) <= 0.9 ? h : 0; };
  for (let delta = 0; delta <= 256; delta++) for (const w of delta ? [width - delta, width + delta] : [width]) {
    if (w < 1) continue;
    const h = fits(w);
    if (h) return [w, h];
  }
  const w = Math.max(width, Math.ceil(cw / 2));
  return [w, Math.max(1, Math.round(w * ch / cw))];
}
/** Whether the artist's words name their selection or set area as the place ("inside my selection", "in the selected area"). */
export const saysSelection = (text: string): boolean => /\b(?:my|the|this|current)\s+(?:selection|selected\s+area|paint\s+only\s+here\s+area)\b|\bselected\b/i.test(text);
const pinnedBox = (deps: StudioAssetEditDeps): Rect | null => {
  const area = deps.pinnedArea(), size = deps.canvasSize();
  return area && size ? rect(area.bounds, size) : null;
};
const passOf = (reply: PassReply): PassResult => {
  const details = (reply?.details ?? {}) as { layer_id?: unknown; layer_ids?: unknown; group_id?: unknown };
  const ids = Array.isArray(details.layer_ids) ? details.layer_ids.filter((v): v is string => typeof v === 'string')
    : typeof details.layer_id === 'string' ? [details.layer_id] : [];
  return { layerIds: ids, groupId: typeof details.group_id === 'string' ? details.group_id : null };
};

/** The studio's LocalAssetEditHost for one edit (`context`: its entry, chips and pictures). */
export function studioAssetEditHost(deps: StudioAssetEditDeps, context: Context): LocalAssetEditHost {
  const assetsOf = (state: LocalAssetEditState) => ({ assets: context.chips, selectedAssetIds: [...state.request.assetIds], max_assets: MAX_ASSETS });
  return {
    allowance: () => deps.allowance(),
    enableAiImages: () => deps.enableAiImages(),
    canvasSize: () => {
      const size = deps.canvasSize();
      if (!size) throw new Error('Open the painting first: the edit works on the canvas.');
      return size;
    },
    // The artist's pinned area is the region only when the request says so ("inside my selection"); otherwise it is only
    // proposed as Stage 1's box (proposedBox), after the registry: an area pinned for another part never makes a picture of
    // the wrong place unseen.
    activeSelection: async () => {
      if (!saysSelection(context.instruction)) return null;
      const box = pinnedBox(deps);
      if (box) context.source = 'selection';
      return box;
    },
    lookupElement: part => {
      const found = findElement(deps.elements(), part);
      if (found) context.source = 'element';
      return found;
    },
    painterPlaces: () => context.calling && !!deps.unattended?.() && !pinnedBox(deps),   // an area the artist pinned is still proposed to them
    proposedBox: () => {
      if (context.auto) return null;                       // unattended: nobody sees the proposal, so the pinned area is never used
      const pinned = pinnedBox(deps);
      if (pinned) context.source = 'selection';
      return pinned;
    },
    locateBox: async (part, signal) => {
      const box = await deps.locate(part, signal);
      if (box) context.source = 'finder';
      return box;
    },
    cropCanvas: async (crop, signal) => {
      const seen = await deps.observeCrop(crop, signal);
      context.crops.set(crop.join(), seen.path);
      const picture = await deps.decode(seen.data);
      if (!picture?.width) throw new Error('The canvas could not be read for the local picture.');
      return bounded(picture);
    },
    editCropWithAi: async (request, signal) => {
      const first: Picture = request.from ? await deps.readPicture(request.from.path) : { data: encodeRgba(request.canvasCrop), mimeType: 'image/png' };
      const inputs: Picture[] = [first];
      for (const id of request.assetIds) {
        const reference = deps.reference(id);
        if (!reference) throw new Error(`The picture ${id} is not attached to this chat any more.`);
        inputs.push(await deps.readPicture(reference.path));
      }
      const made = await deps.makeImage({ prompt: request.prompt, inputs, aspect: `${request.crop[2]}:${request.crop[3]}`, signal });
      await deps.countAiImage();
      const picture = await deps.decode(made.data);
      if (!picture?.width) throw new Error('The image model’s picture could not be read.');
      // The crop's own proportions near the picture's width: the transfer wants them within a canvas pixel (sameAspect).
      const [width, height] = aspectSize(picture.width, request.crop[2], request.crop[3]);
      const image = resized(picture, width, height), png = encodeRgba(image);
      const id = 'asset-edit-' + createHash('sha256').update(png).digest('hex').slice(0, 16), folder = join(deps.directory(), 'assets'), path = join(folder, id + '.png');
      await mkdir(folder, { recursive: true }); await writeFile(path, png);
      const names = request.assetIds.map(a => deps.reference(a)?.name ?? a);
      await deps.keepReference({ id, path, width, height, role: 'asset', purpose: 'fitted', name: `${request.subject?.trim() || request.part.trim() || 'Local edit'}: local picture`.slice(0, 200),
        notes: `The canvas around ${request.part.trim() || 'the area'} edited by the image model${names.length ? ' from ' + names.join(', ') : ''}: ${request.instruction}`.slice(0, 2000),
        source: { mode: 'asset_edit', from: request.assetIds, model: made.model ?? null } });
      return { referenceId: id, path, size: [width, height], image };
    },
    saveMask: async (plane: Plane, bounds: Rect) => {
      // As paint-only-here.ts adoptArea names its masks, so Paint only here and read_shape accept the same file.
      const sha256 = createHash('sha256').update(JSON.stringify(bounds)).update(plane.data).digest('hex');
      const folder = join(deps.directory(), '.shapes'), path = join(folder, 'paint-only-' + sha256.slice(0, 24) + '.png');
      await mkdir(folder, { recursive: true }); await writeFile(path, encodePlane(plane));
      return path;
    },
    checkBorderDrift: async ({ before, after, box }, signal) => {
      if (!deps.driftCheck) return null;
      const moved = await deps.driftCheck(encodeRgba(ringOnly(before, box)), encodeRgba(ringOnly(after, box)), signal);
      return moved ? DRIFT_WARNING : null;
    },
    sharpenCrop: async (edit: EditedCrop, signal) => {
      const reference = deps.reference(edit.referenceId);
      if (!reference || !deps.sharpen) return null;
      deps.emit({ type: 'status', phase: 'painting', message: `Sharpening the local picture of ${context.part || 'the area'} 4x…` });
      const sharper = await deps.sharpen(reference, signal);
      return sharper && sharper.width > edit.size[0] ? { referenceId: sharper.id, path: sharper.path, size: [sharper.width, sharper.height] } : null;
    },
    openViewerStage1: async state => {
      if (context.auto) return;
      const view = await deps.canvasView().catch(() => null), size = deps.canvasSize();
      deps.emit({ type: 'asset_edit_region', id: state.id, entry: context.entry, part: state.request.part, instruction: state.request.instruction,
        box: state.roughBox, box_source: state.roughBox ? context.source : null, canvas: size ? { width: size[0], height: size[1] } : null,
        canvas_path: view?.path ?? null, ...assetsOf(state), ...(context.error ? { error: context.error } : {}),
        message: state.roughBox ? `Is this the area for ${state.request.part || 'the edit'}? Move the box if needed, then Generate preview.`
          : `Drag a box around where ${state.request.part || 'the edit'} goes, then Generate preview.` });
      context.error = null;
    },
    openViewerStage3: async state => {
      if (context.auto) return;
      deps.emit({ type: 'asset_edit_preview', id: state.id, entry: context.entry, part: state.request.part, instruction: state.request.instruction,
        box: state.roughBox, crop: state.crop, before_path: state.crop ? context.crops.get(state.crop.join()) ?? null : null, after_path: state.editImagePath ?? null,
        mask_path: state.maskPath ?? null, mask_bounds: state.maskBounds ?? null, mask_mode: state.maskMode, mask_share: state.maskShare ?? null,
        drift_warning: state.driftWarning ?? null, has_goal: deps.hasGoal(), ...assetsOf(state) });
    },
    setPaintOnlyMask: mask => deps.setArea({ path: mask.path, bounds: mask.bounds, name: (context.part || 'the local edit').slice(0, 60) }),
    clearPaintOnlyMask: () => deps.clearArea(),
    beginMove: name => deps.beginMove(name),
    endMove: () => deps.endMove(),
    runCoarseBase: async (run, signal) => {
      const reply = await deps.transfer({ name: `${run.name} · base`.slice(0, 120), reference_id: run.edit.referenceId, preset: COARSE_PRESET,
        source: [0, 0, run.edit.size[0], run.edit.size[1]], target: run.crop }, run.budget, signal);
      context.counted?.();
      return passOf(reply);
    },
    runLocalFinish: async (run, signal) => {
      const reply = await deps.finish({ reference_id: run.edit.referenceId, source: [0, 0, run.edit.size[0], run.edit.size[1]], target: run.crop, detail: run.detail },
        { mask_path: run.mask.path, bounds: run.mask.bounds }, signal);
      context.counted?.();
      return passOf(reply);
    },
    runLocalAccents: async (run, signal) => {
      const reply = await deps.accents({ reference_id: run.edit.referenceId, source: [0, 0, run.edit.size[0], run.edit.size[1]], target: run.crop, count: run.max }, signal);
      context.counted?.();
      const painted = Number((reply?.details as { accents?: { painted?: unknown } } | undefined)?.accents?.painted ?? 0);
      return { ...passOf(reply), count: Number.isFinite(painted) ? painted : 0 };
    },
    updateGoalFromLocalCrop: async ({ edit, crop, mask }, signal) => {
      await deps.blendGoal({ id: edit.referenceId, editPath: edit.path, crop, mask }, signal);
      context.goalUpdated = true;
    },
    registerPaintedElement: entry => deps.registerElement({ ...entry, bounds: [...entry.bounds] as Rect }),
    assetLabel: id => deps.reference(id)?.name ?? null,
    emit: event => {
      // The allowance card: the panel's one-click Enable AI images answers with enable_ai_images and this id.
      if (event.type === 'asset_edit_allowance') deps.emit({ ...event, entry: context.entry, title: 'Enable AI images for this chat',
        action: 'enable_ai_images', options: ['Enable AI images for this chat', 'Not now'], auto: context.auto });
      else deps.emit(event);
    },
  };
}

/** The edits a chat holds open for the viewer, and the panel's answers to them. */
export function studioAssetEdits(deps: StudioAssetEditDeps) {
  const held = new Map<string, Held>();
  const context = (entry: Entry, req: LocalAssetEditRequest, options: StartOptions): Context => ({ entry, part: req.part.trim(), instruction: req.instruction,
    chips: options.chips ?? [], auto: !!options.auto, calling: false, source: req.place ? 'painter' : null, crops: new Map(), counted: null, goalUpdated: false, error: null });
  const keep = (state: LocalAssetEditState, host: LocalAssetEditHost, ctx: Context, step: StepInfo | null) => { held.set(state.id, { state, host, context: ctx, step }); return state; };
  const failed = (id: string, message: string) => {
    deps.emit({ type: 'asset_edit_failed', id, message });
    deps.emit({ type: 'action', seconds: 0, error: true, message });
  };
  const get = (id: unknown): Held => {
    const found = typeof id === 'string' ? held.get(id) : undefined;
    if (!found) throw new Error('This edit is no longer open: start it again.');
    return found;
  };
  const placeOn = (place: Rect): Rect => {
    const size = deps.canvasSize(), box = size ? rect(place, size) : null;
    if (!box) throw new Error(`\`place\` lies outside the canvas${size ? ` (${size[0]} x ${size[1]})` : ''}: give [x, y, width, height] in canvas pixels.`);
    return box;
  };
  const checkAssets = (ids: unknown): string[] => {
    if (!Array.isArray(ids)) throw new Error('Choose the pictures for the edit.');
    const list = [...new Set(ids.map(String))];
    if (list.length > MAX_ASSETS) throw new Error(`At most ${MAX_ASSETS} pictures go with one edit: choose ${MAX_ASSETS} or fewer.`);
    for (const id of list) if (!deps.reference(id)) throw new Error(`The picture ${id} is not attached to this chat.`);
    return list;
  };

  /** Starts an edit: the allowance gate, then Stage 1 (with a selection, straight to the preview). An image model that
   * fails on the selection's preview opens the region viewer on that box, with the reason, instead of failing the call. */
  async function start(req: LocalAssetEditRequest, options: StartOptions = {}, signal?: AbortSignal): Promise<LocalAssetEditState> {
    const request: LocalAssetEditRequest = { ...req, assetIds: checkAssets(req.assetIds), ...(req.place ? { place: placeOn(req.place) } : {}) };
    const ctx = context(req.entry, request, options);
    ctx.calling = req.entry === 'chat';
    const host = studioAssetEditHost(deps, ctx), step = options.step ?? null;
    let found: Rect | null = null;
    try {
      let state = await startLocalAssetEdit(host, request, signal);
      // Never the artist's pinned area (proposed only, for them to see), and with no box only they can say where.
      if (state.stage === 'region' && state.roughBox && ctx.source !== 'selection' && deps.unattended?.()) {
        found = state.roughBox;
        state = await generatePreview(host, state, { roughBox: found }, signal);
      }
      return keep(state, host, ctx, step);
    }
    catch (error) {
      if (signal?.aborted || error instanceof PlaceNeeded) throw error;
      const box = found ?? request.existingSelection ?? (() => { const area = deps.pinnedArea(), size = deps.canvasSize(); return area && size ? rect(area.bounds, size) : null; })();
      const state: LocalAssetEditState = { id: randomUUID().slice(0, 12), stage: 'region', request, roughBox: box, crop: null, maskMode: 'auto_diff' };
      const message = `The local picture could not be made (${words(error)}): nothing was painted. Adjust the box or try Generate preview again.`;
      ctx.error = message; ctx.source = found ? ctx.source : box ? 'selection' : null;
      failed(state.id, message);
      await host.openViewerStage1(state);
      return keep(state, host, ctx, step);
    }
    finally { ctx.calling = false; }
  }

  /** Autopilot: the edit runs unattended to its paint (the proposed box and the automatic difference mask accepted). The
   * move is the run's own (the caller is inside the painting turn). */
  async function autoRun(req: LocalAssetEditRequest, signal?: AbortSignal): Promise<AssetEditOutcome> {
    const request: LocalAssetEditRequest = { ...req, assetIds: checkAssets(req.assetIds), ...(req.place ? { place: placeOn(req.place) } : {}) };
    const ctx = context(req.entry, request, { auto: true }), host = studioAssetEditHost(deps, ctx);
    if (deps.allowance() <= 0) return { id: randomUUID().slice(0, 12), stage: 'failed', request, message: 'AI images are off for this chat: enable them, then run the step again.' };
    let state = await startLocalAssetEdit(host, request, signal);
    if (state.stage === 'region') {
      if (!state.roughBox) return { id: state.id, stage: 'failed', request, message: `${request.part || 'The part'} was not found on the canvas, so nothing was painted: Autopilot does not guess a box. Something that is not in the painting yet needs \`place\`.` };
      state = await generatePreview(host, state, { roughBox: state.roughBox }, signal);
    }
    if (state.stage !== 'preview') return state;
    ctx.counted = null;
    const result = await executeHybridCrispPaint(host, state, { maskMode: state.maskMode }, signal);
    return { id: state.id, stage: 'painted', result, request };
  }

  /** The panel's answers (main.mjs): see the head of this file. */
  async function command(cmd: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
    switch (cmd.type) {
      case 'enable_ai_images': {
        const open = typeof cmd.id === 'string' ? held.get(cmd.id) : undefined;
        if (!open) { await deps.enableAiImages(); deps.emit({ type: 'action', seconds: 0, message: 'AI images are on for this chat.' }); return; }
        open.state = await continueAfterAllowance(open.host, open.state, signal).catch(async error => {
          if (signal?.aborted) throw error;
          failed(open.state.id, `The local picture could not be made (${words(error)}): nothing was painted.`);
          return open.state;
        });
        return;
      }
      case 'asset_edit_generate': {
        const open = get(cmd.id), size = deps.canvasSize();
        if (!size) throw new Error('Open the painting first: the edit works on the canvas.');
        const box = cmd.box === undefined || cmd.box === null ? open.state.roughBox : rect(cmd.box, size);
        if (!box) throw new Error('Drag a box around the area first.');
        const assetIds = cmd.asset_ids === undefined ? undefined : checkAssets(cmd.asset_ids);
        const instruction = typeof cmd.instruction === 'string' ? cmd.instruction.slice(0, INSTRUCTION_MOST) : undefined;
        try {
          // A box the artist drew instead of their selection is a rough box again: a figure may run past it.
          if (open.state.strictBox && cmd.box && box.join() !== open.state.roughBox?.join()) open.state = { ...open.state, strictBox: false };
          open.state = await generatePreview(open.host, open.state, { roughBox: box, ...(assetIds ? { assetIds } : {}), ...(instruction ? { instruction } : {}),
            retryFromPreview: !!cmd.retry && open.state.stage === 'preview' }, signal);
        } catch (error) {
          if (signal?.aborted) throw error;
          failed(open.state.id, `The local picture could not be made (${words(error)}): nothing was painted.`);
        }
        return;
      }
      case 'asset_edit_mask': {
        const open = get(cmd.id), mode: MaskMode = cmd.mode === 'whole_box' ? 'whole_box' : 'auto_diff';
        open.state = await setMaskMode(open.host, open.state, mode, Array.isArray(cmd.mark) ? cmd.mark as Mark : null);
        await open.host.openViewerStage3(open.state);
        return;
      }
      case 'asset_edit_adjust_region': {
        const open = get(cmd.id);
        open.state = { ...open.state, stage: 'region' };
        await open.host.openViewerStage1(open.state);
        return;
      }
      case 'asset_edit_discard': {
        const open = get(cmd.id);
        held.delete(open.state.id);
        deps.emit({ type: 'asset_edit_closed', id: open.state.id, reason: 'discarded', message: 'Discarded: nothing was painted.' });
        return;
      }
      case 'asset_edit_paint': {
        const open = get(cmd.id), state = open.state;
        if (state.stage !== 'preview') throw new Error('Generate the preview first.');
        const maskMode: MaskMode = cmd.mask_mode === 'whole_box' ? 'whole_box' : cmd.mask_mode === 'auto_diff' ? 'auto_diff' : state.maskMode;
        const asNewGoal = cmd.as_new_goal === true;
        if (asNewGoal && !deps.hasGoal()) throw new Error('This chat has no goal picture to change: Paint it instead.');
        const info: PaintInfo = { id: state.id, part: state.request.part, instruction: state.request.instruction,
          assets: state.request.assetIds.map(id => deps.reference(id)?.name ?? id), step: open.step };
        try {
          await deps.paintMove(info, (moveSignal, counted) => {
            open.context.counted = counted;
            return executeHybridCrispPaint(open.host, state, { maskMode, mark: Array.isArray(cmd.mark) ? cmd.mark as Mark : state.mark ?? null, asNewGoal }, moveSignal);
          });
        } catch (error) {
          // The goal already holds the change when a pass fails after Use as the new goal: say how to restore it.
          if (open.context.goalUpdated) {
            deps.emit({ type: 'action', seconds: 0, error: true, message: `The edit is in the goal picture, but it was not painted (${words(error)}). Type /original-goal to restore the goal.` });
            open.context.goalUpdated = false;
          }
          throw error;
        }
        held.delete(state.id);
        deps.emit({ type: 'asset_edit_closed', id: state.id, reason: 'painted' });
        return;
      }
      default: throw new Error('Unknown edit command.');
    }
  }

  return { start, autoRun, command, open: (id: string): LocalAssetEditState | null => held.get(id)?.state ?? null, size: () => held.size };
}
export type StudioAssetEdits = ReturnType<typeof studioAssetEdits>;

/** The painter's side: paint_with_asset (Entry A). */
export type PaintWithAssetHost = {
  mode(): string;
  reference(id: string): PictureRef | null;
  start(request: LocalAssetEditRequest, signal?: AbortSignal): Promise<AssetEditOutcome>;
  /** End the painter's turn after this call (the viewer waits for the artist). */
  yieldTurn(): void;
};

/** Both picture tools' `place`. */
export const placeSchema = Type.Array(Type.Number(), { minItems: 4, maxItems: 4,
  description: 'Only for something that is NOT in the painting yet: where it goes, [x, y, width, height] in canvas pixels, around the whole of it (a standing figure: hair to soles, at the size that fits its distance). Look at the canvas and choose it yourself. Leave it out for a part that is already there: the host finds that.' });
const schema = Type.Object({
  reference_ids: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: MAX_ASSETS, uniqueItems: true,
    description: `1 to ${MAX_ASSETS} attached pictures (reference or asset IDs) the edit is made from, in the order they matter.` }),
  part: Type.String({ maxLength: 80, description: 'Where on the canvas, as the artist said it: a part already there ("the car", "the tower") or a spot ("in the water on the left").' }),
  subject: Type.Optional(Type.String({ maxLength: 80, description: 'What is painted there, as a short name of its own ("Hallway man", "Left café woman"): the painting remembers it by this name. Give it whenever `part` is a spot; use the same name when painting it again.' })),
  place: Type.Optional(placeSchema),
  instruction: Type.String({ minLength: 1, maxLength: INSTRUCTION_MOST, description: 'The change in the artist’s words: "put this convertible here", "repaint the tower from this photo".' }),
}, { additionalProperties: false });
type Args = Static<typeof schema>;
const reply = (text: string, details: Record<string, unknown>): AgentToolResult<unknown> => ({ content: [{ type: 'text', text }], details });
const STOP = 'Stop here and end your turn: the artist answers in the viewer, and the host paints the edit itself (one move, Keep or Undo) after Paint it. Do not paint it another way and do not call make_asset.';

export function paintWithAssetTools(host: PaintWithAssetHost): ToolDefinition<any, unknown>[] {
  return [{
    name: 'paint_with_asset', label: 'Painting with an attached picture', executionMode: 'sequential', parameters: schema,
    description: `When the artist asks to paint something INTO the painting from 1 to ${MAX_ASSETS} attached pictures ("put this convertible here", `
      + '"add these two figures by the fountain", "repaint the tower from this photo"): the host makes a local picture of that area with the image model '
      + '(the artist’s AI image allowance; with none they are shown a one-click Enable AI images card), the artist checks the area and the preview in the '
      + 'viewer, and Paint it paints it in native brush strokes inside its area only (coarse dabs, Finish and Accents, one move to keep or undo). Only for '
      + 'requests about attached pictures: other requests ("soften the road shadows") are painted as usual. The picture is never placed as a layer.',
    execute: async (_id: string, args: Args, signal?: AbortSignal) => {
      const mode = host.mode();
      if (mode !== 'agent' && mode !== 'autopilot') throw new Error('Painting is disabled in Ask and Plan: switch to Agent to paint with a picture.');
      const ids = [...new Set(args.reference_ids)];
      for (const id of ids) if (!host.reference(id)) throw new Error(`Unknown picture ${id}: use the ID of an attached reference or asset.`);
      const part = args.part.trim().slice(0, 80), labels = ids.map(id => host.reference(id)?.name ?? id).join(', ');
      const outcome = await host.start({ part, ...(args.subject?.trim() ? { subject: args.subject.trim() } : {}), instruction: args.instruction.trim(), assetIds: ids, entry: 'chat', ...(args.place ? { place: args.place as Rect } : {}) }, signal);
      const details = { asset_edit: { id: outcome.id, stage: outcome.stage, part, assets: ids } };
      if (outcome.stage === 'painted') return reply(`Painted ${part || 'the edit'} from ${labels} inside its area (coarse dabs, Finish and Accents${outcome.result.sharpened ? ', from a sharpened picture' : ''}). Call finish_move.`, details);
      if (mode !== 'autopilot') host.yieldTurn();           // Autopilot has no viewer to wait for: a failure is told and the run goes on
      if (outcome.stage === 'failed') return reply(`Nothing was painted: ${outcome.message} Tell the artist plainly and stop.`, details);
      if (outcome.stage === 'allowance') return reply(`Nothing was painted yet: this edit asks the image model for a local picture, and AI images are off for this chat. The artist was shown Enable AI images for this chat. ${STOP}`, details);
      if (outcome.stage === 'region') return reply(`The region viewer is open for ${part || 'the edit'}${outcome.roughBox ? ', with a proposed box' : ': no box was found, so the artist drags one'}. The artist confirms the area, then sees the preview. ${STOP}`, details);
      return reply(`A preview of ${part || 'the edit'} from ${labels} is open in the viewer${outcome.driftWarning ? ` (warning: ${outcome.driftWarning})` : ''}. ${STOP}`, details);
    },
  }];
}
