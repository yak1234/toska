// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// paint_finish (openspec finish-stage; approved by the artist 2026-10-24): the goal where the underpainting placed it, the
// area, and the plugin's `finish` operation (finish_pass.py, tested in test_finish_pass.py). A fake plugin and studio; the
// goal and the area's mask are small files in a temporary folder, removed after each test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { paintingTools } from '../src/tools.mjs';
import { NOT_UNDERPAINTED, NO_GOAL, goalEnlargement } from '../src/finish-tool.ts';
import { exemption } from '../src/goal-likeness.ts';
import { encodePlane } from '../src/shapes/png.ts';

const CANVAS = { width: 6000, height: 4500 };

async function setup(t, { underpainted = true, placed = 'transfer', sharpened = false, sharpenFirst = undefined } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'finish-tool-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = encodePlane({ width: 4, height: 3, data: new Uint8Array(12) });
  const path = join(directory, sharpened ? 'goal.x4.png' : 'goal.png');
  await writeFile(path, bytes);
  await writeFile(join(directory, 'view.png'), bytes);
  const reference = { id: 'goal', role: 'reference', name: 'final_goal.png', path, width: sharpened ? 5792 : 1448, height: sharpened ? 4344 : 1086,
    ...(sharpened ? { sharpened: { from: { width: 1448, height: 1086 } } } : {}) };
  const calls = [], events = [], asked = [];
  const runtime = {
    calls, faulted: false, mode: 'agent', emit(event) { events.push(event); },
    study: { directory, references: [reference] },
    finishGoal: async canvas => {
      asked.push(canvas);
      const goal = placed === 'none' ? null : { reference, source: [0, 0, reference.width, reference.height], target: [0, 0, CANVAS.width, CANVAS.height], from: placed };
      return { goal, underpainted };
    },
    ...(sharpenFirst ? { finishSharpenFirst: sharpenFirst } : {}),
    async callNative(operation, params, id) {
      calls.push({ operation, params, id });
      if (operation === 'observe') return { status: 'ok', ...CANVAS, revision: 'r1', image_path: join(directory, 'view.png'), layers: [] };
      if (operation === 'finish') return { status: 'ok', layer_id: 'F1', layer_type: 'group', revision: 'r2', image_path: join(directory, 'view.png'), ...CANVAS,
        finish: { tiles: 108, of_tiles: 108, blend_tiles: 60, stroke_tiles: 90, strokes: 1465111, soft_share: 0.41, ms: 61000 } };
      return { status: 'ok' };
    },
  };
  const tool = paintingTools(runtime).find(item => item.name === 'paint_finish');
  return { runtime, calls, events, asked, tool, reference, sha: createHash('sha256').update(bytes).digest('hex'), finishes: () => calls.filter(c => c.operation === 'finish') };
}
const text = result => result.content.filter(c => c.type === 'text').map(c => c.text).join('\n');

test('the whole picture by default: the goal file, its hash and where the underpainting placed it go to the plugin', async t => {
  const { tool, finishes, sha, reference, events } = await setup(t);
  const result = await tool.execute('f1', {});
  const [call] = finishes();
  assert.deepEqual(call.params, { name: 'Finish', goal: { path: reference.path, sha256: sha, size: [1448, 1086], source: [0, 0, 1448, 1086], target: [0, 0, 6000, 4500] } });
  assert.equal(call.id, 'f1', 'one reversible pass under the tool call’s id');
  assert.match(text(result), /"enlargement":4.14/);
  assert.match(text(result), /paint_accents/, 'the next stage is named');
  assert.match(events.at(-1).message, /Finished 108 squares[^]*1,465,111 form strokes/);
  assert.ok(events.some(e => e.type === 'status' && /Finish/.test(e.message)), 'the Now card says what runs');
});

test('a sharpened goal is the file the plugin reads', async t => {
  const { tool, finishes, reference } = await setup(t, { sharpened: true });
  const result = await tool.execute('f1', {});
  assert.equal(finishes()[0].params.goal.path, reference.path);
  assert.deepEqual(finishes()[0].params.goal.size, [5792, 4344]);
  assert.match(text(result), /"sharpened":true/);
});

test('refused before the whole picture is underpainted, and without a goal on the canvas; nothing reaches the plugin', async t => {
  const fresh = await setup(t, { underpainted: false });
  await assert.rejects(fresh.tool.execute('f1', {}), error => error.message === NOT_UNDERPAINTED);
  const none = await setup(t, { placed: 'none' });
  await assert.rejects(none.tool.execute('f1', {}), error => error.message === NO_GOAL);
  assert.equal(fresh.finishes().length + none.finishes().length, 0);
});

