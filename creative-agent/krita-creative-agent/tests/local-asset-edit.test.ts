// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The unified local-crop asset edit (local-asset-edit.ts) over a stand-in host: the allowance gate, the region, the
// local-crop preview with its difference mask, and the Hybrid Crisp paint pass inside one Krita undo step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  continueAfterAllowance, executeHybridCrispPaint, generatePreview, setMaskMode, startLocalAssetEdit, localCrop,
  MAX_ASSETS, REDRAW_GROW, SHARPEN_ABOVE, WIDE_FINISH_SHARE,
  type EditedCrop, type LocalAssetEditHost, type LocalAssetEditRequest, type LocalAssetEditState, type Rect,
} from '../src/local-asset-edit.ts';
import { COARSE_BASE_MAX, COARSE_BASE_MIN } from '../src/reference-tool.mjs';
import { COARSE_BASE_PLANNED, maskedBaseBudget } from '../src/coarse-base.ts';
import type { ElementRecord } from '../src/element-registry.ts';
import type { Rgba } from '../src/canvas-reference.ts';

const CANVAS: [number, number] = [1000, 800];
const BOX: Rect = [400, 300, 200, 100];                       // the rough box; its crop is [360, 260, 280, 180]

const flat = (width: number, height: number, value = 120): Rgba => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([value, value, value, 255], i);
  return { width, height, data };
};
/** `image` with the rectangle [x, y, w, h] painted red (a ring `thick` wide when given). */
const paint = (image: Rgba, [x, y, w, h]: Rect, thick = 0): Rgba => {
  const data = image.data.slice();
  for (let j = y; j < Math.min(image.height, y + h); j++) for (let i = x; i < Math.min(image.width, x + w); i++) {
    if (thick && i >= x + thick && i < x + w - thick && j >= y + thick && j < y + h - thick) continue;
    data.set([220, 30, 30, 255], (j * image.width + i) * 4);
  }
  return { ...image, data };
};

type Log = { calls: string[]; args: Record<string, unknown[]>; emitted: Record<string, unknown>[] };
type FakeOptions = {
  allowance?: number; selection?: Rect | null; element?: Partial<ElementRecord> | null; box?: Rect | null | 'throw'; proposed?: Rect | null;
  edit?: (crop: Rect, canvasCrop: Rgba) => Rgba; editSize?: (crop: Rect) => [number, number]; drift?: string | null | 'throw';
  sharpen?: 'ok' | 'throw' | 'null'; finishThrows?: boolean; endMoveThrows?: boolean; split?: boolean; onCoarse?: () => void; onAccents?: () => void; lookupThrows?: boolean;
};
function fakeHost(options: FakeOptions = {}): LocalAssetEditHost & Log {
  let allowance = options.allowance ?? 3, made = 0;
  const log: Log = { calls: [], args: {}, emitted: [] };
  const note = (name: string, ...args: unknown[]) => { log.calls.push(name); (log.args[name] ??= []).push(args.length > 1 ? args : args[0]); };
  const element = options.element ? { name: 'vintage convertible', aliases: [], group_id: 'g1', layer_ids: ['l1'], bounds: [100, 500, 300, 200] as ElementRecord['bounds'],
    move: 2, updated_at: '2026-12-01', ...options.element } as ElementRecord : null;
  return { ...log,
    allowance: () => allowance,
    enableAiImages: async () => { note('enableAiImages'); allowance = 1; },
    canvasSize: () => CANVAS,
    activeSelection: async () => { note('activeSelection'); return options.selection ?? null; },
    lookupElement: part => { note('lookupElement', part); if (options.lookupThrows) throw new Error('registry unreadable'); return element; },
    proposedBox: () => { note('proposedBox'); return options.proposed ?? null; },
    locateBox: async part => { note('locateBox', part); if (options.box === 'throw') throw new Error('no finder'); return options.box ?? null; },
    cropCanvas: async crop => { note('cropCanvas', crop); return flat(crop[2], crop[3]); },
    editCropWithAi: async request => {
      note('editCropWithAi', request);
      const image = options.edit ? options.edit(request.crop, request.canvasCrop) : paint(request.canvasCrop, [100, 60, 60, 40]);
      made++;
      return { referenceId: `edit-${made}`, path: `/chat/edits/edit-${made}.png`, size: options.editSize?.(request.crop) ?? [request.crop[2], request.crop[3]], image };
    },
    saveMask: async (plane, bounds, mode) => { note('saveMask', plane, bounds, mode); return `/chat/edits/mask-${log.calls.length}.png`; },
    checkBorderDrift: async check => { note('checkBorderDrift', check); if (options.drift === 'throw') throw new Error('luna down'); return options.drift ?? null; },
    sharpenCrop: async edit => {
      note('sharpenCrop', edit);
      if (options.sharpen === 'throw') throw new Error('sharpen failed');
      if (options.sharpen === 'null') return null;
      return { ...edit, referenceId: `${edit.referenceId}-4x`, path: edit.path.replace('.png', '-4x.png'), size: [edit.size[0] * 4, edit.size[1] * 4] };
    },
    openViewerStage1: state => { note('openViewerStage1', state); },
    openViewerStage3: state => { note('openViewerStage3', state); },
    setPaintOnlyMask: async mask => { note('setPaintOnlyMask', mask); },
    clearPaintOnlyMask: async () => { note('clearPaintOnlyMask'); },
    beginMove: async name => { note('beginMove', name); return { status: 'ok', agent_move: true }; },
    endMove: async () => { note('endMove'); if (options.endMoveThrows) throw new Error('bridge gone'); return options.split ? { status: 'ok', closed: true, split: true } : { status: 'ok', closed: true }; },
    runCoarseBase: async run => { note('runCoarseBase', run); options.onCoarse?.(); return { groupId: 'group-7', layerIds: ['coarse'] }; },
    runLocalFinish: async run => { note('runLocalFinish', run); if (options.finishThrows) throw new Error('finish_pass failed'); return { layerIds: ['finish'] }; },
    runLocalAccents: async run => { note('runLocalAccents', run); options.onAccents?.(); return { layerIds: ['accents'], count: 37 }; },
    updateGoalFromLocalCrop: async update => { note('updateGoalFromLocalCrop', update); },
    registerPaintedElement: entry => { note('registerPaintedElement', entry); },
    assetLabel: id => `${id}.png`,
    emit: event => { log.emitted.push(event); },
  };
}
const REQUEST: LocalAssetEditRequest = { part: 'vintage convertible', instruction: 'put this convertible here', assetIds: ['ref-car'], entry: 'chat' };
const IMAGE_CALLS = (h: Log) => h.calls.filter(c => c === 'editCropWithAi').length;

