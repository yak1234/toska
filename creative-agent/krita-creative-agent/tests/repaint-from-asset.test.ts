// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Repaint from asset (openspec repaint-from-asset 2.1): the tool over a stand-in host. Since the unified local-crop asset
// edit (local-asset-edit.ts) the non-AI fit (asset-fit.ts / asset-light.ts) is off the painting path: a host with the
// unified flow delegates to it, and a host without it (the studio until it wires one) redraws the area in place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repaintTools, type RepaintHost, type AssetRef } from '../src/repaint-from-asset.ts';
import type { LocalAssetEditHost, LocalAssetEditRequest, LocalAssetEditState } from '../src/local-asset-edit.ts';
import type { Shape } from '../src/asset-fit.ts';

const box = (x: number, y: number, w: number, h: number, inside: (i: number, j: number) => boolean = () => true): Shape => {
  const data = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data[j * w + i] = inside(i, j) ? 255 : 0;
  return { bounds: [x, y, w, h], data };
};
const TOWER: AssetRef = { id: 'asset-tower', name: '02-historic-buildings.png', width: 400, height: 400 };
const AREA = { bounds: [1000, 200, 300, 600], mask_path: '/chat/.shapes/paint-only-0.png', name: 'the tower' };

type Calls = { asked: string[]; transfers: Record<string, unknown>[]; kept: { part: string; width: number; height: number }[]; said: string[]; recorded: Record<string, unknown>[] };
function host(over: Partial<RepaintHost> = {}): RepaintHost & { calls: Calls } {
  const calls: Calls = { asked: [], transfers: [], kept: [], said: [], recorded: [] };
  return { calls,
    reference: id => id === TOWER.id ? TOWER : null,
    area: () => AREA,
    ask: async part => { calls.asked.push(part); return { asked: true, reply: 'Question displayed.' }; },
    passed: () => false,
    propose: async () => null,
    shape: async area => box(area.bounds[0]!, area.bounds[1]!, area.bounds[2]!, area.bounds[3]!),
    findInAsset: async () => { throw new Error('the fit is retired: the asset is not searched'); },
    pixels: async ref => ({ width: ref.width, height: ref.height, data: new Uint8Array(ref.width * ref.height * 4).fill(200) }),
    keep: async (_ref, part, picture) => { calls.kept.push({ part, width: picture.width, height: picture.height }); return { id: 'fitted-1', name: 'fitted', width: picture.width, height: picture.height }; },
    transfer: async (_id, recipe) => { calls.transfers.push(recipe); return { content: [{ type: 'text', text: '{"status":"complete"}' }], details: { status: 'complete' } }; },
    emit: event => { calls.said.push(String(event.message ?? '')); },
    record: event => { calls.recorded.push(event); },
    ...over };
}
const run = (h: RepaintHost, args: Record<string, unknown> = {}) =>
  repaintTools(h).find(tool => tool.name === 'repaint_from_asset')!.execute('call-1', { reference_id: TOWER.id, part: 'the tower', preset: 'b) Basic-1', ...args }, undefined, undefined, undefined as never);
const text = (result: { content: { type: string; text?: string }[] }) => result.content.map(c => c.text ?? '').join('\n');

test('with no area it asks for the part’s area first, as ask_for_selection does, and paints nothing', async () => {
  const h = host({ area: () => null });
  const result = await run(h);
  assert.deepEqual(h.calls.asked, ['the tower']);
  assert.equal(h.calls.transfers.length, 0);
  assert.match(text(result), /Question displayed/);
  assert.match(text(result), /repaint_from_asset again/);
});


test('the goal picture the underpainting came from is not repainted this way: the scoped transfer is its tool', async () => {
  const h = host({ placedGoal: async () => true });
  const result = await run(h);
  assert.equal(h.calls.transfers.length + h.calls.asked.length, 0);
  assert.match(text(result), /paint_from_reference inside its area/);
});


// The redraw (8.12; the artist, 2026-11-24: "why not just have it do a photo edit for each one"; Istanbul was painted so).
const redrawn = (calls: { crops: number[][] }, answer: (crop: number[]) => unknown) => ({
  canvas: () => [6000, 4500] as [number, number],
  redraw: async (_asset: AssetRef, _part: string, crop: number[]) => { calls.crops.push(crop); return answer(crop) as never; },
});
const flat = (width: number, height: number) => ({ width, height, data: new Uint8Array(width * height * 4).fill(180) });

