// The unified local-crop asset edit in a chat (studio-asset-edit.ts over local-asset-edit.ts; spec 2026-12-07 4.1): the three
// entry points (the painter's paint_with_asset, the panel's Repaint from this, the typed /canvas-edit-ref), the viewer's
// answers, the Hybrid Crisp move landing in move_ready, Keep leaving its layers, Undo putting an earlier element back, and
// Luna's checks told the artist's requested change. A local model server, a fake bridge, a fake Codex image backend and
// fake Stage 4 passes (no network, no Krita), as canvas-reference-studio.test.mjs.
import { recordingTracing } from './fake-langfuse.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { StudioRuntime } from '../src/studio.mjs';
import { encodeRgba } from '../src/shapes/png.ts';
import { decodeRgba } from '../src/png-rgba.ts';
import { localPassRunners } from '../src/tools.mjs';
import { registerElement, restoreElementsForMove, matchingElement } from '../src/element-registry.ts';
import { aspectSize, paintWithAssetTools, saysSelection } from '../src/studio-asset-edit.ts';
import { elementStepIndex } from '../src/folder-study.ts';

const call = (name, args) => ({ tool_calls: [{ index: 0, id: 'call-' + Math.random().toString(36).slice(2), type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
function picture(w, h, patch) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, white = patch && x >= patch[0] && y >= patch[1] && x < patch[0] + patch[2] && y < patch[1] + patch[3];
    data.set(white ? [250, 250, 250, 255] : [40 + Math.round(120 * x / w), 60 + Math.round(80 * y / h), 120, 255], i);
  }
  return encodeRgba({ width: w, height: h, data });
}
const VIEW = picture(200, 150);
const claims = Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-1' } })).toString('base64url');

async function harness(respond) {
  const output = await mkdtemp(join(tmpdir(), 'local-asset-edit-studio-'));
  const requests = [], calls = [], events = [], images = [];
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
  let observation, painted = 0;
  const bridge = { async call(operation, params) {
    calls.push({ operation, params });
    if (operation === 'context') return { document_id: 'doc', active_document_id: 'doc', name: 'Untitled', filename: '', width: 800, height: 600, modified: true, revision: 'revision-0' };
    if (['begin', 'peek'].includes(operation)) {
      // A region: the canvas over it at view size (a quarter), as the plugin's observe region answers.
      const region = params.region, path = join(params.output_dir, region ? `crop-${region.join('-')}.png` : 'view.png');
      await writeFile(path, region ? picture(Math.max(2, Math.round(region[2] / 4)), Math.max(2, Math.round(region[3] / 4))) : VIEW);
      const seen = { status: 'ok', document_id: 'doc', name: 'Untitled', filename: '', modified: true, width: 800, height: 600, image_path: path, layers: [], revision: 'revision-0', painted_share: 0.8, content_id: 'content-0', captured_at: new Date().toISOString(),
        ...(operation === 'begin' ? { checkpoint: params.painting_path ?? join(params.output_dir, 'painting.kra') } : {}) };
      if (operation === 'begin') await writeFile(seen.checkpoint, 'test painting');
      if (region) return { ...seen, region };
      observation = seen;
    }
    if (operation === 'decode_reference') {
      const own = decodeRgba(Buffer.from(params.image_base64, 'base64'), undefined, { ignoreColour: true });
      return { width: own.width, height: own.height, rgba_base64: Buffer.from(own.data).toString('base64'), sha256: params.sha256 };
    }
    if (operation === 'paint_pass') { painted++; return { status: 'ok', revision: 'revision-p' + painted, layer_id: params.continue_layer_id ?? 'transfer-layer-' + painted, group_id: 'move-group' }; }
    if (['paint_only_here', 'begin_move'].includes(operation)) return { status: 'ok' };
    if (operation === 'end_move') return { status: 'ok', closed: true };
    return operation === 'end' ? { status: 'ok' } : observation;
  } };
  const capabilities = { async initialize() {}, status() { return { status: 'verified', route_verified: true, images_supported: true, tools_supported: true }; }, async verify() { return { route_verified: true, cached: true }; }, async invalidate() {} };
  const runtime = new StudioRuntime({ defaultPlanner: null, sharpenModel: { download: async () => { throw new Error('No model downloads in tests.'); }, service: { upscale: async () => { throw new Error('No sharpening in tests.'); } } },
    root: output, config: { output }, models, bridge, capabilities, tracing: recordingTracing(), emit: e => events.push(e) });
  // The image backend: Codex, faked. It answers with a picture that has a white patch in its middle (the change).
  runtime.codexKey = async () => 'eyJhbGciOiJub25lIn0.' + claims + '.sig';
  runtime.imageFetch = async (url, options) => {
    images.push({ url, body: JSON.parse(options.body) });
    const sse = 'data: ' + JSON.stringify({ type: 'response.output_item.done', item: { type: 'image_generation_call', result: picture(160, 120, [50, 35, 60, 50]).toString('base64') } }) + '\n';
    return { ok: true, status: 200, text: async () => sse };
  };
  // Stage 4's three passes, recorded in order with the bridge's calls (the real ones are tested in their own modules).
  const passes = [];
  runtime.assetPasses = () => ({
    transfer: async (id, recipe, budget) => { passes.push({ pass: 'transfer', recipe, budget }); calls.push({ operation: 'pass:transfer' }); return { details: { layer_id: 'layer-base' } }; },
    finish: async (id, args, insideShape) => { passes.push({ pass: 'finish', args, insideShape }); calls.push({ operation: 'pass:finish' }); return { details: { layer_id: 'layer-finish' } }; },
    accents: async (id, args) => { passes.push({ pass: 'accents', args }); calls.push({ operation: 'pass:accents' }); return { details: { layer_id: 'layer-accents', accents: { painted: 12 } } }; },
  });
  return { runtime, requests, calls, events, images, passes, output,
    async close() { if (runtime.busy) runtime.stop(); await runtime.writeQueue; await runtime.end().catch(() => {}); runtime.dispose(); server.closeAllConnections(); await new Promise(r => server.close(r)); await rm(output, { recursive: true, force: true }); } };
}
async function agentChat(respond, { aiImages = 3 } = {}) {
  const painted = [];
  const h = await harness(req => {
    if (!req.tools?.some(t => t.function.name === 'paint_batch')) return { content: 'Hello.' };
    painted.push(req);
    return respond(req, painted.length);
  });
  const goal = join(h.output, 'final_goal.png'); await writeFile(goal, VIEW);
  await h.runtime.start({ provider: 'local-test', model: 'vision-test', chat_mode: 'ask', prompt: 'Hello', mode: 'copy', references: [{ path: goal, purpose: 'general' }] });
  await h.runtime.setExecutionSettings({ move_size: 'quick' }); await h.runtime.setMode('agent');
  await h.runtime.setLimits({ minutes: 0, passes: 0, ai_images: aiImages });
  return { h, painted };
}
/** A picture attached to the chat as the panel's folder attaches one (role asset, source folder). */
async function attach(h, id, name, extra = {}) {
  const path = join(h.runtime.study.directory, id + '.png'); await writeFile(path, picture(64, 48));
  const record = { id, path, source_path: path, role: 'asset', purpose: 'general', name, mimeType: 'image/png', width: 64, height: 48, ...extra };
  h.runtime.study.references.push(record);
  return record;
}
const regions = h => h.events.filter(e => e.type === 'asset_edit_region');
const previews = h => h.events.filter(e => e.type === 'asset_edit_preview');
const toolTexts = req => req.messages.filter(m => m.role === 'tool').map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n');

test('Entry A: an unrelated message goes to the painter as usual; paint_with_asset opens the region viewer with the Finder\'s box', { timeout: 60000 }, async () => {
  const { h, painted } = await agentChat((req, n) => {
    const said = JSON.stringify(req.messages);
    if (/put this convertible here/.test(said) && !/region viewer is open/.test(toolTexts(req)))
      return call('paint_with_asset', { reference_ids: ['ref-car'], part: 'Vintage convertible', instruction: 'put this convertible here' });
    return { content: 'Done.' };
  });
  try {
    await attach(h, 'ref-car', '05-vintage-convertible.png');
    h.runtime.locateOnCanvas = async part => (part === 'Vintage convertible' ? [300, 200, 200, 150] : null);
    await h.runtime.prompt('soften road shadows');
    assert.equal(painted.length, 1, 'the painter read the unrelated message');
    assert.match(JSON.stringify(painted[0].messages), /soften road shadows/);
    assert.ok(painted[0].tools.some(t => t.function.name === 'paint_with_asset'), 'offered in an Agent move of a chat with pictures');
    assert.equal(regions(h).length, 0, 'never hijacked: no viewer for an unrelated message');

    await h.runtime.prompt('put this convertible here');
    const [region] = regions(h);
    assert.ok(region, 'the region viewer opened');
    assert.deepEqual(region.box, [300, 200, 200, 150], 'the Finder\'s box, proposed');
    assert.equal(region.box_source, 'finder');
    assert.equal(region.entry, 'chat');
    assert.deepEqual(region.selectedAssetIds, ['ref-car']);
    assert.ok(region.assets.some(a => a.id === 'ref-car' && a.attached));
    assert.ok(region.canvas_path && existsSync(region.canvas_path), 'the canvas the viewer shows');
    assert.equal(h.images.length, 0, 'no picture before the artist confirms the area');
    assert.equal(painted.length, 2, 'the turn ended with the viewer open');
    const result = JSON.stringify(h.runtime.session.messages.filter(m => m.role === 'toolResult'));
    assert.match(result, /region viewer is open for Vintage convertible, with a proposed box.*Stop here/);
    assert.equal(h.runtime.goal.moves.at(-1).status, 'empty', 'the move painted nothing itself');
    assert.match(h.events.findLast(e => e.type === 'status').message, /Check the area for Vintage convertible in the viewer/);
  } finally { await h.close(); }
});

test('Auto-approve on: the found box is used without asking where, and the preview still waits', { timeout: 60000 }, async () => {
  const { h } = await agentChat((req) => /repaint the/.test(JSON.stringify(req.messages.at(-1))) && !toolTexts(req)
    ? call('paint_with_asset', { reference_ids: ['ref-car'], part: 'Vintage convertible', instruction: 'repaint the car' }) : { content: 'Done.' });
  try {
    await attach(h, 'ref-car', '05-vintage-convertible.png');
    h.runtime.executionSettings = { ...h.runtime.executionSettings, auto_approve: 10 };
    h.runtime.goal && (h.runtime.goal.limits = { ...h.runtime.goal.limits, ai_images: 4 });
    const start = (part) => h.runtime.assetEdits.start({ part, instruction: 'put it here', assetIds: ['ref-car'], entry: 'chat' });
    h.runtime.locateOnCanvas = async part => (part === 'Vintage convertible' ? [300, 200, 200, 150] : null);
    const state = await start('Vintage convertible');
    assert.equal(state.stage, 'preview'); assert.deepEqual(state.roughBox, [300, 200, 200, 150]);
    assert.equal(h.images.length, 1); assert.equal(previews(h).length, 1, 'the picture is shown before it is painted');
    await assert.rejects(start('the lighthouse'), /choose where it goes/, 'nothing found: the painter says where');
    assert.equal(h.images.length, 1, 'no image spent on a guess');
  } finally { await h.close(); }
});

test('Auto-approve on: something new goes where the painter places it, and a part that is not found is asked of the painter, never the artist', { timeout: 60000 }, async () => {
  let place = null;
  const { h } = await agentChat((req) => {
    if (!/add the car/.test(JSON.stringify(req.messages))) return { content: 'Done.' };
    const said = toolTexts(req);
    if (!said) return call('paint_with_asset', { reference_ids: ['ref-car'], part: 'by the kerb', subject: 'Red car', instruction: 'add the car' });
    if (/choose where it goes/.test(said) && !/is open/.test(said)) { place = [500, 300, 900, 200]; return call('paint_with_asset', { reference_ids: ['ref-car'], part: 'by the kerb', subject: 'Red car', instruction: 'add the car', place }); }
    return { content: 'Done.' };
  });
  try {
    await attach(h, 'ref-car', '05-vintage-convertible.png');
    h.runtime.executionSettings = { ...h.runtime.executionSettings, auto_approve: 10 };
    h.runtime.goal && (h.runtime.goal.limits = { ...h.runtime.goal.limits, ai_images: 4 });
    h.runtime.locateOnCanvas = async () => null;
    await h.runtime.prompt('add the car');
    assert.ok(place, 'the painter was told to choose the place');
    assert.equal(regions(h).filter(r => !r.box).length, 0, 'the artist is never asked to drag a box');
    assert.equal(previews(h).length, 1); assert.deepEqual(previews(h)[0].box, [500, 300, 300, 200], 'kept on the canvas');
    assert.equal(h.images.length, 1);
    // A place wins over a Finder that takes something else for it; one off the canvas is refused.
    h.runtime.locateOnCanvas = async () => [0, 0, 50, 50];
    const start = place => h.runtime.assetEdits.start({ part: 'a lamp', instruction: 'add it', assetIds: ['ref-car'], entry: 'chat', place });
    assert.deepEqual((await start([100, 100, 80, 200])).roughBox, [100, 100, 80, 200]);
    await assert.rejects(start([5000, 5000, 80, 200]), /outside the canvas/);
    h.runtime.executionSettings = { ...h.runtime.executionSettings, auto_approve: false };
    const asked = await start([100, 100, 80, 200]);
    assert.equal(asked.stage, 'region', 'without Auto-approve the place is only proposed'); assert.deepEqual(asked.roughBox, [100, 100, 80, 200]);
    assert.equal(regions(h).at(-1).box_source, 'painter');
  } finally { await h.close(); }
});

test('Entry A respects the chat\'s mode: Ask and Plan only talk', async () => {
  let started = 0;
  const host = mode => ({ mode: () => mode, reference: id => (id === 'ref-car' ? { id, path: '/x.png', width: 4, height: 4, name: 'car' } : null),
    start: async () => { started++; return { id: 'e1', stage: 'region', roughBox: null, request: {} }; }, yieldTurn: () => {} });
  const args = { reference_ids: ['ref-car'], part: 'the car', instruction: 'put this convertible here' };
  for (const mode of ['ask', 'plan']) await assert.rejects(paintWithAssetTools(host(mode))[0].execute('1', args), /disabled in Ask and Plan/);
  assert.equal(started, 0);
  await assert.rejects(paintWithAssetTools(host('agent'))[0].execute('1', { ...args, reference_ids: ['nope'] }), /Unknown picture nope/);
  const ok = await paintWithAssetTools(host('agent'))[0].execute('1', args);
  assert.match(ok.content[0].text, /no box was found, so the artist drags one/);
});

test('Entry B: Repaint from this starts the edit for that element, its registered bounds as the box, tied to its plan step', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', '05-vintage-convertible.png', { source: 'folder', folder_name: '05-vintage-convertible.png' });
    h.runtime.study.elements = registerElement([], { name: 'Vintage convertible', group_id: 'g1', layer_ids: ['l1'], bounds: [100, 120, 240, 160], move: 1 });
    h.runtime.goal.brief = { title: 'x', objective: 'x', requirements: [], freedom: [], completion: [], steps: [{ title: 'Underpainting' }, { title: 'Vintage convertible', scope: '05-vintage-convertible.png' }] };
    let finder = 0; h.runtime.locateOnCanvas = async () => { finder++; return null; };
    await h.runtime.assetEditCommand({ type: 'repaint_from_element', reference_id: 'ref-car', part: 'Vintage convertible' });
    const [region] = regions(h);
    assert.equal(region.entry, 'folder');
    assert.deepEqual(region.box, [100, 120, 240, 160], 'zero re-detection: the registry\'s bounds');
    assert.equal(region.box_source, 'element'); assert.equal(finder, 0);
    assert.deepEqual(region.selectedAssetIds, ['ref-car']);
    assert.equal(h.runtime.busy, false, 'the chat is free again while the viewer waits');
    assert.equal(elementStepIndex(h.runtime.goal.brief.steps, '05-vintage-convertible.png'), 1);
    await assert.rejects(h.runtime.assetEditCommand({ type: 'repaint_from_element', reference_id: 'nope' }), /not attached/);
  } finally { await h.close(); }
});