async function preview(h: LocalAssetEditHost, box: Rect = BOX): Promise<LocalAssetEditState> {
  const start = await startLocalAssetEdit(h, { ...REQUEST, part: 'nothing registered' });
  return generatePreview(h, start, { roughBox: box });
}

// ----- 1. the allowance gate --------------------------------------------------------------------------------------------

test('allowance 0 pauses in the allowance stage with no image-model call; enabling it goes on to Stage 1', async () => {
  const h = fakeHost({ allowance: 0, box: BOX });
  const state = await startLocalAssetEdit(h, REQUEST);
  assert.equal(state.stage, 'allowance');
  assert.equal(IMAGE_CALLS(h), 0);
  assert.deepEqual(h.calls, [], 'nothing is looked up, located or opened before the artist allows AI images');
  assert.ok(h.emitted.some(e => e.type === 'asset_edit_allowance' && e.id === state.id));
  // A preview asked for while the allowance is 0 spends nothing either.
  const paused = await generatePreview(h, { ...state, stage: 'region' }, { roughBox: BOX });
  assert.equal(paused.stage, 'allowance');
  assert.equal(IMAGE_CALLS(h), 0);
  const resumed = await continueAfterAllowance(h, state);
  assert.equal(h.calls[0], 'enableAiImages');
  assert.equal(resumed.stage, 'region');
  assert.equal(resumed.id, state.id);
  assert.deepEqual(resumed.roughBox, BOX);
});

// ----- 2. Stage 1: the region -------------------------------------------------------------------------------------------

test('Stage 1: an active Krita selection is used directly and skips the region viewer', async () => {
  const h = fakeHost({ selection: [420, 310, 100, 60], element: {}, box: BOX });
  const state = await startLocalAssetEdit(h, REQUEST);
  assert.equal(state.stage, 'preview');
  assert.deepEqual(state.roughBox, [420, 310, 100, 60]);
  assert.ok(!h.calls.includes('lookupElement') && !h.calls.includes('locateBox') && !h.calls.includes('openViewerStage1'));
  assert.ok(h.calls.includes('openViewerStage3'));
  // A selection the entry point already holds wins over asking Krita.
  const given = fakeHost({ selection: [1, 1, 50, 50] });
  const held = await startLocalAssetEdit(given, { ...REQUEST, existingSelection: [430, 320, 80, 40] });
  assert.deepEqual(held.roughBox, [430, 320, 80, 40]);
  assert.ok(!given.calls.includes('activeSelection'));
});

