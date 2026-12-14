// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// A found area checked before it is used (openspec repaint-from-asset 5.3): the decision model sees the outline on the
// painting and says whether it is the part, and only the part; on a no it is looked for again by a tighter name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkArea, checkedArea, outlinedPicture, TIGHTER, type AreaVerdict } from '../src/area-check.ts';
import type { Decider, Rgba } from '../src/find-it-locate.ts';

const view = (width = 200, height = 100): Rgba => ({ width, height, data: new Uint8Array(width * height * 4).fill(200) });
// An area in canvas pixels (the canvas is 10 times the view): the right half.
const AREA = { bounds: [1000, 0, 1000, 1000], data: new Uint8Array(1000 * 1000).fill(255) };
const CANVAS: [number, number] = [2000, 1000];
const decider = (answers: Record<string, number> | null, seen: { parts: unknown[]; questions: Record<string, unknown> }[] = []): Decider => ({
  decide: async request => {
    seen.push(request);
    return answers ? { answers: Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, { type: 'noul', noul: v }])), model: 'luna', elapsed_ms: 5 } : { fallback: 'timeout', elapsed_ms: 5 };
  } }) as unknown as Decider;

test('the picture shown: the painting dimmed outside the area, as it is inside, a bright line along the outline', () => {
  const shown = outlinedPicture(view(), CANVAS, AREA), at = (x: number, y: number) => [...shown.data.subarray((y * shown.width + x) * 3, (y * shown.width + x) * 3 + 3)];
  assert.equal(shown.data.length, 200 * 100 * 3);
  assert.deepEqual(at(150, 50), [200, 200, 200], 'inside: as it is');
  assert.ok(at(30, 50)[0]! < 120, 'outside: dimmed');
  const edge = at(100, 50);
  assert.ok(edge[0]! > 230 && edge[1]! < 60 && edge[2]! > 230, `the outline is magenta: ${edge}`);
});

test('an area that is the part and only the part is passed, and the model is asked about the part by name', async () => {
  const seen: { parts: unknown[]; questions: Record<string, unknown> }[] = [];
  const verdict = await checkArea(decider({ is_part: 0.9, only_part: 0.8, all_part: 0.7 }, seen), { part: 'the arched bridge', view: view(), canvas: CANVAS, area: AREA });
  assert.equal(verdict?.ok, true); assert.equal(verdict?.why, null);
  assert.equal(seen.length, 1);
  assert.match(JSON.stringify(seen[0]!.questions), /the arched bridge/);
  assert.equal(seen[0]!.parts.filter(p => typeof p === 'object').length, 1, 'one picture');
});

test('an area holding much besides the part, or another thing, is not passed, and the reason is in plain words', async () => {
  const large = await checkArea(decider({ is_part: 0.9, only_part: 0.1, all_part: 0.9 }), { part: 'the bridge', view: view(), canvas: CANVAS, area: AREA });
  assert.equal(large?.ok, false); assert.match(large!.why!, /more than the bridge/);
  const other = await checkArea(decider({ is_part: 0.2, only_part: 0.6, all_part: 0.1 }), { part: 'the bridge', view: view(), canvas: CANVAS, area: AREA });
  assert.equal(other?.ok, false); assert.match(other!.why!, /is not the bridge/);
  const half = await checkArea(decider({ is_part: 0.9, only_part: 0.6, all_part: 0.02 }), { part: 'the woman', view: view(), canvas: CANVAS, area: AREA });
  assert.equal(half?.ok, false); assert.match(half!.why!, /misses much of the woman/);
  // A part behind other things is never all inside: an unsure answer there does not turn it away.
  const behind = await checkArea(decider({ is_part: 0.99, only_part: 0.71, all_part: 0.38 }), { part: 'the sky', view: view(), canvas: CANVAS, area: AREA });
  assert.equal(behind?.ok, true);
});

test('the element’s own picture is shown beside the painting when there is one', async () => {
  const seen: { parts: unknown[]; questions: Record<string, unknown> }[] = [];
  await checkArea(decider({ is_part: 0.9, only_part: 0.8, all_part: 0.7 }, seen), { part: 'the bridge', view: view(), canvas: CANVAS, area: AREA, like: view(64, 64) });
  assert.equal(seen[0]!.parts.filter(p => typeof p === 'object').length, 2);
});

test('a model that does not answer checks nothing: null, and the area is used as before', async () => {
  assert.equal(await checkArea(decider(null), { part: 'the bridge', view: view(), canvas: CANVAS, area: AREA }), null);
  const out = await checkedArea('the bridge', async () => ({ id: 1 }), async () => null);
  assert.deepEqual(out.found, { id: 1 }); assert.equal(out.tried.length, 1);
});

const yes: AreaVerdict = { ok: true, is: 0.9, only: 0.9, all: 0.9, why: null, ms: 1 };
const no: AreaVerdict = { ok: false, is: 0.9, only: 0.1, all: 0.9, why: 'it holds more than the bridge', ms: 1 };

test('a passed area is used at once; one turned away is looked for again by a tighter name', async () => {
  const names: string[] = [];
  const first = await checkedArea('the bridge', async name => { names.push(name); return { name }; }, async () => yes);
  assert.deepEqual(names, ['the bridge']); assert.deepEqual(first.found, { name: 'the bridge' });
  names.length = 0;
  const second = await checkedArea('the bridge', async name => { names.push(name); return { name }; }, async found => found.name === 'the bridge' ? no : yes);
  assert.deepEqual(names, ['the bridge', TIGHTER('the bridge')]);
  assert.deepEqual(second.found, { name: TIGHTER('the bridge') });
  assert.equal(second.tried.length, 2); assert.equal(second.tried[0]!.verdict?.ok, false);
});

test('when no outline passes, none is used and the reason is kept; a second search that finds nothing ends it too', async () => {
  const none = await checkedArea('the bridge', async name => ({ name }), async () => no);
  assert.equal(none.found, null); assert.match(none.why!, /more than the bridge/);
  const gone = await checkedArea('the bridge', async name => name === 'the bridge' ? { name } : null, async () => no);
  assert.equal(gone.found, null); assert.equal(gone.tried.length, 2);
});

test('a part located by a vision model’s box, the outline kept inside it: only "is it the part" decides', async () => {
  const request = { part: 'Historic buildings', view: view(), canvas: CANVAS, area: AREA };
  const partly = { is_part: 0.97, only_part: 0.84, all_part: 0.02 }, framed = { is_part: 0.93, only_part: 0.24, all_part: 0.02 };
  assert.equal((await checkArea(decider(partly), request))?.ok, false);
  assert.equal((await checkArea(decider(partly), { ...request, located: 'box' }))?.ok, true);
  assert.equal((await checkArea(decider(framed), { ...request, located: 'box' }))?.ok, true);
  assert.equal((await checkArea(decider({ is_part: 0.2, only_part: 0.9, all_part: 0.9 }), { ...request, located: 'box' }))?.ok, false, 'still not the part');
});
