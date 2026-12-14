// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Creative direction in a chat (studio.mjs wiring of creative-direction-host.ts): a new chat starts with the artist's last
// preset, the panel's commands change it with a base revision, it is saved with the chat and restored on resume, the
// artist's presets file is written to the state folder, and a chat from before this feature keeps none until turned on.
// A local model server and a fake bridge, as studio.test.mjs. Everything lives in one temporary folder, removed at close.
import { recordingTracing } from './fake-langfuse.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { StudioRuntime } from '../src/studio.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');

async function harness(respond, bridgeHook) {
  const output = await mkdtemp(join(tmpdir(),'creative-direction-studio-'));
  const requests=[]; const calls=[]; const events=[];
  const server = createServer(async(req,res)=>{
    let body=''; for await(const chunk of req) body+=chunk;
    const request=JSON.parse(body); requests.push(request);
    let delta;
    try { delta=await respond(request,requests.length); } catch(error) { res.writeHead(500); res.end(error.message); return; }
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const choice of [{delta:{role:'assistant',...delta},finish_reason:null},{delta:{},finish_reason:delta.tool_calls?'tool_calls':'stop'}])
      res.write('data: '+JSON.stringify({id:'reply',object:'chat.completion.chunk',created:1,model:'vision-test',choices:[{index:0,...choice}]})+'\n\n');
    res.end('data: [DONE]\n\n');
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const models=await ModelRuntime.create({authPath:join(output,'auth.json'),modelsPath:null,refreshOnCreate:false});
  models.registerProvider('local-test',{api:'openai-completions',baseUrl:`http://127.0.0.1:${server.address().port}/v1`,models:[{id:'vision-test',name:'Test',reasoning:false,input:['text','image'],
    cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:4096}]});     // the painter's tool schemas (60k characters) leave little of 64k before compaction (at 47k) starts mid-test
  await models.setRuntimeApiKey('local-test','test-only');
  let observation;
  const bridge={async call(operation,params,id,operationId){
    calls.push({operation,params}); const override = await bridgeHook?.(operation,params,id,operationId); if(override !== undefined) return override;
    if (operation==='context') return {document_id:'doc',active_document_id:'doc',name:'Untitled',filename:'',width:768,height:1024,modified:true,revision:'revision-0'};
    if(['begin','peek'].includes(operation)){
      const path=join(params.output_dir,'view.png'); await writeFile(path,png);
      observation={status:'ok',document_id:'doc',name:'Untitled',filename:'',modified:true,width:768,height:1024,image_path:path,layers:[],revision:'revision-0',content_id:'content-0',captured_at:new Date().toISOString(),
        ...(operation==='begin'?{checkpoint:params.painting_path ?? join(params.output_dir,'painting.kra')}:{})};
      if (operation === 'begin') await writeFile(observation.checkpoint, 'test painting');
    }
    return operation==='end'?{status:'ok'}:observation;
  }};
  const capabilities={async initialize(){},status(){return {status:'verified',route_verified:true,images_supported:true,tools_supported:true};},async verify(){return {route_verified:true,cached:true};},async invalidate(){}};
  // No folder study reader (folder-study-studio.test.mjs tests the study): opening a folder sends no study requests here.
  const runtime=new StudioRuntime({defaultPlanner:null,sharpenModel:{download:async()=>{throw new Error('No model downloads in tests.');},service:{upscale:async()=>{throw new Error('No sharpening in tests.');}}},root:output,config:{output},models,bridge,capabilities,tracing:recordingTracing(),emit:e=>events.push(e),studyReader:null});
  return {runtime,requests,calls,events,output,start:(mode,prompt='Help me plan',extra={})=>runtime.start({provider:'local-test',model:'vision-test',chat_mode:mode,prompt,mode:'copy',...extra}),
    async close(){if(runtime.busy) runtime.stop(); await runtime.writeQueue; await runtime.end().catch(()=>{}); runtime.dispose(); server.closeAllConnections(); await new Promise(r=>server.close(r)); await rm(output,{recursive:true,force:true});}};
}

const lastGoalEvent = events => events.filter(e => e.type === 'goal').at(-1);

test('a new chat starts with Faithful with a spin, and the panel sees the direction with its summary', {timeout:20000}, async()=>{
  const h=await harness(()=>({content:'Ready.'}));
  try{
    await h.start('ask');
    const d=h.runtime.study.creative_direction;
    assert.equal(d.preset,'faithful_spin'); assert.equal(d.revision,1);
    const root=h.runtime.tracing.recorded.observations.find(o=>o.name==='answer-artist');
    assert.deepEqual(root.attributes.metadata.creative_direction.values,d.values);
    assert.equal(root.trace.metadata.direction_preset,d.preset);
    const view=lastGoalEvent(h.events).creative_direction;
    assert.equal(view.direction.preset,'faithful_spin'); assert.match(view.summary,/^Preserve the composition/);
    assert.equal(view.custom,false); assert.ok(view.presets.some(p=>p.id==='creative_studio'&&p.builtin));
    assert.equal(view.aspects.length,9); assert.equal(view.bands.length,5);
  }finally{await h.close();}
});

test('slider changes need the current revision, are saved with the chat and come back on resume', {timeout:20000}, async()=>{
  const h=await harness(()=>({content:'Ready.'}));
  try{
    await h.start('ask');
    await h.runtime.creativeDirection({action:'values',base:1,values:{palette:20,brushwork:5}});
    assert.equal(h.runtime.study.creative_direction.revision,2);
    const published=lastGoalEvent(h.events).creative_direction; assert.equal(published.custom,true); assert.equal(published.current_bands.palette,'reinvent');
    const before=h.events.length;
    await assert.rejects(h.runtime.creativeDirection({action:'values',base:1,values:{palette:90}}),/changed meanwhile/);
    assert.ok(h.events.slice(before).some(e=>e.type==='goal'),'a stale change republishes so the panel reloads');
    await h.runtime.creativeDirection({action:'preset',base:2,preset:'creative_studio'});
    await h.runtime.creativeDirection({action:'values',base:3,values:{detail:10}});
    await h.runtime.creativeDirection({action:'reset',base:4});
    const id=h.runtime.study.id; await h.runtime.end(); await h.runtime.resume(id);
    const d=h.runtime.study.creative_direction;
    assert.equal(d.revision,5); assert.equal(d.preset,'creative_studio'); assert.equal(d.values.detail,50);
    assert.deepEqual(d.history.map(x=>x.revision),[1,2,3,4,5]);
  }finally{await h.close();}
});

test('a saved preset goes to the artist\'s presets file and the next new chat starts with it', {timeout:20000}, async()=>{
  const h=await harness(()=>({content:'Ready.'}));
  try{
    await h.start('ask');
    await h.runtime.creativeDirection({action:'values',base:1,values:{lighting:20}});
    await h.runtime.creativeDirection({action:'save_preset',base:2,name:'Night arrivals'});
    const file=JSON.parse(await readFile(join(h.runtime.store.stateDirectory,'creative-direction.json'),'utf8'));
    assert.equal(file.custom[0].name,'Night arrivals'); assert.equal(file.custom[0].values.lighting,20); assert.equal(file.last,file.custom[0].id);
    assert.equal(h.runtime.study.creative_direction.preset,file.custom[0].id);
    await h.runtime.end(); await h.start('ask');
    assert.equal(h.runtime.study.creative_direction.preset,file.custom[0].id); assert.equal(h.runtime.study.creative_direction.values.lighting,20);
    await assert.rejects(h.runtime.creativeDirection({action:'remove_preset',id:'faithful'}),/Built-in presets/);
    await h.runtime.creativeDirection({action:'remove_preset',id:file.custom[0].id});
    assert.equal(JSON.parse(await readFile(join(h.runtime.store.stateDirectory,'creative-direction.json'),'utf8')).custom.length,0);
  }finally{await h.close();}
});

test('a chat from before creative direction resumes without one and can be turned on', {timeout:20000}, async()=>{
  const h=await harness(()=>({content:'Ready.'}));
  try{
    await h.start('ask');
    delete h.runtime.study.creative_direction; await h.runtime.persist();
    const id=h.runtime.study.id; await h.runtime.end(); await h.runtime.resume(id);
    assert.equal(h.runtime.study.creative_direction,undefined);
    assert.equal(lastGoalEvent(h.events).creative_direction.direction,null);
    await assert.rejects(h.runtime.creativeDirection({action:'values',values:{palette:3}}),/Turn on creative direction/);
    await h.runtime.creativeDirection({action:'enable',preset:'faithful'});
    assert.equal(h.runtime.study.creative_direction.preset,'faithful');
    await h.runtime.end(); await h.runtime.resume(id);
    assert.equal(h.runtime.study.creative_direction.preset,'faithful');
  }finally{await h.close();}
});

const call = (name,args) => ({tool_calls:[{index:0,id:'call-'+Math.random().toString(36).slice(2),type:'function',function:{name,arguments:JSON.stringify(args)}}]});

test('a lock the artist asked for in chat is proposed on a card; Keep writes the constraint and the locked requirement', {timeout:30000}, async()=>{
  const ask='Keep her pose exactly as in the reference, but paint her more loosely.';
  let n=0;
  const h=await harness(req=>{
    const names=req.tools.map(t=>t.function.name);
    if(names.includes('propose_direction') && !n++) return call('propose_direction',{change:'lock',target:{kind:'element',id:'protagonist',name:'The protagonist'},lock:'pose',description:'Her pose stays as in the reference',user_quote:'Keep her pose exactly'});
    return {content:'Noted.'};
  });
  try{
    await h.start('plan',ask);
    assert.ok(h.requests[0].tools.some(t=>t.function.name==='propose_direction'),'Plan offers propose_direction when the chat has a direction');
    assert.equal(h.runtime.goal.status,'needs_input');
    assert.match(h.runtime.goal.question.question,/Lock pose of The protagonist: Her pose stays as in the reference\. Checked by the decision model after each move; not guaranteed\. Keep this\?/);
    assert.deepEqual(h.runtime.goal.question.options,['Keep this direction change','Discard']);
    await h.runtime.prompt('Keep this direction change');
    const d=h.runtime.study.creative_direction;
    assert.equal(d.constraints.length,1); assert.equal(d.constraints[0].enforcement,'semantic'); assert.equal(d.constraints[0].source,'chat');
    assert.ok(h.runtime.goal.locked_requirements.includes('The protagonist: Her pose stays as in the reference'));
    assert.equal(h.runtime.goal.pending_direction,null);
  }finally{await h.close();}
});

test('a discarded proposal changes nothing, a misquoted one is refused, and an older chat is not offered the tool', {timeout:30000}, async()=>{
  const replies=[];
  let n=0;
  const h=await harness((req)=>{
    const names=req.tools.map(t=>t.function.name);
    if(names.includes('propose_direction') && n===0){ n++; return call('propose_direction',{change:'override',target:{kind:'group',id:'crowd',name:'The crowd'},values:{brushwork:5,identity:20},description:'Looser crowd',user_quote:'something I never said'}); }
    if(names.includes('propose_direction') && n===1){ n++; replies.push(JSON.stringify(req.messages.at(-1))); return call('propose_direction',{change:'override',target:{kind:'group',id:'crowd',name:'The crowd'},values:{brushwork:5,identity:20},description:'Looser crowd',user_quote:'paint the crowd loosely'}); }
    return {content:'Fine.'};
  });
  try{
    await h.start('plan','Please paint the crowd loosely.');
    assert.match(replies[0],/Quote the artist/);
    assert.match(h.runtime.goal.question.question,/For The crowd: subject identity reinvent, brushwork reinvent\. Keep this\?/);
    await h.runtime.prompt('Discard');
    assert.equal(h.runtime.study.creative_direction.overrides.length,0); assert.equal(h.runtime.study.creative_direction.revision,1);
    delete h.runtime.study.creative_direction; await h.runtime.persist();
    const id=h.runtime.study.id; await h.runtime.end(); await h.runtime.resume(id);
    const before=h.requests.length; await h.runtime.prompt('Plan it.');
    assert.ok(h.requests.slice(before).every(r=>!r.tools.some(t=>t.function.name==='propose_direction')));
  }finally{await h.close();}
});

test('with a direction, a message opens aspects until another returns them, and a move paints opened aspects freely', async()=>{
  const direction={version:1, preset:'faithful_spin', values:{composition:85,pose:85,identity:85,silhouette:80,environment:65,palette:65,lighting:60,brushwork:40,detail:55}, overrides:[], constraints:[], revision:0, history:[]};
  const stub={goal:{}, study:{creative_direction:direction}, async readArtistMessage(){ return null; }};
  const note=text=>StudioRuntime.prototype.noteDeparture.call(stub, {}, text);
  const bands=()=>StudioRuntime.prototype.moveBands.call(stub, {});
  assert.equal(bands().palette, 'adapt');
  const first=await note('Change the palette to warm evening colours.');
  assert.deepEqual(stub.goal.open_aspects, ['palette']); assert.ok(first.departure);
  assert.equal(bands().palette, 'reinterpret'); assert.equal(bands().composition, 'preserve');
  await note('Make the light colder.');
  assert.deepEqual(stub.goal.open_aspects.sort(), ['lighting','palette']);
  await note('Go back to the reference palette.');
  assert.deepEqual(stub.goal.open_aspects, ['lighting']); assert.equal(bands().palette, 'adapt');
  const back=await note('Stay closer to the photo.');
  assert.deepEqual(stub.goal.open_aspects, []); assert.equal(back.departure, null);
  // A chat without a direction keeps the old departure only.
  const legacy={goal:{}, study:{}, async readArtistMessage(){ return null; }};
  await StudioRuntime.prototype.noteDeparture.call(legacy, {}, 'Change the palette to warm evening colours.');
  assert.equal(legacy.goal.open_aspects, undefined);
});

test('a folder element step in a creative study states the element’s bands and creative routes, and skips the reconstruction refusals', ()=>{
  const direction={version:1, preset:'creative_studio', values:{composition:85,pose:85,identity:85,silhouette:80,environment:65,palette:45,lighting:60,brushwork:20,detail:55}, overrides:[], constraints:[], revision:3, history:[]};
  const stub={
    goal:{brief:{steps:[{title:'The tower', scope:'tower.png'}]}, paint_only_here:null},
    study:{creative_direction:direction, folder:{root:'/f'}, references:[{id:'goal', source:'folder', role:'reference', path:'/f/goal.png'}, {id:'tower', folder_name:'tower.png', path:'/f/tower.png', role:'element'}]},
    layoutFolder(){ return false; }, wholeFinished(){ return false; }, singleGoal(){ return null; }, folderStudy:{excluded(){ return false; }},
    toolOffered(name){ return name==='make_brush'; },
  };
  for (const name of ['creativeStudy','creativeElementMove','moveBands']) stub[name]=StudioRuntime.prototype[name];
  const text=StudioRuntime.prototype.folderMoveInstructions.call(stub, {step:0});
  assert.match(text, /keep its composition, pose, identity and silhouette close to the asset/);
  assert.match(text, /its palette and brushwork are yours to develop/);
  assert.match(text, /make_brush/); assert.match(text, /repaint_from_asset with reference_id tower/);
  assert.doesNotMatch(text, /split_by_color/);
  // The same study with Faithful reconstruction values keeps the old reconstruction text.
  stub.study.creative_direction={...direction, values:{composition:100,pose:100,identity:95,silhouette:95,environment:95,palette:95,lighting:95,brushwork:90,detail:95}};
  assert.match(StudioRuntime.prototype.folderMoveInstructions.call(stub, {step:0}), /split_by_color/);
});

test('the element-step refusals apply only to reconstruction studies', ()=>{
  const stub={mode:'plan', goal:{brief:{steps:[]}, messages:[{role:'user', text:'paint the tower'}]}, study:{references:[]},
    elementStepPart(){ return 'The tower'; }, wholeFinished(){ return false; }, creativeStudy(){ return this.creative; }, creative:false};
  const call={tool:'split_by_color', args:{}};
  assert.throws(()=>StudioRuntime.prototype.refuseInElementStep.call(stub, call));
  stub.creative=true;
  assert.doesNotThrow(()=>StudioRuntime.prototype.refuseInElementStep.call(stub, call));
});

test('plan checks asking for the reference look on an open aspect are refused, and the turn context carries the direction', ()=>{
  const direction={version:1, preset:'free', values:{composition:85,pose:85,identity:85,silhouette:80,environment:65,palette:20,lighting:60,brushwork:20,detail:55}, overrides:[], constraints:[], revision:4, history:[]};
  const stub={study:{creative_direction:direction, references:[]}, goal:{open_aspects:['lighting'], direction_protection_due:['Protagonist']}, executionPhase:'plan', currentMove:null};
  for (const name of ['refusedPlanChecks','directionPrompt','moveBands']) stub[name]=StudioRuntime.prototype[name];
  const brief={steps:[{title:'Block-in', checks:['The colours match the reference', 'The terminal roof spans the top third'], check_aspects:['palette','composition']},
    {title:'Light', checks:['Warm evening light falls from the left']}]};
  const refused=stub.refusedPlanChecks(brief);
  assert.equal(refused.length, 1); assert.match(refused[0], /Block-in.*palette/i);
  assert.deepEqual(stub.refusedPlanChecks({steps:[{title:'x', checks:['Warm dusk palette across the sky']}]}), []);
  const text=stub.directionPrompt();
  assert.match(text, /CREATIVE DIRECTION \(revision 4/); assert.match(text, /opened lighting/); assert.match(text, /REFERENCE FLAWS/);
  assert.match(text, /propose_protection.*\n?/); assert.match(text, /Protagonist/); assert.match(text, /PLAN CHECKS/);
  // No direction: nothing refused and nothing added to the prompt.
  const legacy={study:{references:[]}, goal:{}};
  assert.deepEqual(StudioRuntime.prototype.refusedPlanChecks.call(legacy, brief), []);
  assert.equal(StudioRuntime.prototype.directionPrompt.call(legacy), undefined);
});

test('routing sees the direction, and a creative study is not routed to reference reconstruction', async()=>{
  const { routingState, contextIdentity, LunaRouter, OPERATIONS, BRUSHES } = await import('../src/routing.mjs');
  const direction={version:1, preset:'free', values:{composition:45,pose:40,identity:35,silhouette:40,environment:50,palette:25,lighting:35,brushwork:10,detail:25}, overrides:[], constraints:[], revision:2, history:[]};
  const r={mode:'agent', study:{id:'s', creative_direction:direction, references:[{id:'a', role:'reference', purpose:'composition'}]}, goal:{open_aspects:['palette'], revision:1}};
  const state=routingState(r, 'paint the hall', {});
  assert.equal(state.creative_direction.reconstruction, false); assert.deepEqual(state.creative_direction.open_aspects, ['palette']);
  assert.equal(state.creative_direction.bands.palette, 'reinvent');
  const before=contextIdentity(r); r.study.creative_direction={...direction, revision:3};
  assert.notEqual(contextIdentity(r), before);
  assert.equal(routingState({...r, study:{id:'s', references:[]}}, 'x', {}).creative_direction, undefined);
  const dist=(keys, pick)=>({type:'choice', choice:pick, confidence:0.95, probabilities:Object.fromEntries(keys.map(k=>[k, k===pick ? 0.95 : 0.05/(keys.length-1)]))});
  const client={async decide(){ return {answers:{operation:dist(Object.keys(OPERATIONS),'reference_reconstruct'), brush:dist(Object.keys(BRUSHES), Object.keys(BRUSHES)[0])}, elapsed_ms:1}; }};
  const routed=await new LunaRouter({client}).evaluate(state);
  assert.equal(routed.status, 'fallback'); assert.equal(routed.reason, 'unavailable_capability');
});

test('preparation results are keyed to the direction revision, so a changed direction drops them', ()=>{
  const stub={study:{id:'s', provider:'p', model:'m', creative_direction:{revision:5}}, goal:{revision:1, current_step:0}, executionSettings:{}};
  const before=StudioRuntime.prototype.preparationKey.call(stub);
  stub.study.creative_direction.revision=6;
  assert.notEqual(StudioRuntime.prototype.preparationKey.call(stub), before);
  assert.equal(StudioRuntime.prototype.preparationKey.call({...stub, study:{id:'s', provider:'p', model:'m'}}), 's:p:m:1:0:');
});

test('an Autopilot experiment that Luna finds worse is reverted through the pass history; Agent asks the artist', async()=>{
  const direction={version:1, preset:'faithful_spin', values:{composition:85,pose:85,identity:85,silhouette:80,environment:65,palette:65,lighting:60,brushwork:40,detail:55}, overrides:[], constraints:[], revision:1, history:[]};
  const rejected=[], events=[];
  const stub={mode:'autopilot', study:{creative_direction:direction, directory:'/nowhere'}, goal:{}, lastObservation:{image_path:'before.png'},
    lunaMode(){ return 'off'; }, diagnostics:null, emit(e){ events.push(e); }, async persist(){}, publish(){},
    async rejectDamage(passes){ rejected.push(...passes.map(p=>p.id)); return {ids:passes.map(p=>p.id)}; }};
  for (const name of ['experimentCheckpoint','applyExperimentVerdict']) stub[name]=StudioRuntime.prototype[name];
  const { startExperiment, addPasses } = await import('../src/experiment-policy.ts');
  stub.goal.experiment=addPasses(startExperiment({objective:'Dusk sky', criteria:['warm dusk']}, {now:Date.now(), move:null, image_path:'before.png', known_pass_ids:[]}), [{id:'p1'},{id:'p2'}]);
  const reverted=await stub.applyExperimentVerdict('revert', {better:0.1});
  assert.deepEqual(rejected, ['p1','p2']); assert.deepEqual(reverted.reverted_pass_ids, ['p1','p2']);
  assert.equal(stub.goal.experiment, null); assert.equal(stub.goal.experiments[0].status, 'reverted');
  // Luna off: no comparison, the recommendation is keep; in Agent mode the artist gets the card.
  stub.mode='agent'; stub.goal.experiment=startExperiment({objective:'Loose crowd', criteria:['loose marks']}, {now:Date.now(), move:1, image_path:'before.png', known_pass_ids:[]});
  const asked=await stub.experimentCheckpoint();
  assert.equal(asked.recommendation, 'keep'); assert.equal(stub.goal.experiment.status, 'decided');
  assert.deepEqual(stub.goal.question.options, ['Keep the experiment','Revert the experiment']);
  assert.ok(events.some(e=>e.type==='question'));
});