test('Stage 1: a registered element pre-fills the box (no re-detection), then the Finder, then an empty box to drag', async () => {
  const registered = fakeHost({ element: {}, box: BOX });
  const fromRegistry = await startLocalAssetEdit(registered, REQUEST);
  assert.equal(fromRegistry.stage, 'region');
  assert.deepEqual(fromRegistry.roughBox, [100, 500, 300, 200]);
  assert.ok(!registered.calls.includes('locateBox'));
  assert.deepEqual(registered.calls.slice(0, 2), ['activeSelection', 'lookupElement']);
  assert.ok(registered.calls.includes('openViewerStage1'));

  const located = fakeHost({ box: BOX });
  const fromFinder = await startLocalAssetEdit(located, REQUEST);
  assert.deepEqual(fromFinder.roughBox, BOX);
  assert.deepEqual(located.calls.slice(0, 3), ['activeSelection', 'lookupElement', 'locateBox']);

  for (const box of [null, 'throw'] as const) {
    const h = fakeHost({ box });
    const state = await startLocalAssetEdit(h, REQUEST);             // never throws, never a grid
    assert.equal(state.stage, 'region');
    assert.equal(state.roughBox, null);
    assert.ok(h.calls.includes('openViewerStage1'), 'the viewer opens ready to drag a box');
    assert.equal(IMAGE_CALLS(h), 0);
    assert.ok(!h.emitted.some(e => e.type === 'error'));
  }
});

// ----- 3. Stage 2: the local-crop preview and its mask ------------------------------------------------------------------

test('the crop is the rough box grown by REDRAW_GROW of its longer side, clamped to the canvas', () => {
  assert.equal(REDRAW_GROW, 0.2);
  assert.deepEqual(localCrop(BOX, CANVAS), [360, 260, 280, 180]);
  assert.deepEqual(localCrop([0, 0, 300, 200], CANVAS), [0, 0, 360, 260]);
  assert.deepEqual(localCrop([800, 700, 200, 100], CANVAS), [760, 660, 240, 140]);
});

test('generatePreview crops the canvas, sends the crop and the assets, and keeps a feathered diff mask inside the rough box', async () => {
  const h = fakeHost();
  const state = await preview(h);
  assert.equal(state.stage, 'preview');
  assert.deepEqual(state.crop, [360, 260, 280, 180]);
  assert.deepEqual(h.args.cropCanvas![0], [360, 260, 280, 180]);
  const request = h.args.editCropWithAi![0] as { assetIds: string[]; prompt: string; crop: Rect };
  assert.deepEqual(request.assetIds, ['ref-car']);
  assert.match(request.prompt, /ref-car\.png/);
  assert.match(request.prompt, /put this convertible here/);
  assert.equal(state.editImagePath, '/chat/edits/edit-1.png');
  assert.deepEqual(state.editSize, [280, 180]);
  assert.equal(state.maskMode, 'auto_diff');
  assert.ok(state.maskPath);
  const [x, y, w, hgt] = state.maskBounds!;
  assert.ok(x >= 400 && y >= 300 && x + w <= 600 && y + hgt <= 400, `the mask stays inside the rough box: ${state.maskBounds}`);
  assert.ok(x <= 460 && y <= 320 && x + w >= 520 && y + hgt >= 360, 'and covers the change');
  assert.ok(state.maskShare! > 0 && state.maskShare! < 0.02);
  assert.ok(h.calls.indexOf('openViewerStage3') > h.calls.indexOf('saveMask'));
  // The saved plane: soft at its edge (feathered), full inside, nothing outside the rough box.
  const [plane, bounds] = h.args.saveMask![0] as [{ width: number; height: number; data: Uint8Array }, Rect];
  assert.deepEqual(bounds, state.maskBounds);
  assert.equal(plane.width * plane.height, plane.data.length);
  assert.ok(plane.data.some(v => v > 0 && v < 255), 'a feathered border');
  assert.ok(plane.data.some(v => v === 255));
});