test('Entry C (review focus #3): /canvas-edit-ref with 12 folder pictures selects none of them; one attached with the message starts selected', { timeout: 60000 }, async () => {
  const { h, painted } = await agentChat(() => ({ content: 'Done.' }));
  try {
    for (let i = 1; i <= 12; i++) await attach(h, `folder-${i}`, `${String(i).padStart(2, '0')}-element.png`, { source: 'folder', folder_name: `${i}.png` });
    await h.runtime.prompt('/canvas-edit-ref more snow');
    const [region] = regions(h);
    assert.ok(region, 'the region viewer');
    assert.deepEqual(region.selectedAssetIds, [], 'no persistent picture goes with a text-only edit');
    assert.equal(region.assets.length, 12, 'the 12 offered as chips');
    assert.ok(region.assets.every(a => !a.attached));
    assert.equal(region.entry, 'command'); assert.equal(region.instruction, 'more snow'); assert.equal(region.box, null);
    assert.equal(painted.length, 0, 'the painter never read the command'); assert.equal(h.images.length, 0);
    assert.ok(h.runtime.goal.messages.some(m => m.role === 'user' && m.text === '/canvas-edit-ref more snow'), 'the transcript keeps what was typed');

    const car = join(h.output, 'car.png'); await writeFile(car, picture(64, 48));
    await h.runtime.prompt('/canvas-edit-ref add this car', { references: [{ path: car, role: 'asset' }] });
    const second = regions(h).at(-1), carId = h.runtime.study.references.find(r => r.source_path === car).id;
    assert.deepEqual(second.selectedAssetIds, [carId], 'only the picture attached with this message');
    assert.equal(second.assets.length, 13);

    // A chip the artist opted in goes with Generate preview.
    await h.runtime.assetEditCommand({ type: 'asset_edit_generate', id: region.id, box: [200, 150, 200, 150], asset_ids: ['folder-3'] });
    assert.equal(h.images.length, 1);
    assert.equal(h.images[0].body.input[0].content.filter(c => c.type === 'input_image').length, 2, 'the canvas crop and the one opted-in picture');
    assert.match(h.images[0].body.input[0].content[0].text, /image 2: "03-element.png"/);
  } finally { await h.close(); }
});

