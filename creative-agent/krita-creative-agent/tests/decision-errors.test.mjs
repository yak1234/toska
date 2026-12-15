import test from 'node:test';
import assert from 'node:assert/strict';
import {DecisionClient} from '../src/decisions/client.ts';

for(const [category,reply] of [
 ['http',()=>new Response('private detail',{status:429})],
 ['invalid_json',()=>new Response('private detail')],
 ['invalid_answers',()=>Response.json({other:'private detail'})],
 ['network',()=>{throw Error('private detail')}],
 ['refused',()=>Response.json({answers:{visible:{type:'refusal'}}})],
]) test('decision traces distinguish '+category+' without response content',async()=>{
 let trace;
 const client=new DecisionClient({apiKey:'private detail',fetch:reply,tracing:{
  async observeGeneration(_name,_options,run,finish){const result=await run();trace=finish(result);return result;}
 }});
 const result=await client.decide({parts:['test'],questions:{visible:{type:'noul',instructions:'Visible?'}}});
 assert.equal(result.answers,undefined);
 assert.equal(trace.metadata.failure_kind,category);
 assert.equal(trace.metadata.http_status,category==='http'?429:undefined);
 assert.ok(!JSON.stringify(trace).includes('private detail'));
});