test('generatePreview enforces MAX_ASSETS before any image call', async () => {
  assert.equal(MAX_ASSETS, 4);
  const h = fakeHost();
  const start = await startLocalAssetEdit(h, REQUEST);
  await assert.rejects(generatePreview(h, start, { roughBox: BOX, assetIds: ['a', 'b', 'c', 'd', 'e'] }), /4/);
  assert.equal(IMAGE_CALLS(h), 0);
  const four = await generatePreview(h, start, { roughBox: BOX, assetIds: ['a', 'b', 'c', 'd'] });
  assert.deepEqual((h.args.editCropWithAi![0] as { assetIds: string[] }).assetIds, ['a', 'b', 'c', 'd']);
  assert.deepEqual(four.request.assetIds, ['a', 'b', 'c', 'd']);
});

test('setMaskMode switches the preview to the whole rough box, and back', async () => {
  const h = fakeHost();
  const state = await preview(h);
  const whole = await setMaskMode(h, state, 'whole_box');
  assert.equal(whole.maskMode, 'whole_box');
  assert.deepEqual(whole.maskBounds, BOX);
  assert.ok(whole.maskShare! > state.maskShare!);
  assert.notEqual(whole.maskPath, state.maskPath);
  const back = await setMaskMode(h, whole, 'auto_diff');
  assert.deepEqual(back.maskBounds, state.maskBounds);
  assert.equal(IMAGE_CALLS(h), 1, 'a mask toggle never asks the image model again');
});

test('border drift attaches a warning; a failed drift check warns of nothing', async () => {
  const drifted = await preview(fakeHost({ drift: 'The sky outside the box changed colour.' }));
  assert.equal(drifted.driftWarning, 'The sky outside the box changed colour.');
  const failed = await preview(fakeHost({ drift: 'throw' }));
  assert.equal(failed.driftWarning, null);
  assert.equal(failed.stage, 'preview');
});

test('Try again from the preview edits the last picture with the new words', async () => {
  const h = fakeHost();
  const first = await preview(h);
  const again = await generatePreview(h, first, { roughBox: BOX, instruction: 'make it red', retryFromPreview: true });
  const second = h.args.editCropWithAi![1] as { from: EditedCrop | null; instruction: string };
  assert.equal(second.from?.path, first.editImagePath);
  assert.equal(second.instruction, 'make it red');
  assert.equal(again.editImagePath, '/chat/edits/edit-2.png');
  assert.equal(again.id, first.id);
});

// ----- 4. Stage 4: the Hybrid Crisp paint pass --------------------------------------------------------------------------

const STAGE4 = ['setPaintOnlyMask', 'beginMove', 'runCoarseBase', 'runLocalFinish', 'runLocalFinish', 'runLocalAccents', 'endMove', 'clearPaintOnlyMask', 'registerPaintedElement'];
const after = (h: Log, start: string) => h.calls.slice(h.calls.indexOf(start));

test('Hybrid Crisp: coarse base, fine local Finish under the mask, Accents without the ask, inside one move, then the element is registered', async () => {
  const h = fakeHost();
  const state = await preview(h);
  const done = await executeHybridCrispPaint(h, state, { maskMode: 'auto_diff' });
  assert.deepEqual(after(h, 'setPaintOnlyMask'), STAGE4);
  assert.ok(!h.calls.includes('sharpenCrop'), 'not enlarged: no sharpen');
  const coarse = h.args.runCoarseBase![0] as { budget: number; crop: Rect; edit: EditedCrop };
  const landing = coarse.budget * state.maskShare! * CANVAS[0] * CANVAS[1] / (state.crop![2] * state.crop![3]);
  assert.ok(coarse.budget === COARSE_BASE_PLANNED || (landing >= COARSE_BASE_MIN - 1 && landing <= COARSE_BASE_MAX + 1), `${landing} strokes land on the subject`);
  assert.ok(COARSE_BASE_MIN === 15000 && COARSE_BASE_MAX === 25000);
  assert.deepEqual(coarse.crop, state.crop);
  const finish = h.args.runLocalFinish![0] as { detail: string; mask: { path: string; bounds: Rect } };
  assert.deepEqual((h.args.runLocalFinish as { detail: string }[]).map(f => f.detail), ['fine', 'crisp']);
  assert.deepEqual(finish.mask, { path: state.maskPath, bounds: state.maskBounds });
  assert.deepEqual(h.args.setPaintOnlyMask![0], { path: state.maskPath, bounds: state.maskBounds });
  const accents = h.args.runLocalAccents![0] as { skipConfirm: boolean; max: number };
  assert.equal(accents.skipConfirm, true); assert.equal(accents.max, 400);
  const element = h.args.registerPaintedElement![0] as { name: string; group_id: string; layer_ids: string[]; bounds: Rect; fitted_id: string; asset_name: string };
  assert.equal(element.group_id, 'group-7');
  assert.deepEqual(element.layer_ids, ['coarse', 'finish', 'finish', 'accents']);
  assert.deepEqual(element.bounds, state.maskBounds);
  assert.equal(element.fitted_id, 'edit-1');
  assert.equal(element.asset_name, 'ref-car.png');
  assert.deepEqual({ ...done, moveName: typeof done.moveName }, { moveName: 'string', groupId: 'group-7', layerIds: ['coarse', 'finish', 'finish', 'accents'], sharpened: false, finishDetail: 'fine', accentCount: 37 });
  assert.equal(h.args.beginMove![0], done.moveName);
});