// Review finding: an unsharpened goal enlarged more than 2x mostly blurs; the studio says whether to offer Sharpen first.
test('the studio may refuse a call to offer Sharpen first; nothing reaches the plugin then, and the next call paints', async t => {
  let asked = 0;
  const { tool, finishes } = await setup(t, { sharpenFirst: async goal => (asked++ ? null : `Sharpen first: ${goal.reference.id}`) });
  await assert.rejects(tool.execute('f1', {}), /Sharpen first: goal/);
  assert.equal(finishes().length, 0);
  await tool.execute('f2', {});
  assert.equal(finishes().length, 1);
});

test('the area: a box or a selection as named, the artist’s Paint only here area by default, a shape only with the shapes model', async t => {
  const { tool, finishes, runtime } = await setup(t);
  await tool.execute('f1', { area: { box: [100, 200, 300, 400] } });
  await tool.execute('f2', { area: { selection: 'Sky - Moon' } });
  assert.deepEqual(finishes()[0].params.box, [100, 200, 300, 400]);
  assert.equal(finishes()[1].params.selection, 'Sky - Moon');
  await mkdir(join(runtime.study.directory, '.shapes'), { recursive: true });
  const mask_path = join(runtime.study.directory, '.shapes', 'paint-only-0123456789abcdef01234567.png');
  await writeFile(mask_path, encodePlane({ width: 20, height: 10, data: new Uint8Array(200).fill(255) }));
  runtime.paintOnlyArea = () => ({ mask_path, bounds: [40, 50, 20, 10] });
  await tool.execute('f3', {});
  assert.deepEqual(finishes()[2].params.inside_shape, { mask_path, bounds: [40, 50, 20, 10] }, 'the plugin cuts both layers to the area');
  await tool.execute('f4', { area: 'whole' });
  assert.equal(finishes()[3].params.inside_shape, undefined, 'an area the painter names still goes');
  runtime.study.shapes_declined = true;
  await assert.rejects(tool.execute('f5', { area: { shape: { prompt: 'the towers' } } }), /shapes model/);
});

test('the action line names the finish', async () => {
  const { PaintingRuntime } = await import('../src/runtime.mjs');
  const events = [], runtime = Object.create(PaintingRuntime.prototype);
  Object.assign(runtime, { pendingTools: new Map(), emit: event => events.push(event), setActivity() {}, turns: 0 });
  runtime.onEvent({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'paint_finish', args: {} });
  runtime.onEvent({ type: 'tool_execution_end', toolCallId: 'c1', toolName: 'paint_finish', isError: false, result: {} });
  assert.equal(events.find(e => e.type === 'action').message, 'Painted: Finish');
});

test('measured by goal likeness, never undone by it; the enlargement is the placement’s', () => {
  assert.equal(exemption('paint_finish'), 'finish');
  assert.equal(goalEnlargement({ source: [0, 0, 1448, 1086], target: [0, 0, 6000, 4500] }).toFixed(2), '4.14');
});

// Fine detail (finish-stage goal 6, the artist 2026-10-24: "yess we need both"): the default unless asked; the plugin decides
// the share it allows (finish_pass.py FINE_SHARE) and its refusal reaches the painter as it is.
test('detail fine goes to the plugin with the area; the default sends none; the report and the action line say fine', async t => {
  const { tool, finishes, events, runtime } = await setup(t);
  await tool.execute('f1', { area: { box: [1150, 750, 550, 750] } });
  assert.equal('detail' in finishes()[0].params, false, 'the default is the plugin’s own');
  const native = runtime.callNative;
  runtime.callNative = async (operation, params, id) => operation === 'finish'
    ? { ...(await native(operation, params, id)), finish: { detail: 'fine', tiles: 4, of_tiles: 4, strokes: 109183, soft_share: 0.1, ms: 2900 } } : native(operation, params, id);
  const result = await tool.execute('f2', { area: { box: [1150, 750, 550, 750] }, detail: 'fine' });
  assert.deepEqual(finishes()[1].params.box, [1150, 750, 550, 750]);
  assert.equal(finishes()[1].params.detail, 'fine');
  assert.match(text(result), /"detail":"fine"/);
  assert.match(events.at(-1).message, /fine/i);
  assert.match(tool.description, /detail fine/i, 'the painter is told when to use it');
});

