// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Repaint from asset (openspec repaint-from-asset 2.1): the tool over a stand-in host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repaintTools, type RepaintHost, type AssetRef } from '../src/repaint-from-asset.ts';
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
    findInAsset: async () => box(100, 50, 150, 300),                       // the tower in its asset: the same proportions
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

test('with the area set it fits the asset’s part into the area’s box and transfers the fitted picture there', async () => {
  const h = host();
  const result = await run(h);
  assert.equal(h.calls.asked.length, 0);
  assert.deepEqual(h.calls.kept, [{ part: 'the tower', width: 150, height: 300 }]);       // 2x both ways: the asset’s own detail
  assert.equal(h.calls.transfers.length, 1);
  const recipe = h.calls.transfers[0]!;
  assert.equal(recipe.reference_id, 'fitted-1');
  assert.deepEqual(recipe.source, [0, 0, 150, 300]);
  assert.deepEqual(recipe.target, [1000, 200, 300, 600]);
  assert.equal(recipe.preset, 'b) Basic-1');
  assert.match(String(recipe.name), /tower/i);
  assert.match(text(result), /"fits":true/);
  assert.equal(h.calls.recorded[0]!.type, 'repaint_fit');
});

test('a poor fit paints nothing, tells the artist why, and does not send the painter to an AI image', async () => {
  const h = host({ findInAsset: async () => box(0, 0, 400, 100) });                    // a wide strip for a tall area
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 0);
  assert.equal(h.calls.kept.length, 0);
  assert.match(h.calls.said.join('\n'), /does not fit/);
  assert.match(text(result), /Nothing was painted/);
  assert.match(text(result), /stretched/);
  assert.match(text(result), /make_asset/);
});

test('an asset that is its part all over is used whole', async () => {
  const h = host({ findInAsset: async () => null, area: () => ({ ...AREA, bounds: [0, 0, 600, 600] }) });
  await run(h);
  assert.deepEqual(h.calls.transfers[0]!.source, [0, 0, 400, 400]);
  assert.deepEqual(h.calls.transfers[0]!.target, [0, 0, 600, 600]);
});

test('the artist answered without an area: the found outline is the shape, and with none found it says what it needs', async () => {
  const found = { bounds: [900, 100, 300, 600], mask_path: '/chat/.shapes/found-0.png' };
  const h = host({ area: () => null, passed: () => true, propose: async () => found });
  await run(h);
  assert.equal(h.calls.asked.length, 0);
  assert.deepEqual(h.calls.transfers[0]!.target, [900, 100, 300, 600]);
  const none = host({ area: () => null, passed: () => true });
  const result = await run(none);
  assert.equal(none.calls.transfers.length, 0);
  assert.match(text(result), /select/i);
});

test('an asset too small for the area is sharpened once first when the host can', async () => {
  let sharpened = 0;
  const small = box(0, 0, 100, 200), large = box(0, 0, 400, 800);
  const h = host({ findInAsset: async ref => ref.width > 400 ? large : small,
    sharpen: async ref => { sharpened++; return { ...ref, width: ref.width * 4, height: ref.height * 4 }; } });
  await run(h);
  assert.equal(sharpened, 1);
  assert.equal(h.calls.transfers.length, 1);
  const cannot = host({ findInAsset: async () => small });
  const result = await run(cannot);
  assert.equal(cannot.calls.transfers.length, 0);
  assert.match(text(result), /too small/);
});

test('the part not found in the asset, or an unknown asset, paints nothing and says so', async () => {
  const h = host({ findInAsset: async () => { throw new Error('I could not see the tower on the painting.'); } });
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 0);
  assert.match(text(result), /could not find the tower in 02-historic-buildings/);
  await assert.rejects(async () => run(host(), { reference_id: 'nope' }), /attached/);
});

test('the goal picture the underpainting came from is not repainted this way: the scoped transfer is its tool', async () => {
  const h = host({ placedGoal: async () => true });
  const result = await run(h);
  assert.equal(h.calls.transfers.length + h.calls.asked.length, 0);
  assert.match(text(result), /paint_from_reference inside its area/);
});

test('one name, several things: the asset’s piece is repainted into the piece of the area it matches; the rest is left and said', async () => {
  // The area: a tall block (the tower) and, apart from it, a wide low strip. The asset holds the tall block alone.
  const area = box(1000, 200, 900, 600, (i, j) => i < 300 || (i >= 500 && j >= 520));
  const h = host({ shape: async () => area, findInAsset: async () => box(100, 50, 150, 300) });
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 1);
  assert.deepEqual(h.calls.transfers[0]!.target, [1000, 200, 300, 600]);
  assert.match(h.calls.said.join('\n'), /1 separate piece of the area matched nothing/);
  assert.match(text(result), /left_as_it_was/);
  assert.equal((h.calls.recorded[0]!.pieces as unknown[]).length, 1);
});

