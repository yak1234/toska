// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Find it by a box from a vision model (find-it-box.ts): the reply read, the request made, and findArea using the box.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boxLocator, readBox, hierarchicalBoxLocator, BOX_GROW, type BoxLocator, type BoxFound } from '../src/find-it-box.ts';
import { findArea, readFound, FindError, type FindHost } from '../src/find-it.ts';
import { encodePlane } from '../src/shapes/png.ts';

const SW = 640, SH = 480;
const view = () => ({ width: SW, height: SH, data: new Uint8Array(SW * SH * 4).fill(90) });
const inRect = ([x0, y0, x1, y1]: number[]) => (x: number, y: number) => x >= x0! && x < x1! && y >= y0! && y < y1!;

test('a reply is read as a box on a 0-1000 scale, whatever is written around it', () => {
  assert.deepEqual(readBox('{"bbox_2d": [375, 478, 855, 556], "label": "arched bridge"}'), [0.375, 0.478, 0.855, 0.556]);
  assert.deepEqual(readBox('```json\n{ "bbox_2d": [0, 574, 848, 999] }\n```'), [0, 0.574, 0.848, 0.999]);
  assert.deepEqual(readBox('It is at [900, 100, 300, 50].'), [0.3, 0.05, 0.9, 0.1], 'corners in any order');
  assert.deepEqual(readBox('[-20, 0, 1200, 500]'), [0, 0, 1, 0.5], 'kept inside the picture');
  assert.equal(readBox('{"bbox_2d": null}'), null);
  assert.equal(readBox('I cannot see it.'), null);
  assert.equal(readBox('[10, 10, 10, 400]'), null, 'no width');
  assert.equal(readBox('[1, 2, 3]'), null);
});

test('the locator shows the painting, then the element\'s own picture, and asks for one box', async () => {
  const requests: { prompt: string; images: { label: string; picture: { data: string; mimeType: string } }[] }[] = [];
  const locate = boxLocator(async () => async request => { requests.push(request); return { text: '{"bbox_2d":[100,200,300,400]}', cost: 0.001, model: 'fake/vl' }; });
  const like = { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(200) };
  const found = await locate('The arched bridge.', view(), like);
  assert.deepEqual(found?.box, [0.1, 0.2, 0.3, 0.4]);
  assert.equal(found?.model, 'fake/vl');
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.images.length, 2);
  assert.match(requests[0]!.images[0]!.label, /PAINTING/);
  assert.match(requests[0]!.images[1]!.label, /REFERENCE/);
  assert.equal(requests[0]!.images[0]!.picture.mimeType, 'image/png');
  assert.match(requests[0]!.prompt, /"The arched bridge"/);
  assert.match(requests[0]!.prompt, /0-1000/);
  // Without the element's picture: the painting alone.
  await locate('the sky', view(), null);
  assert.equal(requests[1]!.images.length, 1);
});

test('no reader, no box in the reply or a failing reader: null, never a throw', async () => {
  assert.equal(await boxLocator(async () => null)('the sky', view(), null), null);
  assert.equal(await boxLocator(async () => async () => ({ text: 'nothing', cost: 0, model: 'm' }))('the sky', view(), null), null);
  assert.equal(await boxLocator(async () => async () => { throw new Error('provider_error'); })('the sky', view(), null), null);
});