test('the base budget is spent on what is painted, not on the crop around it', () => {
  const crop = [0, 0, 1754, 3558];
  assert.equal(maskedBaseBudget(crop, 1754 * 3558), COARSE_BASE_MAX, 'the whole crop painted: as before');
  const quarter = maskedBaseBudget(crop, 1754 * 3558 / 4);
  assert.ok(Math.abs(quarter / 4 - COARSE_BASE_MIN) < 1, 'a narrow figure gets the strokes of its own area');
  assert.equal(maskedBaseBudget(crop, 1), COARSE_BASE_PLANNED, 'a sliver does not plan without end');
});

test('Hybrid Crisp: a mask over WIDE_FINISH_SHARE of the canvas steps Finish down to normal', async () => {
  assert.equal(WIDE_FINISH_SHARE, 0.35);
  const h = fakeHost({ edit: (_crop, canvas) => paint(canvas, [0, 0, canvas.width, canvas.height]) });
  const state = await preview(h, [100, 100, 800, 600]);
  assert.ok(state.maskShare! > WIDE_FINISH_SHARE, `share ${state.maskShare}`);
  const done = await executeHybridCrispPaint(h, state, { maskMode: 'auto_diff' });
  assert.equal(done.finishDetail, 'normal');
  assert.deepEqual((h.args.runLocalFinish as { detail: string }[]).map(f => f.detail), ['normal']);
});

test('Hybrid Crisp: sharpens first when the crop is enlarged over SHARPEN_ABOVE, and paints unsharpened when sharpening fails', async () => {
  assert.equal(SHARPEN_ABOVE, 1.25);
  const small = (crop: Rect): [number, number] => [Math.floor(crop[2] / 2.8), Math.floor(crop[3] / 2.8)];
  const h = fakeHost({ editSize: small });
  const done = await executeHybridCrispPaint(h, await preview(h), { maskMode: 'auto_diff' });
  assert.equal(done.sharpened, true);
  assert.ok(h.calls.indexOf('sharpenCrop') < h.calls.indexOf('beginMove'), 'sharpen is AI work: before the move opens');
  assert.equal((h.args.runCoarseBase![0] as { edit: EditedCrop }).edit.referenceId, 'edit-1-4x');
  assert.equal((h.args.runLocalFinish![0] as { edit: EditedCrop }).edit.referenceId, 'edit-1-4x');
  for (const sharpen of ['throw', 'null'] as const) {
    const failing = fakeHost({ editSize: small, sharpen });
    const result = await executeHybridCrispPaint(failing, await preview(failing), { maskMode: 'auto_diff' });
    assert.equal(result.sharpened, false);
    assert.equal((failing.args.runCoarseBase![0] as { edit: EditedCrop }).edit.referenceId, 'edit-1');
    assert.deepEqual(after(failing, 'setPaintOnlyMask'), STAGE4);
  }
  // 1.99x, a figure on a large canvas, is enlarged enough to blur a face; exactly the limit is not over it.
  const figure = fakeHost({ editSize: crop => [Math.ceil(crop[2] / 1.99), Math.ceil(crop[3] / 1.99)] });
  assert.equal((await executeHybridCrispPaint(figure, await preview(figure), { maskMode: 'auto_diff' })).sharpened, true);
  const even = fakeHost({ editSize: crop => [crop[2] / SHARPEN_ABOVE, crop[3] / SHARPEN_ABOVE] });
  assert.equal((await executeHybridCrispPaint(even, await preview(even), { maskMode: 'auto_diff' })).sharpened, false);
});