test('AI images off: the one-click card first (no picture made); Enable continues the same edit to the viewer', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }), { aiImages: 0 });
  try {
    await h.runtime.prompt('/canvas-edit-ref more snow');
    const card = h.events.find(e => e.type === 'asset_edit_allowance');
    assert.ok(card); assert.equal(card.action, 'enable_ai_images'); assert.deepEqual(card.options, ['Enable AI images for this chat', 'Not now']);
    assert.equal(regions(h).length, 0); assert.equal(h.images.length, 0);
    await h.runtime.assetEditCommand({ type: 'enable_ai_images', id: card.id });
    assert.equal(h.runtime.goal.limits.ai_images, 5, 'a few AI images for this chat, each still the artist\'s click');
    assert.equal(regions(h).at(-1).id, card.id, 'the same edit goes on to Stage 1');
    assert.equal(h.images.length, 0);
  } finally { await h.close(); }
});

test('with a selection, a failed picture opens the region viewer on that box with the reason, never a raw error', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    h.runtime.imageFetch = async () => ({ ok: false, status: 500, text: async () => 'server down' });
    h.runtime.goal.paint_only_here = { name: 'the car', bounds: [100, 100, 200, 150], mask_path: '/nowhere.png' };   // the artist's own area
    await h.runtime.prompt('/canvas-edit-ref more snow inside my selection');
    const [region] = regions(h);
    assert.deepEqual(region.box, [100, 100, 200, 150]); assert.equal(region.box_source, 'selection');
    assert.match(region.error, /could not be made.*nothing was painted/);
    assert.ok(h.events.some(e => e.type === 'asset_edit_failed' && e.id === region.id));
  } finally { await h.close(); }
});