type Prompt = { points?: number[][]; box?: number[] };
async function harness(box: number[] | null, answer: (prompt: Prompt) => (x: number, y: number) => boolean) {
  const directory = await mkdtemp(join(tmpdir(), 'find-it-box-'));
  const asked: Prompt[] = [], boxed: { part: string; like: boolean }[] = [];
  const shapes = {
    async study() { return { ms: 1, load_ms: 0, peak_mb: 1, provider: 'cpu', studied: true, attempt: 1 }; },
    async shape(_id: string, prompt: Prompt) {
      asked.push(prompt);
      const inside = answer(prompt), full = new Uint8Array(SW * SH);
      let x0 = SW, y0 = SH, x1 = -1, y1 = -1;
      for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) if (inside(i, j)) { full[j * SW + i] = 255; x0 = Math.min(x0, i); y0 = Math.min(y0, j); x1 = Math.max(x1, i); y1 = Math.max(y1, j); }
      if (x1 < 0) throw Object.assign(new Error('No shape was found there.'), { code: 'empty' });
      const w = x1 - x0 + 1, h = y1 - y0 + 1, crop = new Uint8Array(w * h);
      for (let j = 0; j < h; j++) crop.set(full.subarray((y0 + j) * SW + x0, (y0 + j) * SW + x0 + w), j * w);
      const mask_path = join(directory, `mask-${asked.length}.png`);
      await writeFile(mask_path, encodePlane({ width: w, height: h, data: crop }));
      return { bounds: [x0, y0, w, h], score: 0.9, mask_path, model: 'fake', revision: 'r', ms: 2, peak_mb: 1, provider: 'cpu', cached: false };
    },
    async forget() {}, async close() {},
  };
  const file = join(directory, 'view.png'); await writeFile(file, 'view');
  const host = { directory, shapes, shapeStudies: new Map(),
    view: async () => ({ path: file, width: SW * 2, height: SH * 2, revision: 'rev-1' }),
    pixels: async () => ({ sha: 'e'.repeat(64), pixels: view() }),
    box: async (part: string, _view: unknown, like: unknown) => { boxed.push({ part, like: !!like }); return box ? { box: box as [number, number, number, number], ms: 5, model: 'fake/vl' } : null; },
  } as unknown as FindHost;
  return { host, asked, boxed, directory, close: () => rm(directory, { recursive: true, force: true }) };
}
// The bridge: a long low band, x 240-560, y 230-262 of the 640 x 480 view; the box the model gives is a little larger.
const bridge = inRect([240, 230, 560, 262]), BRIDGE_BOX = [0.36, 0.46, 0.89, 0.56];

test('a part with a box: the shapes model is asked that one box, the grid is not, and the outline is on the canvas', async () => {
  const h = await harness(BRIDGE_BOX, () => bridge);
  try {
    const like = { sha: 'a'.repeat(64), pixels: { width: 4, height: 4, data: new Uint8Array(64) } };
    const found = await findArea(h.host, { part: 'the arched bridge', like });
    assert.deepEqual(h.boxed, [{ part: 'the arched bridge', like: true }]);
    assert.equal(h.asked.length, 1);
    assert.deepEqual(h.asked[0]!.box, [230, 221, 340, 48], 'the box in view pixels');
    assert.equal(found.located, 'box');
    assert.equal(found.located_by, 'fake/vl');
    assert.deepEqual(found.bounds, [480, 460, 640, 64], 'the bridge, in canvas pixels (twice the view)');
    const plane = await readFound(h.directory, found);
    assert.equal(plane.data[10 * 640 + 300], 255);
  } finally { await h.close(); }
});

test('an outline spilling far past the box is cut to the box and a margin around it', async () => {
  // The shapes model gives the bridge and the river bank it runs into, far to the left.
  const h = await harness(BRIDGE_BOX, () => inRect([0, 230, 560, 262]));
  try {
    const found = await findArea(h.host, { part: 'the arched bridge' });
    const grow = Math.round(BOX_GROW * 340), left = (230 - grow) * 2;
    assert.equal(found.located, 'box');
    assert.ok(found.bounds[0] >= left - 2, `cut near the box: ${found.bounds}`);
  } finally { await h.close(); }
});

test('no box (none given, or none found): not_found, and the grid is never asked', async () => {
  const none = await harness(null, () => inRect([80, 80, 160, 160]));
  try {
    await assert.rejects(findArea(none.host, { part: 'the kiosk' }), (e: unknown) => e instanceof FindError && e.code === 'not_found');
    assert.equal(none.boxed.length, 1);
    assert.equal(none.asked.length, 0, 'the shapes model was not asked');
  } finally { await none.close(); }
  const absent = await harness(BRIDGE_BOX, () => bridge);
  try {
    delete (absent.host as { box?: unknown }).box;
    await assert.rejects(findArea(absent.host, { part: 'the kiosk' }), (e: unknown) => e instanceof FindError && e.code === 'not_found');
  } finally { await absent.close(); }
});

