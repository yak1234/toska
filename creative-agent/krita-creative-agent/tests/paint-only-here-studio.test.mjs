// Paint only here in a chat (studio.mjs hooks; the module is tested in paint-only-here.test.mjs): an area a message brings
// is the painter's context and survives resume; clear ends it; the flat-fill nudge stays quiet; ask_for_selection stops an
// Agent move with the question card. A local model server and a fake bridge, as studio.test.mjs.
import { selectionHostFor } from '../src/tools.mjs';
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
  const runtime = new StudioRuntime({boxReader:null,defaultPlanner:null,sharpenModel:{download:async()=>{throw new Error('No model downloads in tests.');},service:{upscale:async()=>{throw new Error('No sharpening in tests.');}}}, root: output, config: { output }, models, bridge, capabilities, tracing: recordingTracing(), emit: e => events.push(e) });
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
async function skyMask(h) {
  const path = join(h.output, 'panel-mask.png'), data = new Uint8Array(768 * 300).fill(255);
  await writeFile(path, encodePlane({ width: 768, height: 300, data }));
  return { action: 'set', mask_path: path, bounds: [0, 0, 768, 300], canvas: [768, 1024], name: 'the sky' };
}
const flatFill = { name: 'Sky', area: [{ shape: 'rectangle', bounds: [0, 0, 768, 300] }], color: '#506080' };

test('an area a message brings is the painter\'s context, quiets the fill nudge, survives resume and ends with clear', { timeout: 30000 }, async () => {
  const { h, painted } = await agentChat((req, n) => n === 1 ? call('fill_region', flatFill) : { content: 'Done.' });
  try {
    await h.runtime.prompt('Paint the sky', { paint_only_here: await skyMask(h) });
    const sent = JSON.stringify(painted[0].messages);
    assert.match(sent, /paint_only_here/); assert.match(sent, /Painting only inside your selection: the sky/);
    assert.match(sent, /0,0,768,300|0, 0, 768, 300/);
    assert.ok(painted[0].tools.some(t => t.function.name === 'ask_for_selection'), 'offered in an Agent move');
    assert.match(JSON.stringify(painted[0].messages[0]), /call ask_for_selection instead of guessing/);
    assert.equal(h.calls.filter(c => c.operation === 'fill_region').length, 1, 'the first fill ran: no nudge toward a whole transfer');
    assert.ok(h.events.some(e => e.type === 'action' && e.message === 'Painting only inside your selection: the sky'));
    assert.equal(h.events.filter(e => e.type === 'goal').at(-1).goal.paint_only_here.name, 'the sky', 'the panel hears it with the goal');
    const id = h.runtime.study.id;
    await h.runtime.end(); await h.runtime.resume(id);
    assert.equal(h.runtime.goal.paint_only_here.name, 'the sky', 'the area survives resume');
    await h.runtime.setPaintOnlyHere({ action: 'clear' });
    assert.equal(h.runtime.goal.paint_only_here, null);
    assert.equal(h.events.filter(e => e.type === 'goal').at(-1).goal.paint_only_here, null);
  } finally { await h.close(); }
});

test('ask_for_selection stops an Agent move with the question card the panel shows', { timeout: 30000 }, async () => {
  const { h, painted } = await agentChat((req, n) => n === 1 ? call('ask_for_selection', { part: 'the sky' }) : { content: 'Select the sky, please.' });
  try {
    await h.runtime.prompt('Paint the sky');
    const question = h.events.filter(e => e.type === 'question').at(-1);
    assert.deepEqual(question.select_area, { part: 'the sky', request: 'Paint the sky' }, 'no shapes model here: no proposal');
    assert.deepEqual(question.options, ['Find it for me', 'Select with Freehand', 'Use my selection', 'Paint everywhere']);
    assert.equal(h.runtime.goal.status, 'needs_input');
    assert.ok(painted.length <= 2, 'the move stopped for the answer');
    // The artist's answer brings the area with it.
    await h.runtime.prompt('Use my selection', { paint_only_here: await skyMask(h) });
    assert.equal(h.runtime.goal.paint_only_here.name, 'the sky');
    assert.equal(h.runtime.goal.question, null);
  } finally { await h.close(); }
});

