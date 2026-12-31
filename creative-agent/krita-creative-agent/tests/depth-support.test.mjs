// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutPair} from '../src/native-layout.mjs';
import {settleSubjects} from '../src/depth/support.ts';
import {inferDepth} from '../src/depth/index.ts';
import {piReader} from '../src/folder-study.ts';

function surface(start=.7) {
  const width=200,height=200;
  return {width,height,data:Float32Array.from({length:width*height},(_,i)=>Math.max(start,Math.floor(i/width)/height))};
}
const ground=[1,0,0,1,1];
const person={source:2,name:'visitor',depth:.4,height:.22,foot:[.45,.67]};
const other={source:3,name:'guide',depth:.7,height:.28,foot:[.6,.78]};
const image={width:1,height:1,data:Buffer.from([40,60,80,255])};
function request(subjects,estimateDepth,box=[0,630,1000,1000]) {
  const list=[ground,...subjects];
  const plans={A:list,B:[ground,{...subjects[0],foot:[.3,.69]},...subjects.slice(1)],floor_bbox_2d:box};
  return {width:320,height:200,request:'Arrange the visitors',signal:new AbortController().signal,
    sources:Array.from({length:subjects.length+1},(_,i)=>({name:String(i),image})),
    reader:async()=>({text:JSON.stringify(plans)}),estimateDepth};
}

test('single and distinct upright subjects use one map for both previews and retain their geometry',async()=>{
  for(const subjects of [[person],[person,other]]){
    let calls=0;
    const result=await layoutPair(request(subjects,async frame=>{
      calls++;
      assert.equal(frame.width,320);
      return surface();
    }));
    assert.equal(calls,1);
    assert.equal(result.depthStatus,'adjusted');
    for(const option of result.options){
      const [{foot}]=option.appearances;
      assert.ok(foot[1]>.7 && foot[1]<.78);
      for(const [i,a] of option.appearances.entries()){
        const [,x,y,w,h]=option.layout[i+1];
        assert.equal(a.height,subjects[i].height);
        assert.ok(Math.abs(y+h-a.foot[1])<1e-8);
        assert.ok(Math.abs(x+w/2-a.foot[0])<1e-8);
      }
    }
    if(subjects.length===2)assert.ok(Math.abs(result.options[0].appearances[1].foot[1]-result.options[0].appearances[0].foot[1]-.11)<1e-8);
  }
});

test('invalid maps, missing support and worker failure preserve the original preview',async()=>{
  const expected=await layoutPair(request([person]));
  for(const map of [surface(1),surface(.5),surface(.81),{...surface(),width:1},{...surface(),data:surface().data.fill(NaN)}]){
    const result=await layoutPair(request([person],async()=>map));
    assert.deepEqual(result.options,expected.options);
  }
  const result=await layoutPair(request([person],async()=>{throw Error('unavailable')}));
  assert.equal(result.depthStatus,'unavailable');
  assert.deepEqual(result.options,expected.options);
  let calls=0;
  await layoutPair(request([person],async()=>{calls++;return surface()},null));
  assert.equal(calls,0);
});

test('never clip the front subject, move an already grounded group, or override calibrated heights',async()=>{
  const plan=(await layoutPair(request([person,{...other,foot:[.7,.99]}]))).options[0];
  const before=structuredClone(plan.appearances);
  assert.equal(settleSubjects({rows:plan.layout,appearances:plan.appearances},surface()),false);
  assert.deepEqual(plan.appearances,before);
  let calls=0;
  const calibrated={...person,height:undefined,horizon:.4,heightAtBottom:.6};
  await layoutPair(request([calibrated],async()=>{calls++;return surface()}));
  assert.equal(calls,0);
});

test('aborting local depth cancels the preview and an already cancelled request cannot start a worker',async()=>{
  const c=new AbortController();
  const args=request([person],async()=>{c.abort();return surface()});
  await assert.rejects(layoutPair({...args,signal:c.signal}),{name:'AbortError'});
  assert.throws(()=>inferDepth('',image,c.signal),{name:'AbortError'});
});

test('layout response budget respects the selected model and refuses truncated geometry',async()=>{
  for(const [maxTokens,expected] of [[8192,8192],[65536,32768],[undefined,32768]]){
    const budgets=[];
    const read=piReader({completeSimple:async(_,__,options)=>{
      budgets.push(options.maxTokens);
      return {content:[{type:'text',text:'{}'}],stopReason:'length'};
    }},{provider:'mock',id:'vision',input:['image'],maxTokens});
    const input={images:[],prompt:'plan',signal:new AbortController().signal};
    await assert.rejects(read({...input,layout:true}),/truncated_reply/);
    await read(input);
    assert.deepEqual(budgets,[expected,600]);
  }
});