test('an outline that does not span the box (a speck, a piece, something else, nothing): the box itself is the area', async () => {
  const cases: [string, (prompt: Prompt) => (x: number, y: number) => boolean][] = [
    ['a speck', () => inRect([300, 240, 306, 244])],
    ['specks scattered across it', () => (x, y) => y >= 240 && y < 243 && x >= 240 && x < 560 && x % 40 < 3], ['the river under it', () => inRect([0, 240, 640, 480])], ['nothing', () => () => false]];
  for (const [what, answer] of cases) {
    const h = await harness(BRIDGE_BOX, answer);
    try {
      const found = await findArea(h.host, { part: 'the arched bridge' });
      assert.equal(found.outline, 'box', what);
      assert.deepEqual(found.bounds, [460, 442, 680, 96], what);
      const plane = await readFound(h.directory, found);
      assert.ok(plane.data.every(value => value >= 128), what + ': a plain box, every pixel inside (asset-fit.ts isBox)');
    } finally { await h.close(); }
  }
});

test('a part on a placed goal is found by a box too (never the grid); a click is never asked for a box', async () => {
  const h = await harness(BRIDGE_BOX, () => bridge);
  try {
    h.host.goal = async () => ({ path: join(h.directory, 'view.png'), width: SW, height: SH, placement: { source: [0, 0, SW, SH], target: [0, 0, SW * 2, SH * 2] } });
    const found = await findArea(h.host, { part: 'the arched bridge' });
    assert.equal(h.boxed.length, 1);
    assert.equal(found.found_on, 'goal');
    assert.equal(found.located, 'box');
    await findArea(h.host, { points: [[600, 490, 1]] });
    assert.equal(h.boxed.length, 1, 'a click asks for no box');
  } finally { await h.close(); }
});

test('the same part with another picture of it is looked for again, not answered from the cache', async () => {
  const h = await harness(BRIDGE_BOX, () => bridge);
  try {
    const pixels = { width: 4, height: 4, data: new Uint8Array(64) };
    await findArea(h.host, { part: 'the arched bridge', like: { sha: 'a'.repeat(64), pixels } });
    assert.equal((await findArea(h.host, { part: 'the arched bridge', like: { sha: 'a'.repeat(64), pixels } })).cached, true);
    assert.equal((await findArea(h.host, { part: 'the arched bridge', like: { sha: 'b'.repeat(64), pixels } })).cached, false);
  } finally { await h.close(); }
});

test('an outline in several sizeable pieces keeps them all (a row of towers); a speck beside them goes', async () => {
  const towers = (x: number, y: number) => y >= 225 && y < 265 && ((x >= 240 && x < 330) || (x >= 400 && x < 540) || (x >= 350 && x < 353 && y < 228));
  const h = await harness(BRIDGE_BOX, () => towers);
  try {
    const found = await findArea(h.host, { part: 'the towers' });
    assert.equal(found.outline, undefined);
    assert.deepEqual(found.bounds, [480, 450, 600, 80]);
    const plane = await readFound(h.directory, found), at = (x: number, y: number) => plane.data[(y - 450) * 600 + x - 480];
    assert.equal(at(560, 490), 255, 'the first tower'); assert.equal(at(900, 490), 255, 'the second');
    assert.equal(at(703, 452), 0, 'the speck between them');
  } finally { await h.close(); }
});