test('after a kept whole underpainting the typed-stroke cap holds, while a scoped transfer is no whole one and is not capped', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    const { mkdir } = await import('node:fs/promises');
    const folder = join(h.runtime.study.directory, 'reference-paintings'); await mkdir(folder, { recursive: true });
    const job = (id, extra) => writeFile(join(folder, id + '.json'), JSON.stringify({ id, recipe: { name: 'Goal', target: [0, 0, 768, 1024] }, completed: 400, total: 400, status: 'complete', scope: JSON.stringify([h.runtime.goal.revision]), ...extra }));
    await job('b'.repeat(32), { inside: { sha256: 's', mask_path: '/m.png', bounds: [0, 0, 768, 300] } });
    const canvas = { width: 768, height: 1024 };
    assert.deepEqual(await h.runtime.wholeTransfers(canvas), [], 'a transfer inside the area is not the whole picture');
    await job('c'.repeat(32), {});
    assert.equal((await h.runtime.wholeTransfers(canvas)).length, 1);
    h.runtime.currentMove = { number: 1 }; h.runtime.decisionObservation = { ...canvas };
    await h.runtime.capTypedStrokes({ tool: 'paint_from_reference', args: { reference_id: 'r', source: [0, 0, 10, 10], target: [0, 0, 768, 1024] } });
    await assert.rejects(h.runtime.capTypedStrokes({ tool: 'paint_pass', args: { strokes: Array.from({ length: 40 }, () => ({ start: [1, 1], size: 4 })) } }), /./,
      'typed strokes stay capped inside the area too');
    h.runtime.currentMove = null;
  } finally { await h.close(); }
});

// Find it for me (find-it.ts) through the studio: the panel's find_it command peeks the painting, locates the part with the
// decision model, finds it with the shapes model (fakes here) and answers found_area; Autopilot adopts a found outline.
function fakeFinder(h, { ready = true } = {}) {
  const shaped = [];
  h.runtime.shapes = { async study() { return { ms: 1, load_ms: 0, peak_mb: 1, provider: 'cpu', studied: true, attempt: 1 }; },
    async shape(_id, prompt) {
      shaped.push(prompt);
      const mask_path = join(h.output, `fake-mask-${shaped.length}.png`);
      await writeFile(mask_path, encodePlane({ width: 48, height: 16, data: new Uint8Array(48 * 16).fill(255) }));
      return { bounds: [0, 0, 48, 16], score: 0.98, mask_path, model: 'fake', revision: 'r', ms: 3, peak_mb: 1, provider: 'cpu', cached: false };
    },
    async forget() {}, async close() {}, async ready() { return ready; }, answer() { return false; }, stop() {} };
  h.runtime.lunaClient = { connected: true, async decide(request) {
    const names = Object.keys(request.questions);
    return { answers: Object.fromEntries(names.map((name, i) => [name, { type: 'noul', noul: i < 12 ? 0.9 : 0.05 }])), model: 'fake-luna' };
  } };
  // The vision model that boxes a part (the grid locator is retired): the top quarter of the view; "the moon" is not there.
  h.runtime.boxReader = async request => ({ text: /moon/.test(request.prompt) ? '{"bbox_2d":null}' : '{"bbox_2d":[0,0,1000,250]}', cost: 0, model: 'fake/vl' });
  const call0 = h.runtime.bridge.call.bind(h.runtime.bridge);
  h.runtime.bridge.call = async (operation, params, ...rest) => {
    if (operation === 'trace_reference') return { sha256: params.sha256, width: 48, height: 64, rgba_base64: Buffer.alloc(48 * 64 * 4).toString('base64') };
    if (operation === 'paint_only_here') { h.calls.push({ operation, params }); return { status: 'ok', bounds: params.bounds }; }
    return call0(operation, params, ...rest);
  };
  return shaped;
}