test('the studio hears when the whole picture was finished (not an area, not fine, not stopped): element steps then refine fine', async t => {
  const { tool, runtime } = await setup(t);
  const heard = [];
  runtime.finishDone = scope => heard.push(scope);
  await tool.execute('f1', { area: { box: [0, 0, 100, 100] } });
  await tool.execute('f2', {});
  assert.deepEqual(heard, [{ whole: false }, { whole: true }]);
  // Review finding: with the artist's Paint only here area set, a Finish with no area named is clipped to it: not whole.
  const mask = join(runtime.study.directory, '.shapes', 'paint-only-0123456789abcdef01234567.png');
  await (await import('node:fs/promises')).mkdir(join(runtime.study.directory, '.shapes'), { recursive: true });
  await writeFile(mask, (await import('../src/shapes/png.ts')).encodePlane({ width: 10, height: 10, data: new Uint8Array(100).fill(255) }));
  runtime.paintOnlyArea = () => ({ mask_path: mask, bounds: [0, 0, 10, 10] });
  await tool.execute('f3', {});
  assert.deepEqual(heard.at(-1), { whole: false });
});

// Local target (unified asset painting, 2026-12-09): the Hybrid Crisp pass finishes a local AI edit from its own picture,
// placed where its crop sits; no whole-picture underpainting or goal is needed for that.
async function withLocal(t, options) {
  const s = await setup(t, options);
  const bytes = encodePlane({ width: 4, height: 4, data: new Uint8Array(16) });
  const path = join(s.runtime.study.directory, 'local-edit-2.png');
  await writeFile(path, bytes);
  const local = { id: 'local-edit-2', role: 'reference', name: 'local-edit-2.png', path, width: 800, height: 800 };
  s.runtime.study.references.push(local);
  return { ...s, local, localSha: createHash('sha256').update(bytes).digest('hex') };
}