test('without the unified flow, a set area is redrawn in place by the image model and only the area is painted from it (no fit is measured)', async () => {
  const seen = { crops: [] as number[][] };
  let kept: { width: number; height: number; data: Uint8Array } | null = null;
  const h = host({ shape: async area => box(area.bounds[0]!, area.bounds[1]!, area.bounds[2]!, area.bounds[3]!, (i, j) => i < 150 && j < 300),   // the area: the top left quarter of its box
    ...redrawn(seen, crop => ({ picture: flat(Math.round(crop[2]! / 4), Math.round(crop[3]! / 4)), model: 'an/image-model', cost: 0.01 })) });
  h.keep = async (_ref, part, picture) => { kept = picture as never; h.calls.kept.push({ part, width: picture.width, height: picture.height }); return { id: 'fitted-r', width: picture.width, height: picture.height }; };
  const result = await run(h);
  const [crop] = seen.crops as [number[]];
  assert.ok(crop[0]! < 1000 && crop[1]! < 200 && crop[0]! + crop[2]! > 1300 && crop[1]! + crop[3]! > 800, 'the crop is the area with what is around it');
  assert.equal(h.calls.transfers.length, 1);
  assert.deepEqual(h.calls.transfers[0]!.target, crop);
  assert.equal(h.calls.transfers[0]!.reference_id, 'fitted-r');
  const picture = kept!, alpha = (cx: number, cy: number) => picture.data[(Math.floor((cy - crop[1]!) / crop[3]! * picture.height) * picture.width + Math.floor((cx - crop[0]!) / crop[2]! * picture.width)) * 4 + 3];
  assert.equal(alpha(1050, 300), 255, 'inside the area it is paint');
  assert.equal(alpha(1250, 700), 0, 'inside the box but outside the area it is see-through');
  assert.equal(alpha(crop[0]! + 5, crop[1]! + 5), 0, 'around the area it is see-through');
  assert.match(text(result), /redrew/);
  assert.match(text(result), /do not run paint_finish/);
  assert.doesNotMatch(text(result), /Nothing was painted/);
  assert.ok(h.calls.recorded.some(e => e.type === 'repaint_redraw' && e.painted === true && e.model === 'an/image-model'));
  assert.ok(!h.calls.recorded.some(e => e.type === 'repaint_fit'), 'no fit is measured');
});

test('each repainted area is told to the host, so passes that read the goal are kept off it (5.4)', async () => {
  const seen = { crops: [] as number[][] }, painted: { part: string; asset: string; bounds: number[]; fitted: string }[] = [];
  const h = host({ painted: done => { painted.push({ part: done.part, asset: done.asset, bounds: done.bounds, fitted: done.fitted.id }); },
    ...redrawn(seen, crop => ({ picture: flat(Math.round(crop[2]! / 4), Math.round(crop[3]! / 4)) })) });
  await run(h);
  assert.deepEqual(painted, [{ part: 'the tower', asset: '02-historic-buildings.png', bounds: [1000, 200, 300, 600], fitted: 'fitted-1' }]);
});

test('the artist answered without an area: the found outline is redrawn, and with none found it says what it needs', async () => {
  const seen = { crops: [] as number[][] };
  const found = { bounds: [900, 100, 300, 600], mask_path: '/chat/.shapes/found-0.png' };
  const h = host({ area: () => null, passed: () => true, propose: async () => found, ...redrawn(seen, crop => ({ picture: flat(Math.round(crop[2]! / 4), Math.round(crop[3]! / 4)) })) });
  await run(h);
  assert.equal(h.calls.asked.length, 0);
  assert.equal(h.calls.transfers.length, 1);
  assert.ok(seen.crops[0]![0]! < 900 && seen.crops[0]![0]! + seen.crops[0]![2]! > 1200);
  const none = host({ area: () => null, passed: () => true });
  const result = await run(none);
  assert.equal(none.calls.transfers.length, 0);
  assert.match(text(result), /select/i);
});

test('a redraw the artist has not allowed (no AI images) paints nothing and says how to allow it', async () => {
  const seen = { crops: [] as number[][] };
  const refusals: string[] = [];
  const h = host({ refused: why => { refusals.push(why); }, ...redrawn(seen, () => ({ refused: 'AI images are off for this chat (allowance 0).' })) });
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 0);
  assert.match(text(result), /Nothing was painted/);
  assert.match(text(result), /AI images are off/);
  assert.match(h.calls.said.join('\n'), /AI images are off/);
  assert.equal(refusals.length, 1);
});