test('find_it: the outline of a named part on the painting comes back as found_area with its timing, then at once from the cache', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    const shaped = fakeFinder(h);
    const found = await h.runtime.findIt({ request_id: 'r1', part: 'the sky' });
    const event = h.events.filter(e => e.type === 'found_area').at(-1);
    assert.equal(event.request_id, 'r1'); assert.equal(event.error, undefined);
    assert.equal(event.mask_path, found.mask_path);
    assert.ok(event.mask_path.startsWith(join(h.runtime.study.directory, '.shapes', 'found-')));
    assert.deepEqual(event.bounds, [0, 0, 768, 256], 'the view\u2019s top quarter at canvas size');
    assert.match(event.message, /^Found the sky in \d+\.\d s \(locating \d+\.\d s, shapes model \d+\.\d s\): 25% of the canvas\.$/);
    assert.equal(shaped.length, 1, 'one prompt: the box');
    const peek = h.calls.filter(c => c.operation === 'peek').at(-1);
    assert.equal(peek.params.guides, false, 'the painting without guide lines');
    await h.runtime.findIt({ request_id: 'r2', part: 'The sky' });
    assert.match(h.events.filter(e => e.type === 'found_area').at(-1).message, /again at once/);
    assert.equal(shaped.length, 1, 'no model for the same painting');
    await h.runtime.findIt({ request_id: 'r3', points: [[100, 100, 1]] });
    assert.match(h.events.filter(e => e.type === 'found_area').at(-1).error, /Say what to find/, 'by name only: no canvas click');
    assert.equal(shaped.length, 1);
    await h.runtime.findIt({ request_id: 'r4', part: 'the moon' });
    assert.match(h.events.filter(e => e.type === 'found_area').at(-1).error, /I could not see the moon on the painting\. Try another name for it, or select it with the Freehand tool\.$/);
    // The failure is recorded beside the panel's message; the grid of cells is never asked.
    const recorded = []; h.runtime.diagnostics = { record: e => recorded.push(e) };
    let grid = 0; h.runtime.lunaClient = { connected: true, decide: async () => { grid++; return { fallback: 'timeout', elapsed_ms: 4001 }; } };
    await h.runtime.findIt({ request_id: 'r5', part: 'the moon' });
    const failed = recorded.find(e => e.type === 'find_it_failed');
    assert.deepEqual([failed.part, failed.code], ['the moon', 'not_found']);
    assert.match(failed.message, /I could not see the moon/);
    assert.equal(grid, 0, 'no decision model was asked to locate');
  } finally { await h.close(); }
});

test('a proposal is found only when it asks the artist nothing; Autopilot adopts it, protected on the painting through the bridge', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h, { ready: false });
    assert.equal(await h.runtime.proposeArea('the sky'), null, 'the model is not allowed yet: no question from the host');
    h.runtime.shapes.ready = async () => true;
    const proposal = await h.runtime.proposeArea('the sky');
    assert.deepEqual(proposal.bounds, [0, 0, 768, 256]);
    const area = await h.runtime.adoptFoundArea(proposal, 'the sky', 'step-key');
    assert.equal(h.runtime.goal.paint_only_here.name, 'the sky'); assert.equal(h.runtime.goal.paint_only_here.auto, 'step-key');
    assert.match(area.mask_path, /\/\.shapes\/paint-only-[0-9a-f]{24}\.png$/);
    const sent = h.calls.filter(c => c.operation === 'paint_only_here').at(-1);
    assert.deepEqual([sent.params.action, sent.params.mask_path, sent.params.name], ['set', area.mask_path, 'the sky']);
    assert.equal(h.events.filter(e => e.type === 'goal').at(-1).goal.paint_only_here.name, 'the sky', 'the panel shows the chip');
  } finally { await h.close(); }
});