test('each repainted area is told to the host, so passes that read the goal are kept off it (5.4)', async () => {
  const painted: { part: string; asset: string; bounds: number[]; fitted: string }[] = [];
  const h = host({ painted: done => { painted.push({ part: done.part, asset: done.asset, bounds: done.bounds, fitted: done.fitted.id }); } });
  const result = await run(h);
  assert.deepEqual(painted, [{ part: 'the tower', asset: '02-historic-buildings.png', bounds: [1000, 200, 300, 600], fitted: 'fitted-1' }]);
  assert.match(text(result), /do not run paint_finish/);
  const refused = host({ findInAsset: async () => box(0, 0, 400, 100), painted: () => { throw new Error('nothing was painted'); } });
  await run(refused);
});

test('an asset that is its part all over (a sky) is not stretched to a box of other proportions: a window of it with the area’s proportions is taken', async () => {
  // The sky fills its 400 x 400 asset; on the painting it is a wide band at the top of a 1200 x 900 canvas, with a ragged lower edge.
  const band = box(0, 0, 1200, 300, (i, j) => j < 150 || i % 3 === 0);
  const h = host({ findInAsset: async () => null, area: () => ({ ...AREA, bounds: [0, 0, 1200, 300] }), shape: async () => band, canvas: () => [1200, 900],
    pixels: async ref => ({ width: ref.width, height: ref.height, data: new Uint8Array(ref.width * ref.height * 4).fill(200) }),
    sharpen: async ref => ({ ...ref, width: ref.width * 4, height: ref.height * 4 }) });
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 1, text(result));
  assert.deepEqual(h.calls.transfers[0]!.target, [0, 0, 1200, 300]);
  assert.equal(h.calls.kept[0]!.width / h.calls.kept[0]!.height, 4, 'the area’s proportions, not the asset’s');
  const fit = h.calls.recorded[0]!;
  assert.equal(fit.window !== undefined && (fit.window as number[])[1], 0, 'an area at the top of the canvas takes the top of the asset');
  assert.equal(fit.fits, true);
  // At the bottom of the canvas: the bottom of the asset.
  const low = host({ findInAsset: async () => null, area: () => ({ ...AREA, bounds: [0, 600, 1200, 300] }), shape: async () => box(0, 600, 1200, 300), canvas: () => [1200, 900],
    sharpen: async ref => ({ ...ref, width: ref.width * 4, height: ref.height * 4 }) });
  await run(low);
  const window = low.calls.recorded[0]!.window as number[];
  assert.equal(window[1]! + window[3]!, 1600, 'the sharpened asset’s bottom edge');
});

test('a refused fit is told to the host, so the move may end without painting', async () => {
  const refused: string[] = [];
  const h = host({ findInAsset: async () => box(0, 0, 400, 100), refused: why => { refused.push(why); } });
  await run(h);
  assert.equal(refused.length, 1); assert.match(refused[0]!, /stretched/);
});

test('a host that sharpens the asset in place (the chat’s own record) is still seen as sharpened', async () => {
  const record: AssetRef = { ...TOWER };
  const small = box(0, 0, 100, 200), large = box(0, 0, 400, 800);
  const h = host({ reference: () => record, findInAsset: async ref => ref.width > 400 ? large : small,
    sharpen: async ref => { ref.width *= 4; ref.height *= 4; return ref; } });
  await run(h);
  assert.equal(h.calls.transfers.length, 1);
});

test('an asset that is its part all over takes the canvas’s light where the host can show the canvas; a found part keeps its own', async () => {
  const sky = { bounds: [0, 0, 4000, 1000], mask_path: '/chat/.shapes/sky.png', name: 'the sky' };
  const kept: { data: Uint8Array | Uint8ClampedArray; width: number }[] = [], asked: number[][] = [];
  const over: Partial<RepaintHost> = {
    area: () => sky, findInAsset: async () => null, reference: () => ({ id: 'asset-sky', name: '01-sky.png', width: 2400, height: 1600 }),
    pixels: async ref => { const data = new Uint8Array(ref.width * ref.height * 4); for (let i = 0; i < data.length; i += 4) data.set([20, 30, 110, 255], i); return { width: ref.width, height: ref.height, data }; },
    canvasPixels: async bounds => { asked.push(bounds); const data = new Uint8Array(100 * 25 * 4); for (let i = 0; i < data.length; i += 4) data.set([200, 120, 40, 255], i); return { width: 100, height: 25, data }; },
    keep: async (_ref, _part, picture) => { kept.push(picture); return { id: 'fitted-sky', width: picture.width, height: picture.height }; },
  };
  const lit = host(over), result = await run(lit, { reference_id: 'asset-sky', part: 'the sky' });
  assert.deepEqual(asked, [[0, 0, 4000, 1000]]);
  const middle = (kept[0]!.data.length / 8 | 0) * 4 + kept[0]!.width * 2;
  assert.ok(Math.abs(kept[0]!.data[middle]! - 200) < 8 && Math.abs(kept[0]!.data[middle + 2]! - 40) < 8, 'the fitted sky has the canvas’s colour');
  assert.equal((result.details as { repaint: { pieces: { light?: boolean }[] } }).repaint.pieces[0]!.light, true);
  // No canvas to show: the asset's own colours, as before.
  kept.length = 0;
  await run(host({ ...over, canvasPixels: async () => null }), { reference_id: 'asset-sky', part: 'the sky' });
  assert.ok(kept[0]!.data[middle]! < 30);
  // A found part (a tower with its own lit windows) is never relit.
  const tower = host({ canvasPixels: async () => { throw new Error('not asked for a found part'); } });
  await run(tower);
  assert.equal(tower.calls.transfers.length, 1);
});

