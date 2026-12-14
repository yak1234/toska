// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Find it by a box from a vision model (find-it-box.ts): the reply read, the request made, and findArea using the box.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boxLocator, readBox, BOX_GROW } from '../src/find-it-box.ts';
import { findArea, readFound, type FindHost } from '../src/find-it.ts';
import { encodePlane } from '../src/shapes/png.ts';
import type { Cells } from '../src/find-it-locate.ts';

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
async function harness(box: number[] | null, answer: (prompt: Prompt) => (x: number, y: number) => boolean, cells: Cells | null = null) {
  const directory = await mkdtemp(join(tmpdir(), 'find-it-box-'));
  const asked: Prompt[] = [], located: string[] = [], boxed: { part: string; like: boolean }[] = [];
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
    locate: async (part: string) => { located.push(part); return cells; },
    box: async (part: string, _view: unknown, like: unknown) => { boxed.push({ part, like: !!like }); return box ? { box: box as [number, number, number, number], ms: 5, model: 'fake/vl' } : null; },
  } as unknown as FindHost;
  return { host, asked, located, boxed, directory, close: () => rm(directory, { recursive: true, force: true }) };
}
// The bridge: a long low band, x 240-560, y 230-262 of the 640 x 480 view; the box the model gives is a little larger.
const bridge = inRect([240, 230, 560, 262]), BRIDGE_BOX = [0.36, 0.46, 0.89, 0.56];

test('a part with a box: the shapes model is asked that one box, the grid is not, and the outline is on the canvas', async () => {
  const h = await harness(BRIDGE_BOX, () => bridge);
  try {
    const like = { sha: 'a'.repeat(64), pixels: { width: 4, height: 4, data: new Uint8Array(64) } };
    const found = await findArea(h.host, { part: 'the arched bridge', like });
    assert.deepEqual(h.boxed, [{ part: 'the arched bridge', like: true }]);
    assert.equal(h.located.length, 0, 'no grid of cells');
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

const cellsAt = (col: number, row: number): Cells => {
  const p = Array.from({ length: 48 }, (_, i) => (i % 8 === col && Math.floor(i / 8) === row ? 0.9 : 0.02));
  return { cols: 8, rows: 6, p, any: p, ms: 1, model: 'fake-luna' };
};

test('no box: the part is located by the grid as before', async () => {
  const none = await harness(null, () => inRect([80, 80, 160, 160]), cellsAt(1, 1));
  try {
    const found = await findArea(none.host, { part: 'the kiosk' });
    assert.equal(none.located.length, 1);
    assert.equal(found.located, undefined);
    assert.equal(found.located_by, 'fake-luna');
  } finally { await none.close(); }
});

test('an outline that does not span the box (a speck, a piece, something else, nothing): the box itself is the area', async () => {
  const cases: [string, (prompt: Prompt) => (x: number, y: number) => boolean][] = [
    ['a speck', () => inRect([300, 240, 306, 244])],
    ['specks scattered across it', () => (x, y) => y >= 240 && y < 243 && x >= 240 && x < 560 && x % 40 < 3], ['the river under it', () => inRect([0, 240, 640, 480])], ['nothing', () => () => false]];
  for (const [what, answer] of cases) {
    const h = await harness(BRIDGE_BOX, answer, cellsAt(1, 1));
    try {
      const found = await findArea(h.host, { part: 'the arched bridge' });
      assert.equal(h.located.length, 0, what);
      assert.equal(found.outline, 'box', what);
      assert.deepEqual(found.bounds, [460, 442, 680, 96], what);
      const plane = await readFound(h.directory, found);
      assert.ok(plane.data.every(value => value >= 128), what + ': a plain box, every pixel inside (asset-fit.ts isBox)');
    } finally { await h.close(); }
  }
});

test('a part found on a placed goal is not asked for a box, and a click never is', async () => {
  const h = await harness(BRIDGE_BOX, () => bridge);
  try {
    await findArea(h.host, { points: [[600, 490, 1]] });
    assert.equal(h.boxed.length, 0);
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