test('Stage 4: Paint it lands one move in move_ready; Keep leaves its layers, ticks the folder step and keeps the element', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', '05-vintage-convertible.png', { source: 'folder', folder_name: '05-vintage-convertible.png' });
    h.runtime.goal.brief = { title: 'x', objective: 'x', requirements: [], freedom: [], completion: [], steps: [{ title: 'Vintage convertible', scope: '05-vintage-convertible.png' }] };
    h.runtime.locateOnCanvas = async () => [300, 200, 200, 150];
    await h.runtime.assetEditCommand({ type: 'repaint_from_element', reference_id: 'ref-car', part: 'Vintage convertible' });
    const id = regions(h)[0].id;
    await h.runtime.assetEditCommand({ type: 'asset_edit_generate', id, box: [300, 200, 200, 150] });
    const [preview] = previews(h);
    assert.ok(preview, 'the preview'); assert.equal(h.runtime.goal.ai_images_used, 1, 'the picture counts');
    assert.match(preview.mask_path, /[\\/]\.shapes[\\/]paint-only-[0-9a-f]{24}\.png$/, 'named as Paint only here and read_shape accept');
    assert.ok(existsSync(preview.before_path) && existsSync(preview.after_path));
    assert.deepEqual(preview.crop, [260, 160, 280, 230], 'the box grown by 20% of its longer side');
    const kept = h.runtime.study.references.find(r => r.id.startsWith('asset-edit-'));
    assert.ok(Math.abs(kept.width / kept.height - 280 / 230) < 0.02, 'the picture has the crop\'s proportions');
    // The mask toggle answers with a new preview, no new picture.
    await h.runtime.assetEditCommand({ type: 'asset_edit_mask', id, mode: 'whole_box' });
    assert.equal(previews(h).at(-1).mask_mode, 'whole_box'); assert.equal(h.images.length, 1);

    await h.runtime.assetEditCommand({ type: 'asset_edit_paint', id, mask_mode: 'auto_diff' });
    const move = h.runtime.goal.moves.at(-1);
    assert.equal(move.status, 'ready'); assert.equal(h.runtime.goal.status, 'move_ready');
    assert.equal(move.kind, 'asset_edit'); assert.equal(move.preserve_layers, true); assert.equal(move.step, 0, 'the element\'s step');
    assert.equal(move.intent, 'Repaint Vintage convertible from 05-vintage-convertible.png.');
    const order = h.calls.map(c => c.operation === 'paint_only_here' ? 'area:' + c.params.action : c.operation).filter(o => /^(area:|begin_move|end_move|pass:)/.test(o));
    assert.deepEqual(order, ['area:set', 'begin_move', 'pass:transfer', 'pass:finish', 'pass:finish', 'pass:accents', 'end_move', 'area:clear'], 'one Krita move holds every pass');
    assert.deepEqual(h.passes.filter(p => p.pass === 'finish').map(p => p.args.detail), ['fine', 'crisp']);
    assert.equal(h.passes[0].recipe.preset, 'b) Basic-1'); assert.deepEqual(h.passes[0].recipe.target, [260, 160, 280, 230]);
    assert.equal(h.passes[1].args.detail, 'fine'); assert.equal(h.passes[1].insideShape.mask_path.includes('.shapes'), true);
    assert.equal(h.passes[3].args.count, 400);
    const element = h.runtime.study.elements.find(e => e.name === 'Vintage convertible');
    assert.ok(element); assert.equal(element.move, move.number); assert.equal(element.fitted_id, kept.id); assert.equal(element.asset_name, '05-vintage-convertible.png');
    assert.deepEqual(element.source_ids, [kept.id, 'ref-car']);
    assert.deepEqual([...new Set(element.layer_ids)], ['layer-base', 'layer-finish', 'layer-accents']);
    assert.ok(h.events.some(e => e.type === 'asset_edit_closed' && e.id === id && e.reason === 'painted'));

    h.runtime.study.folder = { root: h.output };
    const ticked = []; h.runtime.tickFolderStep = async m => { ticked.push(m.number); return 1; };
    h.runtime.hideGuides = async () => {};
    await h.runtime.moveAction({ action: 'keep', move: move.number });
    assert.ok(!h.calls.some(c => c.operation === 'merge_passes'), 'Keep never flattens the edit\'s layers');
    assert.ok(h.calls.some(c => c.operation === 'tidy_kept' && c.params.stage_id === 'move-' + move.number), 'its rejected or replaced passes are still tidied');
    assert.equal(h.calls.find(c => c.operation === 'tidy_kept' && c.params.stage_id === 'move-' + move.number).params.element, 'Vintage convertible');
    assert.deepEqual(ticked, [move.number], 'the folder step is ticked');
    assert.ok(h.runtime.study.elements.some(e => e.name === 'Vintage convertible' && e.move === move.number), 'the element stays registered');
  } finally { await h.close(); }
});