test('a small piece that happens to match is not the element: pieces covering little of the area paint nothing (live, test-17: a tiny car bottom left)', async () => {
  // The area found for "the car" is most of the lower canvas in three pieces; only a small one has the car's shape.
  const area = box(0, 1800, 1500, 800, (i, j) => (j < 300) || (i >= 900 && j >= 400) || (i >= 150 && i < 550 && j >= 450 && j < 750));
  const h = host({ area: () => ({ ...AREA, bounds: area.bounds }), shape: async () => area, findInAsset: async () => box(20, 100, 360, 270) });
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 0, 'nothing is painted');
  assert.match(text(result), /Nothing was painted/);
  assert.match(text(result), /only \d+% of the area/);
  assert.equal((h.calls.recorded[0]!.pieces as unknown[]).length, 0);
  assert.equal((h.calls.recorded[0]!.turned_away as { area_share: number }).area_share < 0.5, true);
});

test('a small piece of the asset’s part is not the part: it is not painted into the area alone', async () => {
  // The asset's part: a large block and, apart from it, a small tall one. The area is a tall shape only the small one fits.
  const part = box(0, 0, 400, 400, (i, j) => (i < 240 && j >= 100) || (i >= 250 && j < 300));
  const h = host({ findInAsset: async () => part });
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 0);
  assert.match(text(result), /Nothing was painted/);
  assert.match(text(result), /only \d+% of it in the image/);
});

test('an area that is a plain box says where and how large: the asset’s own outline is fitted into it (a thin bridge the shapes model could not outline)', async () => {
  // The bridge in its asset: a deck along the top and three piers, a third of its box. Against a full rectangle it would
  // "match only 33%"; in a box-shaped area its own outline is the area's.
  const bridge = (i: number, j: number) => j < 10 || i < 20 || (i >= 140 && i < 160) || i >= 280;
  const h = host({ findInAsset: async () => box(50, 150, 300, 60, bridge), area: () => ({ ...AREA, bounds: [1800, 2100, 450, 90] }) });
  await run(h, { part: 'the arched bridge' });
  assert.equal(h.calls.transfers.length, 1, h.calls.said.join('\n'));
  const fit = h.calls.recorded.find(e => e.type === 'repaint_fit')!;
  assert.equal(fit.boxed, true); assert.equal(fit.overlap, 1); assert.equal(fit.fits, true);
  // Still refused when the box has other proportions than the part.
  const tall = host({ findInAsset: async () => box(50, 150, 300, 60, bridge), area: () => ({ ...AREA, bounds: [1800, 2100, 300, 300] }) });
  await run(tall, { part: 'the arched bridge' });
  assert.equal(tall.calls.transfers.length, 0);
  assert.match(tall.calls.said.join('\n'), /stretched/);
});

test('the part found in its image only as a box, the area an outline: the underpainting’s outline is the part’s', async () => {
  const arch = (i: number, j: number) => j < 20 || i < 30 || i >= 270;                 // the bridge as outlined on the painting
  const h = host({ findInAsset: async () => ({ ...box(40, 100, 320, 64), box: true }), shape: async area => box(area.bounds[0]!, area.bounds[1]!, area.bounds[2]!, area.bounds[3]!, arch),
    area: () => ({ ...AREA, bounds: [2400, 2200, 300, 60] }) });
  await run(h, { part: 'the arched bridge' });
  assert.equal(h.calls.transfers.length, 1, h.calls.said.join('\n'));
  const fit = h.calls.recorded.find(e => e.type === 'repaint_fit')!;
  assert.equal(fit.overlap, 1); assert.equal(fit.boxed, undefined);
});

