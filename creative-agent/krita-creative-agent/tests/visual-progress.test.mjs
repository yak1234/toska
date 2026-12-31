// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {encodeRgba} from '../src/shapes/png.ts';
import {decodeRgba} from '../src/png-rgba.ts';
import {VisualProgress,previousProgress} from '../src/visual-progress.mjs';
import {finishProgress,startProgress,prepareProgress} from '../src/agent-progress.mjs';
import {StudioRuntime} from '../src/studio.mjs';
import {ProjectStore} from '../src/project-store.mjs';

const pixels=(a,b)=>({width:2,height:1,data:Uint8Array.from([a,0,0,255,b,0,0,255])});
const canvas={document_id:'room',width:20,height:10,revision:'before'};
const after={...canvas,revision:'after'};
const elements=[{name:'Chair',bounds:[0,0,10,10],move:1,source_ids:['A']},{name:'Table',bounds:[10,0,10,10],move:2,source_ids:['B']}];
const move={number:2,request:'Table',actions:1};
const request={canvas,after,beforePixels:pixels(1,0),afterPixels:pixels(1,2),move,elements,
  source:async id=>pixels(id==='A'?1:2,0)};
const fake=async(dir,inputs)=>inputs.map(x=>{
  const colour=typeof x==='string'?['','Chair','Table'].indexOf(x):decodeRgba(x).data[0];
  return [0,1,2].map(i=>Number(i===colour));
});
function temp(t) {
  const dir=mkdtempSync(join(tmpdir(),'clip-progress-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('aligns canvas pixels to previews, distinguishes asset identity and reuses identical evidence',async t=>{
  let calls=0;
  const service=new VisualProgress(temp(t),async(...args)=>{calls++;return fake(...args);});
  const first=await service.compare(request);
  assert.equal(first.rows[1].name,'Table');
  assert.equal(first.rows[1].source.delta,1);
  assert.equal(first.rows[2].unchanged,true);
  assert.deepEqual(await service.compare(request),first);
  assert.equal(calls,1);
  const swapped=await service.compare({...request,afterPixels:pixels(2,1)});
  assert.equal(swapped.rows[1].closer_source.name,'Chair');
  assert.equal(swapped.rows[2].closer_source.name,'Table');
});
test('no substitute scoring on failure or changed document and no unconfirmed setup',async t=>{
  const dir=temp(t),events=[];
  const service=new VisualProgress(dir,async()=>{throw Error('unavailable');});
  await assert.rejects(service.compare(request),/unavailable/);
  await assert.rejects(service.compare({...request,after:{...after,document_id:'elsewhere'}}),/Canvas changed/);
  const host={store:{stateDirectory:dir},mode:'agent',emit:e=>events.push(e)};
  await assert.rejects(prepareProgress(host,{}),/Confirm/);
  assert.equal(await startProgress(host,canvas),undefined);
  assert.match(events[0].message,/unavailable/);
});
test('the next Agent turn sees only kept evidence for this document after a SurrealDB restart',async t=>{
  const root=temp(t),store=new ProjectStore({projectRoot:root}),id=randomUUID();
  try {
    await store.initialize();
    const directory=store.studyDirectory(id);
    const study={id,name:'Bedroom',directory,target_document_id:'room',references:[],elements:elements.map(e=>({...e,layer_ids:[],aliases:[]}))};
    const currentMove={...move,status:'kept'};
    await store.saveStudy(study,{moves:[currentMove]});
    const image_path=join(directory,'after.png');
    writeFileSync(image_path,encodeRgba(request.afterPixels));
    const host={store,study,currentMove,decodeImage:decodeRgba,visualProgress:new VisualProgress(root,fake),
      bridge:{call:async()=>({...after,image_path})},emit:()=>{},lunaSignal:()=>new AbortController().signal};
    const start={study,canvas,beforePixels:request.beforePixels};
    await finishProgress(host,currentMove,start);
    assert.ok(currentMove.visual_progress);
    await store.saveStudy(study,{moves:[currentMove]});
    store.close();
    const {goal}=await store.load(id);
    assert.equal(previousProgress(goal.moves,'room').rows[1].intent.delta,1);
    assert.equal(previousProgress(goal.moves,'another'),undefined);
    const context={study,goal,store,executionPhase:'agent',searchScene:async()=>({elements:[],past:[],guidance:[]})};
    const messages=[{role:'user',content:'Inspect the table'}];
    const render=()=>StudioRuntime.prototype.sceneContext.call(context,messages);
    const outgoing=await render();
    assert.match(outgoing[0].content[0].text,/last_kept_visual_change/);
    assert.equal(messages[0].content,'Inspect the table');
    assert.equal(outgoing[0].content.at(-1).text,'Inspect the table');
    goal.moves[0].status='undone';
    assert.deepEqual(await render(),messages);
    assert.equal(previousProgress(goal.moves,'room'),undefined);
    delete currentMove.visual_progress;
    let revision=0;
    host.bridge.call=async()=>({...after,image_path,revision:++revision});
    await finishProgress(host,currentMove,start);
    assert.equal(currentMove.visual_progress,undefined);
  } finally {store.close();}
});