test('Undo of a repaint drops its element, and puts back the element an earlier move painted (it is still on the canvas)', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', '05-vintage-convertible.png');
    h.runtime.goal.moves = [{ number: 1, status: 'kept', request: 'the car, first painted' }];
    h.runtime.study.elements = registerElement([], { name: 'Vintage convertible', group_id: 'g-old', layer_ids: ['old'], bounds: [300, 200, 200, 150], move: 1, fitted_id: null, asset_name: null });
    await h.runtime.assetEditCommand({ type: 'repaint_from_element', reference_id: 'ref-car', part: 'Vintage convertible' });
    const id = regions(h)[0].id;
    await h.runtime.assetEditCommand({ type: 'asset_edit_generate', id });
    await h.runtime.assetEditCommand({ type: 'asset_edit_paint', id });
    const move = h.runtime.goal.moves.at(-1);
    assert.equal(h.runtime.study.elements[0].move, move.number, 'the repaint replaced the record');
    const rejected = []; h.runtime.reviewPass = async command => { rejected.push(command.pass_id); };
    let prompted = 0; h.runtime.prompt = async () => { prompted++; };
    await h.runtime.moveAction({ action: 'undo', move: move.number });
    assert.deepEqual(rejected, ['stage:move-' + move.number], 'the whole move undone');
    assert.equal(move.status, 'undone'); assert.equal(prompted, 0, 'an undone edit is not painted another way');
    assert.equal(h.runtime.study.elements.length, 1);
    assert.deepEqual([h.runtime.study.elements[0].move, h.runtime.study.elements[0].group_id], [1, 'g-old'], 'the earlier element is back as it was');
  } finally { await h.close(); }
});

