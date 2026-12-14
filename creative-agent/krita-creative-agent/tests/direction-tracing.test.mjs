import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingTracing } from './fake-langfuse.mjs';
import { StudioRuntime } from '../src/studio.mjs';
import { createDirection, loadPresetStore } from '../src/creative-direction.ts';
import { LunaClient } from '../src/luna-decisions.ts';

function studio(){
  const direction=createDirection();
  direction.overrides.push({target:{id:'roof'},values:{brushwork:99}});
  return Object.assign(Object.create(StudioRuntime.prototype),{
    directionPresets:loadPresetStore(undefined),tracing:recordingTracing(), mode:'agent', executionSettings:{routing:'guide',reference_first:true},
    currentMove:{number:3,element:'roof'},goal:{open_aspects:['palette'],revision:2,moves:[]},
    study:{id:'test-chat',name:'private title',creative_direction:direction,references:[{role:'reference',path:'private file'}]}
  });
}
test('snapshot separates original sliders, target overrides, and the artist opening an aspect',()=>{
  const s=studio(), d=s.traceInfo('painter').metadata.creative_direction;
  assert.equal(d.preset,'faithful_spin');
  assert.deepEqual(d.values,s.study.creative_direction.values);
  assert.equal(d.target_values.brushwork,99);
  assert.equal(d.bands.brushwork,'strict');
  assert.equal(d.bands.palette,'reinterpret');
  assert.equal(d.likeness_channels,'lightness');
  assert.equal(d.reconstruction_default,true);
  assert.deepEqual(d.reference_roles,[['exact_target']]);
  s.study.creative_direction.values.palette=5;
  assert.equal(d.values.palette,65);
  assert.equal(s.traceInfo('luna').metadata.creative_direction.custom,true);
  s.goal.open_aspects=['composition'];
  assert.equal(s.traceInfo('luna').metadata.creative_direction.likeness_policy,'measure');
  delete s.study.creative_direction;
  assert.equal(s.traceInfo('reviewer').metadata.creative_direction.values,null);
});
test('decision generation keeps context after the timing update and out of model requests',async()=>{
  const s=studio();
  const client=new LunaClient({apiKey:'test',tracing:s.tracing,context:()=>s.traceInfo('luna'),
    fetch:async(url,opts)=>{
      assert.doesNotMatch(opts.body,/creative_direction|private/);
      return Response.json({answers:{q:{type:'boolean',value:true}}});
    }});
  await client.decide({purpose:'test',parts:['test'],questions:{q:{type:'boolean'}}});
  const [o]=s.tracing.recorded.observations;
  assert.equal(o.attributes.metadata.creative_direction.values.composition,85);
  assert.equal(o.attributes.metadata.purpose,'test');
  assert.equal(o.trace.metadata.direction_preset,'faithful_spin');
  assert.doesNotMatch(JSON.stringify(o.attributes.metadata),/private/);
});
test('records native and Luna outcomes separately, without raw findings or paths',()=>{
  const s=studio();
  s.recordLikeness({move:3,call_id:'call',status:'undone',by:'delta_e',whole:{before:1,after:4},reason:'private path'});
  s.recordMoveReview({move:3,call_id:'call',status:'kept',findings:[]});
  const obs=s.tracing.recorded.observations;
  assert.deepEqual(obs.map(o=>o.name),['goal-likeness-outcome','luna-review-outcome']);
  assert.equal(obs[0].attributes.output.by,'delta_e');
  assert.equal(obs[0].attributes.metadata.creative_direction.bands.brushwork,'strict');
  assert.equal(obs[1].trace.sessionId,'test-chat');
  assert.doesNotMatch(JSON.stringify(obs.map(o=>o.attributes)),/private/);
});

test('disabled reference colours, custom values and legacy chats are distinct',()=>{
  const s=studio();
  s.executionSettings.reference_first=false;
  s.study.creative_direction.values.composition=90;
  const d=s.traceDirection();
  assert.equal(d.custom,true);
  assert.deepEqual(d.measure_reasons,['reference_colours_off']);
  assert.equal(d.likeness_policy,'measure');
  assert.equal(d.artistic_undo_eligible.hard_graphic,true);
  delete s.study.creative_direction;
  assert.equal(s.traceDirection().preset,null);
  assert.equal(s.traceDirection().bands,null);
  s.tracing.start=()=>{ throw Error('offline'); };
  assert.doesNotThrow(()=>s.recordLikeness({move:3,call_id:'x',status:'fallback'}));
});