test('a found outline is shown to the decision model before it is proposed: turned away, it is looked for by a tighter name; turned away twice, none is proposed and why is said', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h);
    const locate = h.runtime.lunaClient.decide, checks = [], located = [], recorded = [];
    h.runtime.diagnostics = { record: event => recorded.push(event) };
    let verdicts = [{ is_part: 0.2, only_part: 0.9, all_part: 0.9 }, { is_part: 0.9, only_part: 0.8, all_part: 0.9 }];   // a box-located outline stands or falls on "is it the part"
    const box = h.runtime.boxReader;
    h.runtime.boxReader = async request => { located.push(request.prompt.includes('itself, without what is around it')); return box(request); };
    h.runtime.lunaClient.decide = async request => {
      if (request.purpose !== 'check-area') return locate(request);
      checks.push(request);
      return { answers: Object.fromEntries(Object.entries(verdicts[checks.length - 1]).map(([k, v]) => [k, { type: 'noul', noul: v }])), model: 'fake-luna' };
    };
    const proposal = await h.runtime.proposeArea('the sky');
    assert.ok(proposal, 'the second outline passed');
    assert.equal(checks.length, 2); assert.deepEqual(located, [false, true], 'the second search used the tighter name');
    assert.match(JSON.stringify(checks[0].questions), /only the sky/);
    assert.deepEqual(recorded.filter(e => e.type === 'area_checked').map(e => e.ok), [false, true]);
    // Both turned away: nothing proposed, and the artist is told why.
    checks.length = 0; verdicts = [{ is_part: 0.2, only_part: 0.9, all_part: 0.1 }, { is_part: 0.1, only_part: 0.9, all_part: 0.1 }];
    assert.equal(await h.runtime.proposeArea('the sky'), null);
    assert.match(h.events.filter(e => e.type === 'action').at(-1).message, /I looked for the sky on the painting twice, and the outline found is not the sky each time/);
  } finally { await h.close(); }
});

test('Find it asks the vision model for the part\'s box first: located by the box, the grid of cells not asked', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h);
    const asked = [], cells = [], locate = h.runtime.lunaClient.decide;
    h.runtime.lunaClient.decide = async request => { if (request.purpose === 'find-it') cells.push(request); return locate(request); };
    h.runtime.boxReader = async request => { asked.push(request); return { text: '{"bbox_2d":[0,0,1000,400]}', cost: 0, model: 'fake/vl' }; };
    const found = await h.runtime.findArea({ part: 'the sky' });
    assert.equal(asked.length, 1); assert.match(asked[0].prompt, /"the sky"/);
    assert.equal(found.located, 'box'); assert.equal(found.located_by, 'fake/vl');
    assert.equal(cells.length, 0);
  } finally { await h.close(); }
});

test('the typed locator is asked through the bridge with the artist\'s key, privately: the key is in no recorded event; its box and points locate the part', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h);
    const sent = [], recorded = [], observed = [];
    h.runtime.boxReader = undefined; h.runtime.studyReader = undefined;         // as in Toska: the helper is asked
    h.runtime.diagnostics = { record: event => recorded.push(event) };
    const emit = h.runtime.emit; h.runtime.emit = event => { observed.push(event); emit(event); };
    h.runtime.bridge.locate = async request => { sent.push(request); return { present: true, box: [0, 0, 1000, 400], points: [[500, 200]], mode: 'tool', model: 'local-test/vision-test' }; };
    const found = await h.runtime.findArea({ part: 'the sky' });
    assert.equal(sent.length, 1);
    assert.deepEqual([sent[0].provider, sent[0].model, sent[0].api_key, sent[0].part], ['compatible', 'vision-test', 'test-only', 'the sky']);
    assert.match(sent[0].base_url, /^http:\/\/127\.0\.0\.1:/); assert.ok(sent[0].painting.length > 50);
    assert.equal(found.located, 'box'); assert.equal(found.located_by, 'local-test/vision-test');
    assert.ok(!JSON.stringify([recorded, observed]).includes('test-only'), 'the key is recorded nowhere');
    assert.deepEqual(recorded.filter(e => e.type === 'typed_box').map(e => [e.answered, e.mode, e.points]), [[true, 'tool', 1]]);
    // No answer in time: no box, and no grid fallback: the part is not found.
    h.runtime.typedBox = async () => null; h.runtime.boxReader = null;
    await assert.rejects(h.runtime.findArea({ part: 'the ground' }), e => e.code === 'not_found');
  } finally { await h.close(); }
});

