// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { closeUp, findZoomed, splitParts, windowFor, type ZoomHost } from '../src/find-it-zoom.ts';
import { FindError, type FoundArea, type Rect } from '../src/find-it.ts';

const CANVAS: [number, number] = [10800, 7200];
const area = (part: string, bounds: Rect, extra: Partial<FoundArea> = {}): FoundArea => ({ part, bounds, canvas: CANVAS, mask_path: `/c/.shapes/${part}.png`, share: 0.001, score: 0.9, prompts: 1, kept: 1,
  cached: false, ms: { view: 1, locate: 2, shapes: 3, total: 6 }, revision: 'r', found_on: 'goal', located: 'box', located_box: bounds, ...extra });
const missing = (part: string) => new FindError('not_found', `I could not see ${part}`);

test('a request for several things is taken apart; one thing with "and" in its name is not', () => {
  assert.deepEqual(splitParts('middle café front chair, two tables and second left sconce'), ['middle café front chair', 'two tables', 'second left sconce']);
  assert.deepEqual(splitParts('the man and the woman'), ['the man', 'the woman']);
  assert.deepEqual(splitParts('lamps and trees'), ['lamps', 'trees']);
  for (const one of ['the black and white cat', 'the sky itself, without what is around it', 'the sky', 'the bread and butter', '']) assert.deepEqual(splitParts(one), [one]);
  assert.equal(splitParts('a lamp, a cup, a dog, a cat, a hat').length, 1, 'too many to look for one by one');
});

test('the window is the smallest recorded place around the part, else the part with room around it', () => {
  const hall: Rect = [4687, 3614, 1491, 1620], chair: Rect = [4859, 4416, 422, 499];
  const [x, y, w, h] = windowFor(chair, [[0, 0, 10800, 7200], hall, [300, 3100, 2000, 3000]], CANVAS);
  assert.ok(x <= hall[0] && y <= hall[1] && x + w >= hall[0] + hall[2] && y + h >= hall[1] + hall[3] && w < 2600, 'the café, lamp included');
  const alone = windowFor(chair, [], CANVAS);
  assert.ok(alone[0] < chair[0] && alone[2] > chair[2] && alone[2] < 1500);
  assert.deepEqual(windowFor([0, 0, 200, 100], [], CANVAS).slice(0, 2), [0, 0], 'kept on the canvas');
});

test('a close-up is cut out and a small one enlarged, so the model is shown it large', () => {
  const data = new Uint8Array(100 * 50 * 4).fill(255); data.set([9, 8, 7, 255], (10 * 100 + 20) * 4);
  const shown = closeUp({ width: 100, height: 50, data }, [20, 10, 40, 20]);
  assert.ok(shown.width >= 160 && Math.abs(shown.width / shown.height - 2) < 0.05);
  assert.deepEqual([...shown.data.subarray(0, 3)], [9, 8, 7]);
});

const world = (over: Partial<ZoomHost>, log: string[]): ZoomHost => ({
  find: async ({ part }) => { log.push('whole:' + part); return area(part!, [4859, 4416, 422, 499]); },
  findIn: async (part, window, on) => { log.push(`in:${part}:${on}`); return area(part, [window[0] + 50, window[1] + 50, 100, 100]); },
  join: async found => { const b = found.map(f => f.bounds); const x = Math.min(...b.map(r => r[0]!)), y = Math.min(...b.map(r => r[1]!)); return { mask_path: '/c/.shapes/joined.png', bounds: [x, y, 1000, 1000], canvas: CANVAS, share: 0.01 }; },
  element: () => null, places: () => [[4687, 3614, 1491, 1620]], ...over });

test('a small part is looked for again close up; a large one is not', async () => {
  const log: string[] = [];
  const found = await findZoomed(world({}, log), { part: 'the front chair' });
  assert.deepEqual(log, ['whole:the front chair', 'in:the front chair:goal']); assert.deepEqual(found.bounds.slice(2), [100, 100]);
  assert.ok(found.window, 'the check looks at the same close-up');
  log.length = 0;
  await findZoomed(world({ find: async ({ part }) => { log.push('whole:' + part); return area(part!, [0, 0, 10800, 2000]); } }, log), { part: 'the sky' });
  assert.deepEqual(log, ['whole:the sky']);
});

test('The Briefcase: a chair, tables and a lamp are found one by one in the café and joined', async () => {
  const log: string[] = [], part = 'middle café front chair, two tables and second left sconce';
  const found = await findZoomed(world({}, log), { part });
  assert.deepEqual(log, ['whole:' + part, 'in:middle café front chair:goal', 'in:two tables:goal', 'in:second left sconce:goal']);
  assert.equal(found.part, part); assert.equal(found.mask_path, '/c/.shapes/joined.png');
});

test('when one of several is not seen, the first look stands: never a union that leaves something out', async () => {
  const log: string[] = [];
  const found = await findZoomed(world({ findIn: async part => { if (/lamp/.test(part)) throw missing(part); return area(part, [1, 1, 9, 9]); } }, log), { part: 'the chair and the lamp' });
  assert.deepEqual(found.bounds, [4859, 4416, 422, 499]);
});

test('something the painting remembers by name is looked for where it is: on the painting, not on a goal that lacks it', async () => {
  const log: string[] = [];
  await findZoomed(world({ element: name => name === 'Hallway man' ? { bounds: [6530, 4024, 784, 1926], foundation: false } : null }, log), { part: 'Hallway man' });
  assert.deepEqual(log, ['in:Hallway man:canvas']);
  log.length = 0;
  await findZoomed(world({ element: () => ({ bounds: [6530, 4024, 784, 1926], foundation: false }), findIn: async part => { log.push('in'); throw missing(part); } }, log), { part: 'Hallway man' });
  assert.deepEqual(log.slice(0, 2), ['in', 'whole:Hallway man'], 'not there any more: the whole picture');
});

test('a failed close-up keeps the first look; a click and a stop pass straight through', async () => {
  const log: string[] = [], first = await findZoomed(world({ findIn: async () => { throw new Error('offline'); } }, log), { part: 'the chair' });
  assert.deepEqual(first.bounds, [4859, 4416, 422, 499]);
  log.length = 0; await findZoomed(world({}, log), { points: [[1, 2, 1]] }); assert.equal(log.length, 1);
  const stop = new AbortController(); stop.abort();
  await assert.rejects(findZoomed(world({ signal: stop.signal, findIn: async () => { throw new Error('stopped'); } }, log), { part: 'the chair' }));
});
