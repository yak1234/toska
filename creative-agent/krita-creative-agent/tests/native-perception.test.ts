// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { Value } from 'typebox/value';
import { paintingTools, modelResultText } from '../src/tools.mjs';

function observe(reply: object) {
  const calls: unknown[] = [];
  const runtime = {
    study: { references: [] },
    async callNative(...args: unknown[]) { calls.push(args); return reply; },
  };
  return { tool: paintingTools(runtime).find(t => t.name === 'observe_canvas')!, calls };
}

test('observation validates one spatial query and forwards it alongside the crop', async () => {
  const inspection = {status:'ok', covering:{names:['Cloud'], omitted:0}};
  const {tool, calls} = observe({status:'ok', inspection});
  const params = {region:[10,10,20,20], inspect:{point:[12,15]}};
  for (const input of [{}, params, {inspect:{feature:'Cloud'}}])
    assert.equal(Value.Check(tool.parameters, input), true);
  for (const inspect of [{}, {point:[1]}, {point:[-1,0]}, {point:[1,2],feature:'Cloud'}, {feature:'Cloud',protect:true}])
    assert.equal(Value.Check(tool.parameters, {inspect}), false);
  const result = await tool.execute('read', params);
  assert.deepEqual(calls, [['observe', params, 'read']]);
  assert.deepEqual(JSON.parse(result.content[0].text).inspection, inspection);
  assert.deepEqual(JSON.parse(modelResultText({inspection, extra:Array(5000).fill(1)})).inspection, inspection);
});

test('preview without a spatial query response never reports an empty hit', async () => {
  const {tool} = observe({status:'ok'});
  const read = async (params: object) => JSON.parse((await tool.execute('read', params)).content[0].text);
  assert.deepEqual(await read({}), {status:'ok'});
  assert.equal((await read({inspect:{feature:'Cloud'}})).inspection.status, 'unavailable');
});

test('bounded comparison keeps paths private and presents labelled evidence after the overview', async () => {
  const {mkdtemp, rm, writeFile} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'toska-comparison-'));
  try {
    const path = join(directory, 'secret.png');
    await writeFile(path, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    const runtime = {
      study:{directory, references:[]}, emit() {},
      async callNative() {return {image_path:path, inspection:{status:'compared', changed_target_pixels:4},
        comparison_views:['context before','context after','detail before','detail after'].map(label=>({path,label,region:[0,0,1,1],scale:1}))};},
    };
    const tool = paintingTools(runtime).find(t=>t.name==='observe_canvas')!;
    for (const inspect of [{track:[0,0,1,1]}, {compare:true}]) assert.ok(Value.Check(tool.parameters, {inspect}));
    assert.ok(!Value.Check(tool.parameters, {inspect:{compare:false}}));
    const reply = await tool.execute('read',{inspect:{compare:true}});
    assert.equal(reply.content.filter(c=>c.type==='image').length,5);
    assert.match(reply.content[2].text,/context before/);
    assert.match(reply.content[8].text,/detail after/);
    assert.ok(!JSON.stringify(reply.content).includes('secret.png'));
  } finally { await rm(directory,{recursive:true,force:true}); }
});

test('a preview has one bounded candidate source', () => {
  const {tool} = observe({});
  const region=[0,0,5,5], seeds=[[0,1],[2,3]], outline=[...seeds,[4,4]];
  const valid = (preview: object) => Value.Check(tool.parameters, {inspect:{preview}});
  assert.ok(valid({region,seeds}) && valid({region,outline}));
  assert.ok(!valid({region,outline,seeds}) && !valid({region,outline:seeds}));
});