test('the typed locator sends the pictures as base64 and reads the box and points from a 0-1000 scale; no answer, an error or "not there" is null', async () => {
  const { typedLocator, firstLocator } = await import('../src/find-it-box.ts');
  const requests: { part: string; painting: string; like: string | null }[] = [];
  const locate = typedLocator(async request => { requests.push(request); return { present: true, box: [397, 476, 850, 555], points: [[500, 496], [700, 500], [1, 2, 3]], model: 'openrouter/qwen/vl', mode: 'tool' }; });
  const found = await locate('the arched bridge', view(), { width: 4, height: 4, data: new Uint8Array(64) });
  assert.deepEqual(found?.box, [0.397, 0.476, 0.85, 0.555]);
  assert.deepEqual(found?.points, [[0.5, 0.496], [0.7, 0.5]]);
  assert.equal(found?.model, 'openrouter/qwen/vl');
  assert.equal(requests[0]!.part, 'the arched bridge'); assert.ok(requests[0]!.painting.length > 100); assert.ok(requests[0]!.like);
  for (const answer of [null, { error: 'UserError', message: 'no' }, { present: false, box: null }, { present: true, box: [1, 2, 3] }])
    assert.equal(await typedLocator(async () => answer)('the sky', view(), null), null);
  assert.equal(await typedLocator(async () => { throw new Error('timeout'); })('the sky', view(), null), null);
  // The first locator that answers is used.
  const second = firstLocator(typedLocator(async () => null), async () => ({ box: [0, 0, 1, 0.4], ms: 1, model: 'old' }));
  assert.equal((await second('the sky', view(), null))?.model, 'old');
});

test('the box gives no outline but the model put points on the part: the points are asked in one prompt, and their outline is used', async () => {
  const h = await harness(BRIDGE_BOX, prompt => prompt.points ? bridge : inRect([300, 240, 306, 244]));
  try {
    (h.host as unknown as { box: unknown }).box = async () => ({ box: BRIDGE_BOX, ms: 5, model: 'fake/vl', points: [[0.5, 0.51], [0.7, 0.51], [0.05, 0.05]] });
    const found = await findArea(h.host, { part: 'the arched bridge' });
    assert.equal(h.asked.length, 2);
    assert.deepEqual(h.asked[1]!.points, [[320, 244.8, 1], [448, 244.8, 1]], 'the points inside the box, in view pixels');
    assert.equal(found.outline, 'points');
    assert.deepEqual(found.bounds, [480, 460, 640, 64]);
  } finally { await h.close(); }
});

test('the finder’s target: the provider as the helper knows it with the artist’s own key; none without a key, except the artist’s own machine', async () => {
  const { finderTarget } = await import('../src/find-it-box.ts');
  const key = (value: string | null) => async () => value;
  assert.deepEqual(await finderTarget({ provider: 'openrouter', id: 'qwen/vl' }, key('k')), { provider: 'openrouter', model: 'qwen/vl', api_key: 'k' });
  assert.equal(await finderTarget({ provider: 'openrouter', id: 'qwen/vl' }, key(null)), null);
  assert.deepEqual(await finderTarget({ provider: 'deepseek', id: 'v', baseUrl: 'https://api.example.com/v1', api: 'openai-completions' }, key('k')),
    { provider: 'compatible', model: 'v', api_key: 'k', base_url: 'https://api.example.com/v1' });
  assert.equal(await finderTarget({ provider: 'deepseek', id: 'v', baseUrl: 'https://api.example.com/v1', api: 'openai-completions' }, key(null)), null);
  assert.equal((await finderTarget({ provider: 'local', id: 'llava', baseUrl: 'http://localhost:11434/v1', api: 'openai-completions' }, key(null)))?.provider, 'compatible');
  assert.equal(await finderTarget({ provider: 'other', id: 'm', baseUrl: 'https://x.example/v1', api: 'anthropic-messages' }, key('k')), null);
});

const bigView = (n: number) => ({ width: n, height: n, data: new Uint8Array(n * n * 4) });

test('hierarchicalBoxLocator refines a small coarse box on a high-res view, mapped back to the whole view', async () => {
  const calls: [number, number][] = [];
  const base: BoxLocator = async (_part, shown) => {
    calls.push([shown.width, shown.height]);
    if (calls.length === 1) return { box: [0.4, 0.4, 0.5, 0.5], ms: 10 };
    return { box: [0.25, 0.25, 0.75, 0.75], points: [[0.5, 0.5]], ms: 10, cost: 0.001 };
  };
  const found = await hierarchicalBoxLocator(base)('domed church', bigView(2000), null);
  assert.equal(calls.length, 2);
  assert.ok(calls[1]![0] < 2000, 'the second look is a crop');
  assert.ok(found && found.box[0] > 0.35 && found.box[2] < 0.55, JSON.stringify(found?.box));
  assert.equal(found?.points?.length, 1);
  assert.ok(Math.abs(found!.points![0]![0] - 0.45) < 0.05);
  assert.equal(found?.ms, 20);
});