test('a redraw that fails, or a host with no image model, paints nothing and says so (the non-AI fit is retired)', async () => {
  const seen = { crops: [] as number[][] };
  const h = host(redrawn(seen, () => { throw new Error('The image model refused: 500'); }));
  const result = await run(h);
  assert.equal(h.calls.transfers.length + h.calls.kept.length, 0);
  assert.match(text(result), /Nothing was painted/);
  assert.match(text(result), /500/);
  assert.ok(h.calls.recorded.some(e => e.type === 'repaint_redraw' && e.painted === false));
  const none = host();
  const said = await run(none);
  assert.equal(none.calls.transfers.length, 0);
  assert.match(text(said), /Nothing was painted/);
  assert.match(text(said), /image model/);
});

// The unified flow (local-asset-edit.ts): a host that has it hands the repaint over, and the viewer drives it from there.
function unified(stage: LocalAssetEditState['stage'], roughBox: number[] | null = [1000, 200, 300, 600]) {
  const started: LocalAssetEditRequest[] = [];
  const localEdit = { start: async (request: LocalAssetEditRequest) => { started.push(request);
    return { id: 'edit-1', stage, request, roughBox, crop: null, maskMode: 'auto_diff' } as LocalAssetEditState; } };
  return { started, localEdit };
}

test('with the unified flow, the repaint is handed to it: the area becomes its region, and nothing is fitted, asked or transferred here', async () => {
  const { started, localEdit } = unified('preview');
  const h = host({ localEdit });
  const result = await run(h, { name: 'Tower' });
  assert.deepEqual(started, [{ part: 'the tower', instruction: 'Repaint the tower from 02-historic-buildings.png.', assetIds: [TOWER.id], entry: 'chat', existingSelection: [1000, 200, 300, 600] }]);
  assert.equal(h.calls.transfers.length + h.calls.kept.length + h.calls.asked.length, 0);
  assert.match(text(result), /preview/i);
  assert.match(text(result), /stop/i);
  assert.equal((result.details as { local_edit: { id: string; stage: string } }).local_edit.stage, 'preview');
});

test('with the unified flow and no area, the region viewer opens (no area question); with AI images off, the artist is asked to enable them', async () => {
  const region = unified('region', null), h = host({ area: () => null, localEdit: region.localEdit });
  const result = await run(h);
  assert.equal(region.started[0]!.existingSelection, null);
  assert.equal(h.calls.asked.length, 0, 'the viewer asks for the region, not the area card');
  assert.match(text(result), /drag/i);
  const off = unified('allowance'), paused = await run(host({ localEdit: off.localEdit }));
  assert.match(text(paused), /AI images/);
  assert.match(text(paused), /Nothing was painted/);
});

test('AI images off: no area question and no outline search, the allowance card is shown, and nothing is painted', async () => {
  const proposed: string[] = [], refusals: string[] = [], events: Record<string, unknown>[] = [];
  const h = host({ area: () => null, aiRefusal: () => 'AI images are off for this chat (allowance 0).', propose: async part => { proposed.push(part); return null; },
    refused: why => { refusals.push(why); }, redraw: async () => { throw new Error('the image model is not asked'); } });
  h.emit = event => { events.push(event); h.calls.said.push(String(event.message ?? '')); };
  const result = await run(h);
  assert.equal(h.calls.asked.length + proposed.length + h.calls.transfers.length + h.calls.kept.length, 0);
  const card = events.find(e => e.type === 'asset_edit_allowance')!;
  assert.ok(card, 'the allowance event the panel turns into Enable AI images');
  assert.equal(card.reference_id, TOWER.id); assert.equal(card.part, 'the tower');
  assert.deepEqual(card.retry, { tool: 'repaint_from_asset', args: { reference_id: TOWER.id, part: 'the tower', preset: 'b) Basic-1' } });
  assert.match(String(card.message), /AI images are off/);
  assert.match(text(result), /Nothing was painted/);
  assert.match(text(result), /Enable AI images/);
  assert.equal(refusals.length, 1);
  assert.equal((result.details as { allowance?: boolean }).allowance, true);
  // Allowed: the area question comes first as before.
  const allowed = host({ area: () => null, aiRefusal: () => null });
  await run(allowed);
  assert.deepEqual(allowed.calls.asked, ['the tower']);
});