test('Hybrid Crisp: the whole_box toggle at Paint it paints under the whole rough box', async () => {
  const h = fakeHost();
  const state = await preview(h);
  await executeHybridCrispPaint(h, state, { maskMode: 'whole_box' });
  assert.deepEqual((h.args.setPaintOnlyMask![0] as { bounds: Rect }).bounds, BOX);
  assert.deepEqual((h.args.runLocalFinish![0] as { mask: { bounds: Rect } }).mask.bounds, BOX);
});

// ----- 5. a failure mid-Stage 4 never leaves Krita stuck ----------------------------------------------------------------

test('a failing pass still ends the move and clears Paint only here, and registers nothing', async () => {
  const h = fakeHost({ finishThrows: true });
  await assert.rejects(executeHybridCrispPaint(h, await preview(h), { maskMode: 'auto_diff' }), /finish_pass failed/);
  assert.deepEqual(after(h, 'setPaintOnlyMask'), ['setPaintOnlyMask', 'beginMove', 'runCoarseBase', 'runLocalFinish', 'endMove', 'clearPaintOnlyMask']);
  // endMove itself failing does not skip clearing the mask.
  const both = fakeHost({ finishThrows: true, endMoveThrows: true });
  await assert.rejects(executeHybridCrispPaint(both, await preview(both), { maskMode: 'auto_diff' }), /finish_pass failed/);
  assert.ok(both.calls.includes('clearPaintOnlyMask'));
});

test('Stop between passes ends the move and clears the mask; a split move is reported', async () => {
  const controller = new AbortController();
  const h = fakeHost({ onCoarse: () => controller.abort() });
  await assert.rejects(executeHybridCrispPaint(h, await preview(h), { maskMode: 'auto_diff' }, controller.signal), { name: 'AbortError' });
  assert.deepEqual(after(h, 'setPaintOnlyMask'), ['setPaintOnlyMask', 'beginMove', 'runCoarseBase', 'endMove', 'clearPaintOnlyMask']);
  const split = fakeHost({ split: true });
  const done = await executeHybridCrispPaint(split, await preview(split), { maskMode: 'auto_diff' });
  assert.equal(done.split, true);
  assert.ok(split.emitted.some(e => e.type === 'asset_edit_split'));
});

test('Stage 4 refuses a state with no preview, touching nothing', async () => {
  const h = fakeHost({ box: BOX });
  const region = await startLocalAssetEdit(h, REQUEST);
  await assert.rejects(executeHybridCrispPaint(h, region, { maskMode: 'auto_diff' }), /preview/);
  assert.ok(!h.calls.includes('beginMove') && !h.calls.includes('setPaintOnlyMask'));
});

// ----- 6. Use as the new goal -------------------------------------------------------------------------------------------

test('asNewGoal puts the local crop and its feathered mask into the goal before painting', async () => {
  const h = fakeHost();
  const state = await preview(h);
  await executeHybridCrispPaint(h, state, { maskMode: 'auto_diff', asNewGoal: true });
  const update = h.args.updateGoalFromLocalCrop![0] as { edit: EditedCrop; crop: Rect; mask: { path: string; bounds: Rect } };
  assert.equal(update.edit.path, state.editImagePath);
  assert.deepEqual(update.crop, state.crop);
  assert.deepEqual(update.mask, { path: state.maskPath, bounds: state.maskBounds });
  assert.ok(h.calls.indexOf('updateGoalFromLocalCrop') < h.calls.indexOf('beginMove'));
  const plain = fakeHost();
  await executeHybridCrispPaint(plain, await preview(plain), { maskMode: 'auto_diff' });
  assert.ok(!plain.calls.includes('updateGoalFromLocalCrop'));
});

// ----- fix round 1 ------------------------------------------------------------------------------------------------------

test('a failing endMove is told to the artist (the move may still be open), and the mask is still cleared', async () => {
  const h = fakeHost({ endMoveThrows: true });
  await executeHybridCrispPaint(h, await preview(h), { maskMode: 'auto_diff' });
  assert.ok(h.calls.includes('clearPaintOnlyMask'));
  assert.ok(h.emitted.some(e => e.type === 'action' && /move/i.test(String(e.message)) && /bridge gone/.test(String(e.message))), JSON.stringify(h.emitted));
});