test('hierarchicalBoxLocator skips refinement for a big box, a small view, or no box', async () => {
  let calls = 0;
  const big: BoxLocator = async () => { calls++; return { box: [0.1, 0.1, 0.6, 0.6], ms: 5 }; };
  assert.deepEqual((await hierarchicalBoxLocator(big)('convertible', bigView(2000), null))?.box, [0.1, 0.1, 0.6, 0.6]);
  assert.equal(calls, 1);
  const small: BoxLocator = async () => { calls++; return { box: [0.4, 0.4, 0.5, 0.5], ms: 5 }; };
  await hierarchicalBoxLocator(small)('x', bigView(1000), null);
  assert.equal(calls, 2, 'a 1000 px view is not refined');
  assert.equal(await hierarchicalBoxLocator(async () => null)('x', bigView(2000), null), null);
});

test('hierarchicalBoxLocator falls back to the coarse box when the refinement fails or finds nothing', async () => {
  for (const second of [async () => null, async () => { throw new Error('boom'); }] as (() => Promise<BoxFound | null>)[]) {
    let n = 0;
    const base: BoxLocator = async () => (n++ === 0 ? { box: [0.4, 0.4, 0.5, 0.5], ms: 10 } : second());
    assert.deepEqual((await hierarchicalBoxLocator(base)('x', bigView(2000), null))?.box, [0.4, 0.4, 0.5, 0.5]);
  }
  // An abort is not swallowed.
  const controller = new AbortController();
  let n = 0;
  const base: BoxLocator = async () => { if (n++ === 0) return { box: [0.4, 0.4, 0.5, 0.5], ms: 1 }; controller.abort(); throw new Error('aborted'); };
  await assert.rejects(hierarchicalBoxLocator(base)('x', bigView(2000), null, controller.signal));
});

test('hierarchicalBoxLocator shows the second look the crop of the coarse box region, and sums the costs', async () => {
  const N = 2000, data = new Uint8Array(N * N * 4).fill(90);
  for (let y = 800; y < 1000; y++) for (let x = 800; x < 1000; x++) data.set([200, 10, 10, 255], (y * N + x) * 4);   // the coarse box [0.4, 0.5]
  const seen: { width: number; height: number; at: (x: number, y: number) => number[] }[] = [];
  const base: BoxLocator = async (_part, shown) => {
    seen.push({ width: shown.width, height: shown.height, at: (x, y) => Array.from(shown.data.subarray((y * shown.width + x) * 4, (y * shown.width + x) * 4 + 4)) });
    return seen.length === 1 ? { box: [0.4, 0.4, 0.5, 0.5], ms: 3, cost: 0.002 } : { box: [0.25, 0.25, 0.75, 0.75], ms: 4, cost: 0.003 };
  };
  const found = await hierarchicalBoxLocator(base)('church', { width: N, height: N, data }, null);
  assert.equal(seen.length, 2);
  // The padded crop: the box (200 px) grown by half its side (100 px) each way: x 700-1100.
  assert.deepEqual([seen[1]!.width, seen[1]!.height], [400, 400]);
  assert.deepEqual(seen[1]!.at(100, 100), [200, 10, 10, 255], 'the coarse box region starts at the crop\'s (100, 100)');
  assert.deepEqual(seen[1]!.at(299, 299), [200, 10, 10, 255]);
  assert.deepEqual(seen[1]!.at(0, 0), [90, 90, 90, 90], 'the padding is the view around it');
  assert.deepEqual(seen[1]!.at(300, 300), [90, 90, 90, 90]);
  assert.ok(found && Math.abs(found.box[0] - 0.4) < 1e-9 && Math.abs(found.box[2] - 0.5) < 1e-9, JSON.stringify(found?.box));
  assert.ok(Math.abs(found!.cost! - 0.005) < 1e-12, String(found?.cost));
  assert.equal(found?.ms, 7);
});