test('restoreElementsForMove and matchingElement (element-registry.ts)', () => {
  const first = registerElement([], { name: 'The tower', group_id: 'g1', layer_ids: ['a'], bounds: [0, 0, 5, 5], move: 1 });
  const previous = matchingElement(first, 'tower');
  assert.equal(previous.group_id, 'g1');
  const both = registerElement(registerElement(first, { name: 'tower', group_id: 'g2', layer_ids: ['b'], bounds: [0, 0, 6, 6], move: 2 }),
    { name: 'the bridge', group_id: 'g3', layer_ids: ['c'], bounds: [1, 1, 2, 2], move: 2 });
  const undone = restoreElementsForMove(both, 2, [previous, null]);
  assert.deepEqual(undone.map(e => [e.name, e.move, e.group_id]), [['The tower', 1, 'g1']]);
  assert.deepEqual(restoreElementsForMove(both, 2), [], 'nothing replaced: the move\'s elements just go');
  assert.equal(matchingElement(undefined, 'x'), null);
});

test('Use as the new goal that fails to paint says /original-goal restores the goal', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', 'car.png');
    await h.runtime.prompt('/canvas-edit-ref add the car', { references: [] });
    const id = regions(h)[0].id;
    await h.runtime.assetEditCommand({ type: 'asset_edit_generate', id, box: [300, 200, 200, 150] });
    h.runtime.makeGoalFromLocalEdit = async () => {};
    h.runtime.assetPasses = () => ({ transfer: async () => { throw new Error('Krita said no'); }, finish: async () => ({}), accents: async () => ({}) });
    const goalFor = h.runtime.assetEditDeps().hasGoal; assert.equal(goalFor(), true, 'the chat has a goal picture');
    await assert.rejects(h.runtime.assetEditCommand({ type: 'asset_edit_paint', id, as_new_goal: true }), /Krita said no/);
    assert.ok(h.events.some(e => e.type === 'action' && /Type \/original-goal to restore the goal/.test(e.message)));
    assert.equal(h.runtime.goal.moves.at(-1).status, 'empty');
    assert.notEqual(h.runtime.goal.status, 'move_ready');
    assert.ok(h.calls.some(c => c.operation === 'end_move'), 'the move is closed after the failure');
  } finally { await h.close(); }
});

test('Paint it is refused outside Agent mode: Ask and Plan only talk', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await h.runtime.prompt('/canvas-edit-ref more snow');
    const id = regions(h)[0].id;
    await h.runtime.assetEditCommand({ type: 'asset_edit_generate', id, box: [300, 200, 200, 150] });
    await h.runtime.setMode('ask');
    await assert.rejects(h.runtime.assetEditCommand({ type: 'asset_edit_paint', id }), /disabled in Ask and Plan/);
    assert.equal(h.passes.length, 0);
    await h.runtime.assetEditCommand({ type: 'asset_edit_discard', id });
    await assert.rejects(h.runtime.assetEditCommand({ type: 'asset_edit_paint', id }), /no longer open/);
  } finally { await h.close(); }
});

test('Autopilot accepts the proposed box and the automatic mask unattended, and paints the edit in its run', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', 'car.png');
    h.runtime.locateOnCanvas = async () => [300, 200, 200, 150];
    h.runtime.mode = 'autopilot';
    const outcome = await h.runtime.startAssetEdit({ part: 'the car', instruction: 'put this convertible here', assetIds: ['ref-car'], entry: 'chat' });
    assert.equal(outcome.stage, 'painted');
    assert.equal(regions(h).length + previews(h).length, 0, 'no viewer waits for anyone');
    assert.deepEqual(h.passes.map(p => p.pass), ['transfer', 'finish', 'finish', 'accents']);
    h.runtime.locateOnCanvas = async () => null;
    const missing = await h.runtime.startAssetEdit({ part: 'the boat', instruction: 'add a boat', assetIds: ['ref-car'], entry: 'chat' });
    assert.equal(missing.stage, 'failed'); assert.match(missing.message, /does not guess a box/);
  } finally { await h.close(); }
});

test('Luna\'s pass and move checks from the studio are told the move\'s requested change (intent)', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    const parts = [];
    h.runtime.lunaClient = { connected: true, decide: async request => { parts.push(request.parts); return { fallback: 'service_or_response_error', elapsed_ms: 1 }; } };
    h.runtime.lunaClientKey = undefined;
    h.runtime.executionSettings = { ...h.runtime.executionSettings, routing: 'guide' };
    const before = join(h.runtime.study.directory, 'before.png'), after = join(h.runtime.study.directory, 'after.png');
    await writeFile(before, VIEW); await writeFile(after, picture(200, 150, [10, 10, 20, 20]));
    await h.runtime.remember('user', 'remove the lamp post on the left');
    await h.runtime.visualPassCheck({ passes: [{ id: 'p1', kind: 'paint', before_path: before, after_path: after }] }, 'p1');
    assert.match(String(parts[0][0]), /ARTIST REQUESTED CHANGE[^]*remove the lamp post on the left/, 'passCheck');
    h.runtime.currentMove = { number: 9, intent: 'put this convertible here', request: 'something else' };
    await h.runtime.reviewHost().review({ before, after, features: [], scope: h.runtime.study });
    assert.match(String(parts.at(-1)[0]), /ARTIST REQUESTED CHANGE[^]*put this convertible here/, 'moveCheck');
    h.runtime.currentMove = undefined;
  } finally { await h.close(); }
});