test('the part located in its image by a box, its outline another shape than the area’s: the underpainting’s outline wins when the boxes have the same proportions', async () => {
  const figure = (i: number, j: number) => j >= 100 || (i >= 100 && i < 200);            // head and shoulders on the painting
  const collar = (i: number, j: number) => j >= 200;                                      // what was outlined in the study
  const shape = async (area: { bounds: number[] }) => box(area.bounds[0]!, area.bounds[1]!, area.bounds[2]!, area.bounds[3]!, figure);
  const h = host({ findInAsset: async () => ({ ...box(0, 0, 300, 300, collar), boxed: true }), shape, area: () => ({ ...AREA, bounds: [700, 2700, 300, 300] }) });
  await run(h, { part: 'the woman' });
  assert.equal(h.calls.transfers.length, 1, h.calls.said.join('\n'));
  assert.equal(h.calls.recorded.find(e => e.type === 'repaint_outline')?.from, 'area');
  assert.equal(h.calls.recorded.find(e => e.type === 'repaint_fit')?.overlap, 1);
  // Not located by a box (the grid's outline): the shapes are compared as before, and it is refused.
  const grid = host({ findInAsset: async () => box(0, 0, 300, 300, collar), shape, area: () => ({ ...AREA, bounds: [700, 2700, 300, 300] }) });
  await run(grid, { part: 'the woman' });
  assert.equal(grid.calls.transfers.length, 0);
  // Other proportions: the boxes are not the same thing, refused.
  const wide = host({ findInAsset: async () => ({ ...box(0, 0, 300, 100, (_i, j) => j >= 80), boxed: true }), shape, area: () => ({ ...AREA, bounds: [700, 2700, 300, 300] }) });
  await run(wide, { part: 'the woman' });
  assert.equal(wide.calls.transfers.length, 0);
});

// The redraw (8.12; the artist, 2026-11-24: "why not just have it do a photo edit for each one"; Istanbul was painted so).
const redrawn = (calls: { crops: number[][] }, answer: (crop: number[]) => unknown) => ({
  canvas: () => [6000, 4500] as [number, number],
  redraw: async (_asset: AssetRef, _part: string, crop: number[]) => { calls.crops.push(crop); return answer(crop) as never; },
});
const flat = (width: number, height: number) => ({ width, height, data: new Uint8Array(width * height * 4).fill(180) });

test('a study that does not fit is redrawn over the area by the image model, and only the area is painted from it', async () => {
  const seen = { crops: [] as number[][] };
  let kept: { width: number; height: number; data: Uint8Array } | null = null;
  const h = host({ findInAsset: async () => box(0, 0, 400, 100),                       // a wide strip for a tall area: refused as it is
    shape: async area => box(area.bounds[0]!, area.bounds[1]!, area.bounds[2]!, area.bounds[3]!, (i, j) => i < 150 && j < 300),   // the area: the top left quarter of its box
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
  assert.match(text(result), /redrawn/);
  assert.doesNotMatch(text(result), /Nothing was painted/);
  assert.ok(h.calls.recorded.some(e => e.type === 'repaint_redraw' && e.painted === true && e.model === 'an/image-model'));
});

test('the part not found in its study is redrawn too', async () => {
  const seen = { crops: [] as number[][] };
  const h = host({ findInAsset: async () => { throw new Error('not found'); }, ...redrawn(seen, crop => ({ picture: flat(Math.round(crop[2]! / 4), Math.round(crop[3]! / 4)) })) });
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 1);
  assert.match(text(result), /redrawn/);
});

test('a redraw the artist has not allowed (no AI images) paints nothing and says how to allow it', async () => {
  const seen = { crops: [] as number[][] };
  const refusals: string[] = [];
  const h = host({ findInAsset: async () => box(0, 0, 400, 100), refused: why => { refusals.push(why); },
    ...redrawn(seen, () => ({ refused: 'AI images are off for this chat (allowance 0).' })) });
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 0);
  assert.match(text(result), /Nothing was painted/);
  assert.match(text(result), /AI images are off/);
  assert.match(h.calls.said.join('\n'), /AI images are off/);
  assert.equal(refusals.length, 1);
});

test('a redraw that fails paints nothing and the fit’s own refusal stands', async () => {
  const seen = { crops: [] as number[][] };
  const h = host({ findInAsset: async () => box(0, 0, 400, 100), ...redrawn(seen, () => { throw new Error('The image model refused: 500'); }) });
  const result = await run(h);
  assert.equal(h.calls.transfers.length, 0);
  assert.match(text(result), /stretched/);
  assert.ok(h.calls.recorded.some(e => e.type === 'repaint_redraw' && e.painted === false));
});

test('a study that fits is painted as it is: the image model is not asked', async () => {
  const seen = { crops: [] as number[][] };
  const h = host(redrawn(seen, crop => ({ picture: flat(crop[2]!, crop[3]!) })));
  await run(h);
  assert.equal(seen.crops.length, 0);
  assert.equal(h.calls.transfers.length, 1);
});