test('find_it is refused without a chat or while a move paints', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    h.runtime.busy = true; h.runtime.goal.status = 'active';
    await h.runtime.findIt({ request_id: 'b', part: 'the sky' });
    assert.match(h.events.filter(e => e.type === 'found_area').at(-1).error, /Wait until the painting stops/);
    h.runtime.busy = false; h.runtime.goal.status = 'move_ready';
    const goal = h.runtime.goal; h.runtime.goal = null;
    await h.runtime.findIt({ request_id: 'c', part: 'the sky' });
    assert.match(h.events.filter(e => e.type === 'found_area').at(-1).error, /Start a chat first/);
    h.runtime.goal = goal;
  } finally { await h.close(); }
});

test('an area Autopilot found is its own: it ends with its step, the run, Stop or a mode switch; the artist\'s area stays', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h);
    const proposal = await h.runtime.proposeArea('the sky');
    const cleared = () => h.calls.filter(c => c.operation === 'paint_only_here' && c.params.action === 'clear').length;
    await h.runtime.adoptFoundArea(proposal, 'the sky');
    assert.equal(h.runtime.goal.paint_only_here.auto, 'run', 'tagged even without a plan step');
    await h.runtime.setMode('autopilot'); await h.runtime.setMode('agent');
    assert.equal(h.runtime.goal.paint_only_here, null, 'a mode switch ends it'); assert.equal(cleared(), 1);
    assert.match(h.events.filter(e => e.type === 'action').at(-1).message, /^Painting everywhere again: Autopilot is off/);
    await h.runtime.adoptFoundArea(proposal, 'the sky', 'step-a');
    h.runtime.mode = 'autopilot'; h.runtime.goal.brief = { steps: [{ title: 'Sky' }] }; h.runtime.planSteps.keyAt = () => 'step-b';
    await h.runtime.autopilotElementArea();
    assert.equal(h.runtime.goal.paint_only_here, null, 'its step is over'); assert.equal(cleared(), 2);
    await h.runtime.adoptFoundArea(proposal, 'the sky', 'step-b');
    h.runtime.stop(); await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(h.runtime.goal.paint_only_here, null, 'Stop ends it'); assert.equal(cleared(), 3);
    h.runtime.mode = 'agent';
    await h.runtime.setPaintOnlyHere(await skyMask(h));
    assert.equal(await h.runtime.clearAutoArea('x'), false, 'the artist\'s own area is never cleared by Autopilot');
    assert.equal(h.runtime.goal.paint_only_here.name, 'the sky');
  } finally { await h.close(); }
});

test('a bridge failure leaves no area and no file: Autopilot paints without an area and says why', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h);
    const proposal = await h.runtime.proposeArea('the sky');
    const call1 = h.runtime.bridge.call;
    h.runtime.bridge.call = async (operation, ...rest) => { if (operation === 'paint_only_here') throw new Error('Open the painting first.'); return call1(operation, ...rest); };
    await assert.rejects(h.runtime.adoptFoundArea(proposal, 'the sky'), /could not be protected on the painting: Open the painting first/);
    assert.equal(h.runtime.goal.paint_only_here ?? null, null);
    const { readdir } = await import('node:fs/promises');
    assert.deepEqual((await readdir(join(h.runtime.study.directory, '.shapes'))).filter(n => n.startsWith('paint-only-')), [], 'its mask copy is removed');
    const { askForArea } = await import('../src/paint-only-here.ts');
    const { selectionHostFor } = await import('../src/tools.mjs');
    h.runtime.mode = 'autopilot';
    const outcome = await askForArea(selectionHostFor(h.runtime), 'the sky');
    assert.equal(outcome.asked, false); assert.equal(outcome.adopted, undefined);
    assert.match(outcome.reply, /without an area/);
    assert.match(h.events.filter(e => e.type === 'action').at(-1).message, /painting the sky without an area \(The found area could not be protected/);
    h.runtime.mode = 'agent';
  } finally { await h.close(); }
});