test('a throwing Element Registry lookup falls through to the Finder', async () => {
  const h = fakeHost({ lookupThrows: true, box: BOX });
  const state = await startLocalAssetEdit(h, REQUEST);
  assert.equal(state.stage, 'region');
  assert.deepEqual(state.roughBox, BOX);
  assert.ok(h.calls.includes('locateBox'));
});

test('Stop during the accents registers nothing; the move still ends and the mask is cleared', async () => {
  const controller = new AbortController();
  const h = fakeHost({ onAccents: () => controller.abort() });
  await assert.rejects(executeHybridCrispPaint(h, await preview(h), { maskMode: 'auto_diff' }, controller.signal), { name: 'AbortError' });
  assert.deepEqual(after(h, 'setPaintOnlyMask'), ['setPaintOnlyMask', 'beginMove', 'runCoarseBase', 'runLocalFinish', 'runLocalFinish', 'runLocalAccents', 'endMove', 'clearPaintOnlyMask']);
});

// Final review: Stage 1 order is selection, registry, Finder, and only then the pinned area (a suggestion for when nothing found the part).
test('Stage 1: the Finder\'s box beats a pinned area; the pinned area is proposed only when the Finder found nothing; the registry beats both', async () => {
  const PINNED: Rect = [10, 10, 100, 300];
  const found = fakeHost({ proposed: PINNED, box: BOX });
  assert.deepEqual((await startLocalAssetEdit(found, REQUEST)).roughBox, BOX);
  assert.ok(!found.calls.includes('proposedBox'), 'not even asked');
  for (const box of [null, 'throw'] as const) {
    const none = fakeHost({ proposed: PINNED, box });
    assert.deepEqual((await startLocalAssetEdit(none, REQUEST)).roughBox, PINNED);
    assert.deepEqual(none.calls.filter(c => c === 'locateBox' || c === 'proposedBox'), ['locateBox', 'proposedBox']);
  }
  const registered = fakeHost({ proposed: PINNED, box: BOX, element: {} });
  assert.deepEqual((await startLocalAssetEdit(registered, REQUEST)).roughBox, [100, 500, 300, 200]);
});

// ----- a figure larger than its box (live 2026-12-31, The Briefcase) -----------------------------------------------------

/** The change from 20 px inside the box's top to 12 px under its bottom (the crop is [360, 260, 280, 180], the box [40, 40, 200, 100] in it). */
const TALL = (_crop: Rect, canvasCrop: Rgba) => paint(canvasCrop, [100, 60, 60, 92]);

test('a figure past the box is painted whole, and the drift check looks outside the grown area', async () => {
  const h = fakeHost({ edit: TALL });
  const state = await preview(h);
  const [, y, , hgt] = state.maskBounds!;
  assert.ok(y + hgt >= 412, `the mask reaches the figure's end: ${state.maskBounds}`);
  assert.equal(state.driftWarning, null);
  const { box } = h.args.checkBorderDrift![0] as { box: Rect };
  assert.ok(box[1] + box[3] >= 152, `the figure itself is not checked as drift: ${box}`);
  const back = await setMaskMode(h, await setMaskMode(h, state, 'whole_box'), 'auto_diff');
  assert.deepEqual(back.maskBounds, state.maskBounds);
});

test('a selection is never grown: the preview warns that the figure is cut off there', async () => {
  const h = fakeHost({ edit: TALL, selection: BOX });
  const state = await startLocalAssetEdit(h, REQUEST);
  const [, y, , hgt] = state.maskBounds!;
  assert.ok(y + hgt <= 400, `${state.maskBounds}`);
  assert.match(state.driftWarning ?? '', /cut off/);
});

test('the painted element is named after its subject, not after the place it stands', async () => {
  const h = fakeHost();
  const start = await startLocalAssetEdit(h, { ...REQUEST, part: 'gold pier left of the elevator', subject: 'Hallway man' });
  await executeHybridCrispPaint(h, await generatePreview(h, start, { roughBox: BOX }), { maskMode: 'auto_diff' });
  const element = h.args.registerPaintedElement![0] as { name: string };
  assert.equal(element.name, 'Hallway man');
  assert.match(String(h.args.beginMove![0]), /^Hallway man/);
});