test('a pinned area is only proposed: Repaint from this uses the element\'s registered box, a text edit shows the area in the viewer, and no picture is made unseen', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', '05-vintage-convertible.png');
    h.runtime.study.elements = registerElement([], { name: 'Vintage convertible', group_id: 'g1', layer_ids: ['l1'], bounds: [400, 300, 200, 150], move: 1 });
    h.runtime.goal.paint_only_here = { name: 'the tower', bounds: [10, 10, 100, 300], mask_path: '/nowhere.png' };   // pinned for another part
    await h.runtime.assetEditCommand({ type: 'repaint_from_element', reference_id: 'ref-car', part: 'Vintage convertible' });
    assert.deepEqual([regions(h)[0].box, regions(h)[0].box_source], [[400, 300, 200, 150], 'element'], 'the registry wins');
    await h.runtime.prompt('/canvas-edit-ref more snow');
    assert.deepEqual([regions(h)[1].box, regions(h)[1].box_source], [[10, 10, 100, 300], 'selection'], 'the pinned area, proposed in the viewer');
    assert.equal(h.images.length, 0, 'no AI image for an area nobody confirmed');
    // repaint_from_asset hands the pinned area over as its selection: it is proposed too, unless the artist said so.
    const state = await h.runtime.startAssetEdit({ part: 'Vintage convertible', instruction: 'Repaint Vintage convertible from car.', assetIds: ['ref-car'], entry: 'chat', existingSelection: [10, 10, 100, 300] });
    assert.equal(state.stage, 'region'); assert.deepEqual(state.roughBox, [400, 300, 200, 150]); assert.equal(h.images.length, 0);
  } finally { await h.close(); }
});

test('Autopilot: /canvas-edit-ref and Repaint from this say Autopilot paints its edits itself (no viewer whose Paint it is refused)', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', 'car.png');
    h.runtime.mode = 'autopilot';
    await assert.rejects(h.runtime.assetEditCommand({ type: 'repaint_from_element', reference_id: 'ref-car', part: 'the car' }), /Autopilot paints its edits itself/);
    await h.runtime.prompt('/canvas-edit-ref more snow').catch(() => {});
    assert.equal(regions(h).length, 0);
    assert.ok(h.events.some(e => e.type === 'status' && /Autopilot paints its edits itself/.test(e.message)));
  } finally { await h.close(); }
});

test('Stage 4 with the real reference transfer: a failed sharpen paints as it is, nothing is sharpened inside the Krita move, and every layer is registered', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', 'car.png');
    h.runtime.study.canvas = { ...h.runtime.study.canvas, mode: 'current' };   // an established painting: a stretch past 2x is refused elsewhere
    const real = localPassRunners(h.runtime);
    h.runtime.assetPasses = () => ({ transfer: real.transfer,
      finish: async () => { h.calls.push({ operation: 'pass:finish' }); return { details: { layer_id: 'finish-layer', group_id: 'move-group' } }; },
      accents: async () => { h.calls.push({ operation: 'pass:accents' }); return { details: { layer_id: 'accents-layer', group_id: 'move-group', accents: { painted: 3 } } }; } });
    h.runtime.sharpenReference = Object.assign(async reference => { h.calls.push({ operation: 'sharpen', params: { id: reference.id } }); throw new Error('no model'); }, { refusal: () => null });
    // A wide box: the 160 px picture over a 700 px crop is enlarged past 2x, so the host tries to sharpen it first.
    await h.runtime.prompt('/canvas-edit-ref add the car in the street', { references: [] });
    const id = regions(h)[0].id;
    await h.runtime.assetEditCommand({ type: 'asset_edit_generate', id, box: [100, 100, 500, 300], asset_ids: ['ref-car'] });
    await h.runtime.assetEditCommand({ type: 'asset_edit_paint', id });
    const ops = h.calls.map(c => c.operation), begin = ops.indexOf('begin_move'), end = ops.indexOf('end_move');
    assert.ok(ops.indexOf('sharpen') >= 0 && ops.indexOf('sharpen') < begin, 'the sharpen was tried before the move opened');
    assert.ok(!ops.slice(begin, end).includes('sharpen'), 'nothing is sharpened inside the move');
    assert.ok(ops.slice(begin, end).includes('paint_pass'), 'the coarse base painted, stretched as the approved picture is');
    assert.ok(h.events.some(e => e.type === 'action' && /painted as it is/.test(e.message)));
    const move = h.runtime.goal.moves.at(-1), element = h.runtime.study.elements.at(-1);
    assert.equal(move.status, 'ready');
    const transferLayers = [...new Set(h.calls.filter(c => c.operation === 'paint_pass').map((c, i) => c.params.continue_layer_id ?? null))];
    assert.ok(element.layer_ids.some(l => l.startsWith('transfer-layer-')), 'the transfer\'s layers: ' + element.layer_ids);
    assert.deepEqual(element.layer_ids.slice(-2), ['finish-layer', 'accents-layer']);
    assert.equal(element.group_id, 'move-group', 'the move\'s stage group holds the three passes');
    assert.ok(transferLayers.length >= 1);
  } finally { await h.close(); }
});

test('aspectSize keeps the picture within a canvas pixel of the crop\'s proportions, and saysSelection reads an explicit selection', () => {
  for (const [w, cw, ch] of [[160, 700, 500], [1536, 6000, 4501], [1536, 4801, 3599], [1024, 701, 499], [50, 6000, 4500]]) {
    const [pw, ph] = aspectSize(w, cw, ch);
    assert.ok(Math.abs(ph * cw / pw - ch) <= 1, `${w} over ${cw}x${ch}: ${pw}x${ph}`);
  }
  assert.ok(saysSelection('more snow inside my selection')); assert.ok(saysSelection('repaint the selected area'));
  assert.ok(!saysSelection('Repaint the tower from 02-historic-buildings.png.'));
});