// Rehearsal finding 4 (Toska, 2026-10-24): with the goal placed by the chat's whole-picture underpainting, a named part is
// found on the goal and mapped onto the canvas through that transfer; an undone underpainting places nothing.
test('Auto-approve on: an outline is used only when the decision model passed it, one found on the goal included; off: it is proposed as before', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h);
    const locate = h.runtime.lunaClient.decide;
    let answers = null;
    h.runtime.lunaClient.decide = async request => request.purpose !== 'check-area' ? locate(request)
      : answers && { answers: Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, { type: 'noul', noul: v }])), model: 'fake-luna' };
    const find = h.runtime.findArea.bind(h.runtime);
    h.runtime.findArea = async request => ({ ...await find(request), found_on: 'goal' });
    const host = selectionHostFor(h.runtime);
    h.runtime.executionSettings = { ...h.runtime.executionSettings, auto_approve: 'off' };
    answers = { is_part: 0.1, only_part: 0.9, all_part: 0.9 };
    assert.equal(host.unattended(), false); assert.ok(await host.propose('the sky'), 'off: shown to the artist, who decides');
    h.runtime.executionSettings = { ...h.runtime.executionSettings, auto_approve: 0 };
    assert.equal(host.unattended(), true, 'Immediately is on');
    assert.equal(await host.propose('the sky'), null, 'the wrong place is turned away');
    answers = { is_part: 0.9, only_part: 0.9, all_part: 0.05 };
    assert.equal(await host.propose('the sky'), null, 'an outline that misses most of the part would cut the painting off');
    answers = null;
    assert.equal(await host.propose('the sky'), null, 'no verdict is no area');
    answers = { is_part: 0.9, only_part: 0.9, all_part: 0.9 };
    assert.ok(await host.propose('the sky'));
  } finally { await h.close(); }
});

test('find_it on a chat whose underpainting placed the goal: found on the goal, through the transfer placement', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h);
    const traced = [];
    const call1 = h.runtime.bridge.call.bind(h.runtime.bridge);
    h.runtime.bridge.call = async (operation, params, ...rest) => { if (operation === 'trace_reference') traced.push(params.sha256); return call1(operation, params, ...rest); };
    const goal = h.runtime.study.references.find(r => r.role === 'reference');
    Object.assign(goal, { width: 384, height: 512 });
    await writeFile(goal.path, encodeRgba({ width: 48, height: 64, data: new Uint8Array(48 * 64 * 4).fill(255) }));   // the goal, at its view's size
    const recorded = []; h.runtime.diagnostics = { record: e => recorded.push(e) };
    const folder = join(h.runtime.study.directory, 'reference-paintings'); await mkdir(folder, { recursive: true });
    const job = { id: 'a'.repeat(32), recipe: { reference_id: goal.id, source: [0, 0, 384, 512], target: [0, 0, 768, 1024] }, canvas: { width: 768, height: 1024 }, completed: 5000, status: 'complete' };
    await writeFile(join(folder, job.id + '.json'), JSON.stringify(job));
    assert.deepEqual(await h.runtime.placedGoal(), { path: goal.path, width: 384, height: 512, placement: { source: [0, 0, 384, 512], target: [0, 0, 768, 1024] } });
    await h.runtime.findIt({ request_id: 'g1', part: 'the sky' });
    const event = h.events.filter(e => e.type === 'found_area').at(-1);
    assert.equal(event.error, undefined); assert.equal(event.found_on, 'goal');
    assert.deepEqual(recorded.find(e => e.type === 'find_it').looked_at, [48, 64], 'the goal is segmented, not the canvas view');
    assert.deepEqual(traced, [], 'read in the companion, not by Krita');
    assert.deepEqual(event.bounds, [0, 0, 768, 256]);
    h.runtime.goal.reference_jobs = { [job.id]: [1] }; h.runtime.goal.moves = [{ number: 1, status: 'undone' }];
    assert.equal(await h.runtime.placedGoal(), null, 'an undone underpainting places nothing: the canvas again');
  } finally { await h.close(); }
});

