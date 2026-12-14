// Repaint from asset in a chat (openspec repaint-from-asset 3.x; the module is tested in repaint-from-asset.test.ts): the tool
// is offered when the chat has a picture; a request that names an attached picture makes the move repaint from it, and
// make_asset is refused in that move; the area card answered without an area is remembered. A local model server and a
// fake bridge, as paint-only-here-studio.test.mjs.
import { recordingTracing } from './fake-langfuse.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { StudioRuntime } from '../src/studio.mjs';
import { encodePlane, encodeRgba } from '../src/shapes/png.ts';
import { pngSize } from '../src/png-rgba.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const call = (name, args) => ({ tool_calls: [{ index: 0, id: 'call-' + Math.random().toString(36).slice(2), type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

async function harness(respond) {
  const output = await mkdtemp(join(tmpdir(), 'paint-only-studio-'));
  const requests = [], calls = [], events = [];
  const server = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body); requests.push(request);
    const delta = await respond(request, requests.length);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const choice of [{ delta: { role: 'assistant', ...delta }, finish_reason: null }, { delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }])
      res.write('data: ' + JSON.stringify({ id: 'reply', object: 'chat.completion.chunk', created: 1, model: 'vision-test', choices: [{ index: 0, ...choice }] }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const models = await ModelRuntime.create({ authPath: join(output, 'auth.json'), modelsPath: null, refreshOnCreate: false });
  models.registerProvider('local-test', { api: 'openai-completions', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, models: [{ id: 'vision-test', name: 'Test', reasoning: false, input: ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096 }] });
  await models.setRuntimeApiKey('local-test', 'test-only');
  let observation;
  const bridge = { async call(operation, params) {
    calls.push({ operation, params });
    if (operation === 'context') return { document_id: 'doc', active_document_id: 'doc', name: 'Untitled', filename: '', width: 768, height: 1024, modified: true, revision: 'revision-0' };
    if (['begin', 'peek'].includes(operation)) {
      const path = join(params.output_dir, 'view.png'); await writeFile(path, png);
      observation = { status: 'ok', document_id: 'doc', name: 'Untitled', filename: '', modified: true, width: 768, height: 1024, image_path: path, layers: [], revision: 'revision-0', content_id: 'content-0', captured_at: new Date().toISOString(),
        ...(operation === 'begin' ? { checkpoint: params.painting_path ?? join(params.output_dir, 'painting.kra') } : {}) };
      if (operation === 'begin') await writeFile(observation.checkpoint, 'test painting');
    }
    return operation === 'end' ? { status: 'ok' } : observation;
  } };
  const capabilities = { async initialize() {}, status() { return { status: 'verified', route_verified: true, images_supported: true, tools_supported: true }; }, async verify() { return { route_verified: true, cached: true }; }, async invalidate() {} };
  const runtime = new StudioRuntime({defaultPlanner:null,sharpenModel:{download:async()=>{throw new Error('No model downloads in tests.');},service:{upscale:async()=>{throw new Error('No sharpening in tests.');}}}, root: output, config: { output }, models, bridge, capabilities, tracing: recordingTracing(), emit: e => events.push(e) });
  return { runtime, requests, calls, events, output,
    async close() { if (runtime.busy) runtime.stop(); await runtime.writeQueue; await runtime.end().catch(() => {}); runtime.dispose(); server.closeAllConnections(); await new Promise(r => server.close(r)); await rm(output, { recursive: true, force: true }); } };
}
async function agentChat(respond) {
  const painted = [];
  const h = await harness((req, n) => {
    if (!req.tools.some(t => t.function.name === 'paint_batch')) return { content: 'Hello.' };
    painted.push(req);
    return respond(req, painted.length);
  });
  const goal = join(h.output, 'final_goal.png'); await writeFile(goal, png);
  await h.runtime.start({ provider: 'local-test', model: 'vision-test', chat_mode: 'ask', prompt: 'Hello', mode: 'copy', references: [{ path: goal, purpose: 'general' }] });
  await h.runtime.setExecutionSettings({ move_size: 'quick' }); await h.runtime.setMode('agent');
  return { h, painted };
}

const offered = req => req.tools.map(t => t.function.name);
const toolTexts = req => req.messages.filter(m => m.role === 'tool').map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n');

test('repaint_from_asset is offered in an Agent move of a chat with a picture', { timeout: 30000 }, async () => {
  const { h, painted } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await h.runtime.prompt('Paint the sky from final_goal.png');             // named by its name, on a blank canvas (live, 2026-11-16)
    assert.ok(offered(painted[0]).includes('repaint_from_asset'));
    assert.doesNotMatch(JSON.stringify(painted[0].messages), /THE ARTIST NAMED AN ATTACHED IMAGE/, 'a blank canvas: the picture is the goal to lay, not an asset');
  } finally { await h.close(); }
});

