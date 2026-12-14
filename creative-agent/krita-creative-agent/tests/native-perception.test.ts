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