// LIVE rehearsal 2 (Toska, 2026-10-24): with a goal sharpened 4x (5792 x 4344, 38 MB) Find it decoded it on Krita's GUI
// thread (trace_reference, 4.7 s) and sent the decision model a 9.7 MB grid picture, which got no answer. A large goal is
// looked at as a bounded copy made in the companion, and a sharpened one as the picture it was.
test('a small part is found close up: on the painting in Krita\'s own detail, on a placed goal by its crop, both at the right place', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h);
    // The whole picture: a tenth of it a side. Close up: the middle of the window.
    const asked = [];
    h.runtime.boxReader = async request => { const { width, height } = request.images[0].picture ?? {}; asked.push([width, height]); return { text: asked.length % 2 ? '{"bbox_2d":[400,400,500,500]}' : '{"bbox_2d":[250,250,750,750]}', cost: 0, model: 'fake/vl' }; };
    h.runtime.shapes.shape = async () => { throw Object.assign(new Error('No shape was found there.'), { code: 'empty' }); };   // the box itself is the area
    const recorded = []; h.runtime.diagnostics = { record: event => recorded.push(event) };
    h.runtime.decodeImage = async () => ({ width: 300, height: 300, data: new Uint8Array(300 * 300 * 4).fill(200) });   // the window as Krita renders it
    const regions = [], call1 = h.runtime.bridge.call.bind(h.runtime.bridge), checks = [];
    h.runtime.bridge.call = async (operation, params, ...rest) => { if (operation === 'peek' && params.region) regions.push(params.region); return call1(operation, params, ...rest); };
    const decide = h.runtime.lunaClient.decide;
    h.runtime.lunaClient.decide = async request => { if (request.purpose === 'check-area') checks.push(request); return decide(request); };
    const near = (bounds, [x, y, w, height]) => [[bounds[0] + bounds[2] / 2, x + w / 2], [bounds[1] + bounds[3] / 2, y + height / 2]].forEach(([got, want]) => assert.ok(Math.abs(got - want) <= 12, `${bounds}`));
    const canvas = await h.runtime.proposeArea('the lamp');
    assert.deepEqual(recorded.filter(e => e.type === 'find_it_close_up_failed'), []);
    assert.equal(asked.length, 2); assert.equal(regions.length, 1, 'Krita renders the window itself');
    const [x, y, w, height] = regions[0];
    assert.ok(w < 400 && x > 100, `${regions[0]}`);
    near(canvas.bounds, [x + w / 4, y + height / 4, w / 2, height / 2]);
    assert.equal(canvas.found_on, 'canvas'); assert.equal(checks.length, 1, 'and it is checked');

    const goal = h.runtime.study.references.find(r => r.role === 'reference');
    Object.assign(goal, { width: 384, height: 512 });
    await writeFile(goal.path, encodeRgba({ width: 384, height: 512, data: new Uint8Array(384 * 512 * 4).fill(255) }));
    const folder = join(h.runtime.study.directory, 'reference-paintings'); await mkdir(folder, { recursive: true });
    const job = { id: 'a'.repeat(32), recipe: { reference_id: goal.id, source: [0, 0, 384, 512], target: [0, 0, 768, 1024] }, canvas: { width: 768, height: 1024 }, completed: 5000, status: 'complete' };
    await writeFile(join(folder, job.id + '.json'), JSON.stringify(job));
    regions.length = 0;
    const placed = await h.runtime.findArea({ part: 'the lamp' });
    assert.equal(placed.found_on, 'goal'); assert.deepEqual(regions, [], 'the goal\'s own crop, not Krita\'s');
    near(placed.bounds, [307, 410, 77, 102]);
    assert.ok(await h.runtime.checkFoundArea('the lamp', placed, null), 'judged on the close-up');
  } finally { await h.close(); }
});