// Final review: Autopilot never uses the pinned area (nobody sees the proposal), and never stops at the allowance card.
test('Autopilot with a pinned area and no Finder box fails cleanly: no box from the pinned area, no image spent', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', 'car.png');
    h.runtime.goal.paint_only_here = { name: 'the tower', bounds: [10, 10, 100, 300], mask_path: '/nowhere.png' };
    h.runtime.locateOnCanvas = async () => null;
    h.runtime.mode = 'autopilot';
    const outcome = await h.runtime.startAssetEdit({ part: 'the boat', instruction: 'add a boat', assetIds: ['ref-car'], entry: 'chat' });
    assert.equal(outcome.stage, 'failed'); assert.match(outcome.message, /does not guess a box/);
    assert.equal(h.images.length, 0);
  } finally { await h.close(); }
});

test('Autopilot drops a pinned area handed over as the existing selection (repaint_from_asset) unless the words say selection', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', 'car.png');
    h.runtime.goal.paint_only_here = { name: 'the tower', bounds: [10, 10, 100, 300], mask_path: '/nowhere.png' };
    h.runtime.locateOnCanvas = async () => null;
    h.runtime.mode = 'autopilot';
    const outcome = await h.runtime.startAssetEdit({ part: 'the boat', instruction: 'Repaint the boat from boat.png.', assetIds: ['ref-car'], entry: 'folder', existingSelection: [10, 10, 100, 300] });
    assert.equal(outcome.stage, 'failed'); assert.match(outcome.message, /does not guess a box/);
    assert.equal(h.images.length, 0, 'no image spent on the pinned area');
  } finally { await h.close(); }
});

test('an unregistered part with a pinned area: the Finder\'s box wins in Agent, and the pinned area is proposed when the Finder finds nothing', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    await attach(h, 'ref-car', 'car.png');
    h.runtime.goal.paint_only_here = { name: 'the tower', bounds: [10, 10, 100, 300], mask_path: '/nowhere.png' };
    const ask = () => h.runtime.startAssetEdit({ part: 'the boat', instruction: 'add a boat', assetIds: ['ref-car'], entry: 'chat' });
    h.runtime.locateOnCanvas = async () => [300, 200, 200, 150];
    assert.deepEqual((await ask()).roughBox, [300, 200, 200, 150]);
    h.runtime.locateOnCanvas = async () => null;
    assert.deepEqual((await ask()).roughBox, [10, 10, 100, 300]);
  } finally { await h.close(); }
});

test('Autopilot with AI images off: a plain failure to enable them (no card, no yielded turn), and Enable without an open edit works while busy', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }), { aiImages: 0 });
  try {
    await attach(h, 'ref-car', 'car.png');
    h.runtime.locateOnCanvas = async () => [300, 200, 200, 150];
    h.runtime.mode = 'autopilot';
    const outcome = await h.runtime.startAssetEdit({ part: 'the car', instruction: 'put this here', assetIds: ['ref-car'], entry: 'chat' });
    assert.equal(outcome.stage, 'failed'); assert.match(outcome.message, /AI images are off for this chat: enable them, then run the step again/);
    assert.ok(!h.events.some(e => e.type === 'asset_edit_allowance'), 'no card nobody can answer');
    assert.equal(h.images.length, 0);
    // The Enable click while the run is busy: an id with no open edit just enables.
    h.runtime.busy = true;
    try { await h.runtime.assetEditCommand({ type: 'enable_ai_images', id: 'gone-1' }); } finally { h.runtime.busy = false; }
    assert.equal(h.runtime.goal.limits.ai_images, 5);
  } finally { await h.close(); }
});

test('paint_with_asset in Autopilot does not yield the turn when the edit failed; in Agent it does', async () => {
  let yielded = 0;
  const host = mode => ({ mode: () => mode, reference: id => ({ id, path: '/x.png', width: 4, height: 4, name: 'car' }), yieldTurn: () => { yielded++; },
    start: async () => ({ id: 'e1', stage: 'failed', message: 'AI images are off for this chat: enable them, then run the step again.', request: {} }) });
  const args = { reference_ids: ['ref-car'], part: 'the car', instruction: 'put this convertible here' };
  await paintWithAssetTools(host('autopilot'))[0].execute('1', args);
  assert.equal(yielded, 0);
  await paintWithAssetTools(host('agent'))[0].execute('1', args);
  assert.equal(yielded, 1);
});

test('Find it asks the mask judge only when the decision model is connected (an undecided find is not cached)', { timeout: 60000 }, async () => {
  const { h } = await agentChat(() => ({ content: 'Done.' }));
  try {
    h.runtime.lunaClient = undefined; h.runtime.lunaClientKey = undefined; h.runtime.decisionsConnected = false;
    assert.equal(h.runtime.lunaUsable(), false);
    h.runtime.decisionsConnected = true; assert.equal(h.runtime.lunaUsable(), true);
    h.runtime.lunaClient = { connected: true }; assert.equal(h.runtime.lunaUsable(), true);
    h.runtime.lunaClient = { connected: false }; assert.equal(h.runtime.lunaUsable(), false);
  } finally { h.runtime.lunaClient = undefined; await h.close(); }
});