test('a local reference: fine detail from its own picture where its crop sits, with no goal and no underpainting', async t => {
  let sharpenAsked = 0;
  const { tool, finishes, local, localSha, runtime } = await withLocal(t, { underpainted: false, placed: 'none', sharpenFirst: async () => { sharpenAsked++; return 'Sharpen first'; } });
  const heard = [];
  runtime.finishDone = scope => heard.push(scope);
  const result = await tool.execute('f1', { reference_id: 'local-edit-2', source: [0, 0, 800, 800], target: [1000, 1000, 1600, 1600], area: { box: [1100, 1100, 1400, 1400] }, detail: 'fine' });
  const [call] = finishes();
  assert.deepEqual(call.params, { name: 'Finish', goal: { path: local.path, sha256: localSha, size: [800, 800], source: [0, 0, 800, 800], target: [1000, 1000, 1600, 1600] },
    box: [1100, 1100, 1400, 1400], detail: 'fine' });
  assert.equal(sharpenAsked, 0, 'the goal’s Sharpen offer is not about a local picture');
  assert.match(text(result), /"goal":\{"id":"local-edit-2"/);
  assert.match(text(result), /"placed_by":"local"/);
  assert.deepEqual(heard, [{ whole: false }]);
  // No area named: the local picture's own target.
  await tool.execute('f2', { reference_id: 'local-edit-2', source: [0, 0, 800, 800], target: [1000, 1000, 1600, 1600] });
  assert.deepEqual(finishes()[1].params.box, [1000, 1000, 1600, 1600]);
  // A target reaching past the canvas: the box is its part on the canvas. The whole picture named: still not a whole Finish.
  await tool.execute('f3', { reference_id: 'local-edit-2', source: [0, 0, 800, 800], target: [5000, 4000, 1600, 1600] });
  assert.deepEqual(finishes()[2].params.box, [5000, 4000, 1000, 500]);
  await tool.execute('f4', { reference_id: 'local-edit-2', source: [0, 0, 800, 800], target: [1000, 1000, 1600, 1600], area: 'whole' });
  assert.deepEqual(heard.map(h => h.whole), [false, false, false, false]);
});

test('a local reference must be attached, given with source and target of the same proportions, and on the canvas', async t => {
  const { tool, finishes } = await withLocal(t, { underpainted: false, placed: 'none' });
  await assert.rejects(tool.execute('f1', { reference_id: 'nope', source: [0, 0, 8, 8], target: [0, 0, 8, 8] }), /attached reference/i);
  await assert.rejects(tool.execute('f2', { reference_id: 'local-edit-2', target: [0, 0, 8, 8] }), /reference_id, source and target together/);
  await assert.rejects(tool.execute('f3', { reference_id: 'local-edit-2', source: [0, 0, 900, 800], target: [0, 0, 900, 800] }), /fit the reference/);
  await assert.rejects(tool.execute('f4', { reference_id: 'local-edit-2', source: [0, 0, 800, 800], target: [0, 0, 1600, 800] }), /proportions/);
  await assert.rejects(tool.execute('f5', { reference_id: 'local-edit-2', source: [0, 0, 800, 800], target: [7000, 5000, 100, 100] }), /canvas/);
  assert.equal(finishes().length, 0);
});

test('the chat’s own goal named as the reference keeps the whole-picture rules', async t => {
  const { tool, finishes } = await withLocal(t, { underpainted: false });
  await assert.rejects(tool.execute('f1', { reference_id: 'goal', source: [0, 0, 1448, 1086], target: [0, 0, 6000, 4500] }), error => error.message === NOT_UNDERPAINTED);
  assert.equal(finishes().length, 0);
});

// Review finding (task 5, round 1): a local subject of a quarter of the canvas must reach the plugin as its own shape, where
// fine is allowed up to 35% (finish_pass.py LOCAL_FINE_SHARE); a box keeps 15%. The mask is the host's (runFinish), never
// the painter's.
test('the host finishes a local edit inside its own mask: sent as inside_shape with fine detail; the painter cannot give one', async t => {
  const { runFinish } = await import('../src/finish-tool.ts');
  const s = await withLocal(t, { underpainted: false, placed: 'none' });
  const dependencies = { goal: canvas => s.runtime.finishGoal(canvas), finish: async (id, params) => ({ content: [], details: await s.runtime.callNative('finish', params, id) }) };
  const mask = { mask_path: join(s.runtime.study.directory, '.shapes', 'local-edit-2.png'), bounds: [1500, 1125, 3000, 2250] };   // 25% of 6000 x 4500
  const args = { reference_id: 'local-edit-2', source: [0, 0, 800, 800], target: [1875, 1125, 2250, 2250], detail: 'fine' };
  s.runtime.paintOnlyArea = () => ({ mask_path: 'unused', bounds: [0, 0, 1, 1] });
  await runFinish(s.runtime, dependencies, 'h1', args, { insideShape: mask });
  const [call] = s.finishes();
  assert.deepEqual(call.params.inside_shape, mask, 'the edit’s mask, not the Paint only here area');
  assert.equal(call.params.detail, 'fine');
  assert.equal('box' in call.params, false);
  await runFinish(s.runtime, dependencies, 'h1c', { ...args, detail: 'fine' }, { insideShape: mask, crisp: true });
  assert.deepEqual([s.finishes().at(-1).params.detail, s.finishes().at(-1).params.name, s.finishes().at(-1).params.inside_shape], ['crisp', 'Crisp', mask]);
  await assert.rejects(runFinish(s.runtime, dependencies, 'h2', { ...args, area: { box: [0, 0, 10, 10] } }, { insideShape: mask }), /one area/);
  await assert.rejects(runFinish(s.runtime, dependencies, 'h3', {}, { insideShape: mask }), /local reference only/);
  // The painter's tool: no mask; without an area its local Finish is the target as a box (the plugin keeps 15% there).
  delete s.runtime.paintOnlyArea;
  await s.tool.execute('p1', { ...args, insideShape: mask });
  assert.equal(s.finishes()[2].params.inside_shape, undefined);
  assert.deepEqual(s.finishes()[2].params.box, [1875, 1125, 2250, 2250]);
  assert.equal(s.finishes().length, 3);
});

// Final review: inside the local edit's open Krita move the host reads no chat goal (a failed job read would kill the move).
test('the host’s local finish inside a mask paints although the goal read would throw; the painter’s path still reads it', async t => {
  const { runFinish } = await import('../src/finish-tool.ts');
  const s = await withLocal(t, { underpainted: false, placed: 'none' });
  const dependencies = { goal: async () => { throw new Error('job read failed'); }, finish: async (id, params) => ({ content: [], details: await s.runtime.callNative('finish', params, id) }) };
  const mask = { mask_path: join(s.runtime.study.directory, '.shapes', 'local-edit-2.png'), bounds: [1500, 1125, 3000, 2250] };
  const args = { reference_id: 'local-edit-2', source: [0, 0, 800, 800], target: [1875, 1125, 2250, 2250] };
  await runFinish(s.runtime, dependencies, 'h1', args, { insideShape: mask });
  assert.equal(s.finishes().length, 1);
  await assert.rejects(runFinish(s.runtime, dependencies, 'h2', args, {}), /job read failed/);
});