test('find_it on a large placed goal: a bounded copy made in the companion, never decoded by Krita; a sharpened one as it was', { timeout: 30000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    fakeFinder(h);
    // The shapes model's answer here: the top quarter of whatever picture it studied.
    let studied = [0, 0];
    Object.assign(h.runtime.shapes, { async study(_id, _data, width, height) { studied = [width, height]; return { ms: 1, load_ms: 0, peak_mb: 1, provider: 'cpu', studied: true, attempt: 1 }; },
      async shape() {
        const mask_path = join(h.output, 'fake-quarter.png');
        await writeFile(mask_path, encodePlane({ width: 48, height: 16, data: new Uint8Array(48 * 16).fill(255) }));
        return { bounds: [0, 0, studied[0], Math.round(studied[1] / 4)], score: 0.98, mask_path, model: 'fake', revision: 'r', ms: 3, peak_mb: 1, provider: 'cpu', cached: false };
      } });
    const traced = [];
    const call1 = h.runtime.bridge.call.bind(h.runtime.bridge);
    h.runtime.bridge.call = async (operation, params, ...rest) => { if (operation === 'trace_reference') traced.push(params.sha256); return call1(operation, params, ...rest); };
    // A goal of 2400 x 3200 (7.7 million pixels): the sky is its top quarter, white; below it, black.
    const W = 2400, H = 3200, rgba = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgba.set(y < H / 4 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * W + x) * 4);
    const goal = h.runtime.study.references.find(r => r.role === 'reference');
    const big = join(h.runtime.study.directory, 'goal-large.png'); await writeFile(big, encodeRgba({ width: W, height: H, data: rgba }));
    Object.assign(goal, { path: big, width: W, height: H });
    const folder = join(h.runtime.study.directory, 'reference-paintings'); await mkdir(folder, { recursive: true });
    const job = { id: 'b'.repeat(32), recipe: { reference_id: goal.id, source: [0, 0, W, H], target: [0, 0, 768, 1024] }, canvas: { width: 768, height: 1024 }, completed: 5000, status: 'complete' };
    await writeFile(join(folder, job.id + '.json'), JSON.stringify(job));
    const recorded = []; h.runtime.diagnostics = { record: e => recorded.push(e) };
    await h.runtime.findIt({ request_id: 'g1', part: 'the sky' });
    const event = h.events.filter(e => e.type === 'found_area').at(-1);
    assert.equal(event.error, undefined); assert.equal(event.found_on, 'goal');
    assert.deepEqual(traced, [], 'Krita decoded nothing');
    const seen = recorded.find(e => e.type === 'find_it').looked_at;
    assert.ok(seen[0] * seen[1] <= 2_000_000 && seen[0] * seen[1] > 1_500_000, 'looked at a bounded copy: ' + seen);
    assert.deepEqual(event.bounds, [0, 0, 768, 256], 'mapped through the placement as before');
    // Sharpened: the picture it was (here 600 x 800, already small) is looked at, not the sharpened file.
    const before = join(h.runtime.study.directory, 'goal-before.png'), small = new Uint8Array(600 * 800 * 4);
    for (let y = 0; y < 800; y++) for (let x = 0; x < 600; x++) small.set(y < 200 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * 600 + x) * 4);
    await writeFile(before, encodeRgba({ width: 600, height: 800, data: small }));
    goal.sharpened = { from: { path: before, width: 600, height: 800, sha256: 'old' }, model: 'm', revision: 'r', scale: 4, full: big, at: 'x' };
    await h.runtime.findIt({ request_id: 'g2', part: 'the sea' });
    assert.deepEqual(recorded.filter(e => e.type === 'find_it').at(-1).looked_at, [600, 800]);
    assert.deepEqual(traced, []);
  } finally { await h.close(); }
});