test('a request that names the attached picture on a painted canvas repaints from it, and make_asset is refused in that move', { timeout: 30000 }, async () => {
  const { h, painted } = await agentChat((req, n) => n === 1 ? call('make_asset', { name: 'Buildings', mode: 'generate', prompt: 'Historic buildings' }) : { content: 'I will repaint from your image.' });
  try {
    h.runtime.repaintable = () => true;                                   // an underpainting is on the canvas
    await h.runtime.prompt('lets now paint the buildings with this reference');
    const sent = JSON.stringify(painted[0].messages);
    assert.match(sent, /THE ARTIST NAMED AN ATTACHED IMAGE for this: \\"final_goal\.png\\"/);
    assert.match(sent, /repaint_from_asset/);
    assert.doesNotMatch(sent, /call ask_for_selection for that part/);
    assert.equal(h.runtime.currentMove?.repaint?.name ?? h.runtime.goal.moves.at(-1).repaint.name, 'final_goal.png');
    assert.match(toolTexts(painted[1]), /repaint the part from it with repaint_from_asset \(reference_id reference-/);
  } finally { await h.close(); }
});

test('in a move that repaints from a named picture, a transfer straight from that picture is turned away: the host repaints from it itself (live, test-13)', { timeout: 30000 }, async () => {
  const { h, painted } = await agentChat((req, n) => n === 1 ? call('paint_from_reference', { name: 'Buildings', reference_id: 'reference-x', preset: 'b) Basic-1', source: [0, 0, 10, 10], target: [0, 0, 10, 10] }) : { content: 'I will repaint from your image.' });
  try {
    h.runtime.repaintable = () => true;
    await h.runtime.prompt('lets now paint the buildings with this reference');
    assert.match(toolTexts(painted[1]), /Nothing was painted: this move repaints from "final_goal\.png".*repaint_from_asset does that \(reference_id reference-/);
  } finally { await h.close(); }
});

test('the repaint host can show the canvas over an area (live, test-15: the name it used was a cache field, not a function)', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Waiting.' }));
  try {
    const { repaintHostFor } = await import('../src/tools.mjs');
    h.runtime.canvasPixels = null;                                        // the shapes model's canvas cache, as a chat resets it
    const seen = await repaintHostFor(h.runtime, async () => ({ content: [] })).canvasPixels([0, 0, 10, 10]);
    assert.ok(seen === null || seen.width > 0);
  } finally { await h.close(); }
});

test('a request that asks for an AI image may still make one', { timeout: 30000 }, async () => {
  const { h, painted } = await agentChat((req, n) => n === 1 ? call('make_asset', { name: 'Buildings', mode: 'generate', prompt: 'Historic buildings' }) : { content: 'Done.' });
  try {
    h.runtime.repaintable = () => true;
    await h.runtime.prompt('generate an AI image of the buildings from this reference');
    assert.doesNotMatch(toolTexts(painted[1]), /repaint the part from it with repaint_from_asset/);
  } finally { await h.close(); }
});

test('the area card answered with Paint everywhere is remembered for repaint_from_asset, and another answer forgets it', { timeout: 30000 }, async () => {
  const { h } = await agentChat((req, n) => n === 1 ? call('ask_for_selection', { part: 'the tower' }) : { content: 'Waiting.' });
  try {
    await h.runtime.prompt('Paint the tower');
    assert.equal(h.runtime.goal.question?.select_area?.part, 'the tower');
    await h.runtime.prompt('Paint everywhere');
    assert.deepEqual(h.runtime.goal.area_passed, { part: 'the tower' });
  } finally { await h.close(); }
});

test('a pass that reads the goal over a repainted area is turned away; an undone repaint is forgotten (5.4)', { timeout: 30000 }, async () => {
  const { h, painted } = await agentChat((req, n) => n === 1 ? call('paint_finish', {}) : { content: 'Left as it is.' });
  try {
    h.runtime.noteRepainted({ part: 'the tower', asset: '02-historic-buildings.png', fitted: { id: 'fitted-1', width: 80, height: 150 }, bounds: [100, 100, 200, 400] });
    assert.equal(h.runtime.repaintedAreas().length, 1);
    await h.runtime.prompt('Paint the sky from final_goal.png');
    assert.match(toolTexts(painted[1]), /Nothing was painted: paint_finish here would paint over the tower/);
    h.runtime.goal.repainted[0].move = 7; h.runtime.goal.moves.push({ number: 7, status: 'undone' });
    assert.equal(h.runtime.repaintedAreas().length, 0);
  } finally { await h.close(); }
});

// A folder without a goal (repaint-from-asset 8).
test('a folder with an underpainting and no goal: the host’s plan is the underpainting, then a repaint step per element; an element step calls repaint_from_asset', { timeout: 60000 }, async () => {
  const seen = [];
  const h = await harness(req => { seen.push(req); return { content: 'Done.' }; });
  const root = join(h.output, 'moscow');
  try {
    await mkdir(root); await writeFile(join(root, 'underpainting.png'), png);
    for (const name of ['01-moonlit-sky.png', '02-historic-buildings.png']) await writeFile(join(root, name), png);
    await h.runtime.start({ provider: 'local-test', model: 'vision-test', chat_mode: 'ask', prompt: 'Hello', mode: 'copy' });
    await h.runtime.setExecutionSettings({ move_size: 'quick', study_folder: false });
    await h.runtime.openFolder({ path: root });
    assert.equal(h.runtime.layoutFolder(), true);
    assert.equal(h.events.filter(e => e.type === 'folder').at(-1).index.goal_role, 'underpainting');
    assert.match(h.runtime.study.references.find(r => r.role === 'reference').notes, /underpainting image/);
    await h.runtime.setMode('agent');
    const before = seen.length;
    await h.runtime.prompt('Paint it');
    assert.equal(seen.length, before, 'no planner turn: the plan is the host’s own');
    assert.deepEqual(h.runtime.goal.brief.steps.map(s => s.title), ['Underpainting', 'Moonlit sky', 'Historic buildings']);
    assert.match(h.events.filter(e => e.type === 'status' || e.activity).map(e => String(e.message ?? e.activity ?? '')).join('\n'), /2 elements repainted from their own images/);
    await h.runtime.prompt('', { start_plan: true });
    const first = JSON.stringify(seen.at(-1).messages);
    assert.match(first, /the underpainting of the whole picture from the underpainting image/);
    // The second step, its area already set: the painter is told to repaint from the element's own image.
    h.runtime.goal.done_steps = [0]; h.runtime.goal.current_step = 1;
    h.runtime.goal.paint_only_here = { name: 'Moonlit sky', bounds: [0, 0, 400, 200], mask_path: join(h.output, 'm.png'), share: 0.1, canvas: [768, 1024] };
    const sky = h.runtime.study.references.find(r => r.folder_name === '01-moonlit-sky.png');
    const move = { step: 1 };
    const told = h.runtime.folderMoveInstructions(move);
    assert.match(told, new RegExp(`repaint_from_asset with reference_id ${sky.id} \\(01-moonlit-sky\\.png\\) and part "Moonlit sky"`));
    assert.doesNotMatch(told, /goal image/);
    assert.deepEqual(move.repaint, { reference_id: sky.id, name: '01-moonlit-sky.png' });
  } finally { await h.close(); }
});

test('a refused repaint lets the move end without painting, and nothing else paints the part', { timeout: 30000 }, async () => {
  let h;
  const chat = await agentChat((req, n) => {
    if (n === 1) { h.runtime.noteRepaintRefused('it would be stretched 2.48 times more one way than the other to fit'); return call('paint_finish', {}); }
    return n === 2 ? call('finish_move', { summary: 'The sky image does not fit the sky on the painting.' }) : { content: 'It did not fit.' };
  });
  h = chat.h;
  try {
    await h.runtime.setExecutionSettings({ move_size: 'subject' });          // finish_move is offered
    await h.runtime.prompt('Paint the sky from final_goal.png');
    assert.match(toolTexts(chat.painted[1]), /the repaint of this part from the artist's image was refused \(it would be stretched/);
    assert.match(toolTexts(chat.painted[2]), /Noted: nothing was painted, because the repaint was refused/);
  } finally { await h.close(); }
});

// Follow-up play (unified asset painting, 2026-12-09; repaint-kept.ts goals): the chat's goal pictures are the single goal
// image and what kept whole transfers painted from; on any doubt none are named, so nothing passes on a reference.
test('the chat’s goal pictures for the repaint protection: the goal and the whole transfers’ references; none on doubt', async () => {
  const studio = Object.create(StudioRuntime.prototype);
  studio.singleGoal = () => ({ id: 'goal-1' });
  studio.wholeTransfers = async () => [{ recipe: { reference_id: 'goal-1' } }, { recipe: { reference_id: 'old-goal' } }, { recipe: {} }];
  studio.goalPlacement = async () => ({ mapping: { reference_id: 'placed-goal' }, reference: { id: 'placed-goal' } });
  assert.deepEqual(await studio.goalReferenceIds({ width: 6000, height: 4500 }), ['goal-1', 'old-goal', 'placed-goal']);
  // Review finding (task 5, round 1): the canvas reference painted toward while its area is set is a goal too, under its
  // placement id and its attached picture's; other canvas references are local edits.
  studio.goal = { paint_only_here: { canvas_reference: 'r7' }, canvas_references: { r7: { id: 'r7', asset_id: 'reference-r7' }, r8: { id: 'r8', asset_id: 'reference-r8' } } };
  assert.deepEqual(await studio.goalReferenceIds({ width: 6000, height: 4500 }), ['goal-1', 'old-goal', 'placed-goal', 'canvas-reference-r7', 'reference-r7']);
  studio.wholeTransfers = async () => { throw new Error('unreadable'); };
  assert.equal(await studio.goalReferenceIds({ width: 6000, height: 4500 }), undefined);
});

test('an unreadable transfer folder: the goal pictures are unknown (fail closed), while the whole transfers still read as none', async () => {
  const studio = Object.create(StudioRuntime.prototype);
  const directory = await mkdtemp(join(tmpdir(), 'goal-ids-'));
  try {
    await writeFile(join(directory, 'reference-paintings'), 'a file where the job folder should be');
    studio.study = { directory, references: [] };
    studio.goal = { moves: [] };
    studio.undoneReferenceJobs = () => new Set();
    studio.singleGoal = () => null;
    assert.deepEqual(await studio.wholeTransfers({ width: 6000, height: 4500 }), []);
    assert.equal(await studio.goalReferenceIds({ width: 6000, height: 4500 }), undefined);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('AI images off (the default): repaint_from_asset asks no area question, shows the allowance card, and paints nothing', { timeout: 30000 }, async () => {
  let h;
  const chat = await agentChat((req, n) => n === 1 ? call('repaint_from_asset', { reference_id: h.runtime.study.references[0].id, part: 'the buildings', preset: 'b) Basic-1' }) : { content: 'AI images are off.' });
  h = chat.h;
  try {
    h.runtime.repaintable = () => true;
    await h.runtime.prompt('lets now paint the buildings with this reference');
    const card = h.events.find(e => e.type === 'asset_edit_allowance');
    assert.ok(card, 'the allowance event');
    assert.equal(card.part, 'the buildings');
    assert.equal(card.action, 'enable_ai_images', 'the one-click card answers with enable_ai_images and its id (the unified edit continues after it)');
    assert.ok(card.id && h.runtime.assetEdits.open(card.id)?.stage === 'allowance');
    assert.ok(!h.events.some(e => e.type === 'asset_edit_region'), 'no viewer before AI images are on');
    assert.equal(h.runtime.goal.question ?? null, null, 'no area question');
    assert.ok(!h.events.some(e => e.type === 'question'), 'no area card');
    assert.equal(chat.painted.length, 1, 'the turn ended: the card waits for the artist');
    assert.match(JSON.stringify(h.runtime.session.messages.filter(m => m.role === 'toolResult')), /Nothing was painted.*Enable AI images/);
    assert.equal(h.runtime.goal.ai_images_used ?? 0, 0);
  } finally { await h.close(); }
});
