// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {layoutPair} from '../src/native-layout.mjs';

const solid=(name,rgba)=>({name,image:{width:1,height:1,data:Buffer.from(rgba)}});
const request={sources:[solid('backdrop',[100,0,0,255]),solid('veil',[0,0,200,128])],
  width:8,height:4,request:'Place the veil',signal:new AbortController().signal};
const pixel=(image,x,y)=>[...image.data.subarray((y*image.width+x)*4,(y*image.width+x)*4+4)];
const background=[1,0,0,1,1];
const left=[background,[2,0,0,.5,1]], right=[background,[2,.5,0,.5,1]];

test('native placements preserve alpha and order with distinct framing',async()=>{
 const reader=async()=>({text:JSON.stringify({A:left,B:right})});
 const {options:[a,b],fallback}=await layoutPair({...request,reader});
 assert.equal(fallback,false);
 assert.deepEqual(pixel(a.image,1,1),[50,0,100,255]);
 assert.deepEqual(pixel(a.image,7,2),[100,0,0,255]);
 assert.deepEqual(pixel(b.image,7,2),[50,0,100,255]);
 assert.deepEqual(pixel(b.image,1,1),[100,0,0,255]);
});

test('invalid layouts cannot drop a source, duplicate one, use a path or pass rectangles outside the image',async()=>{
 for (const A of [[background], [background,background], [background,['/tmp/x',0,0,.5,.5]],
    [background,[2,0,.5,1,1]], [background,[2,.7,.3,-.1,.4]],left]) {
  const reader=async()=>({text:JSON.stringify({A,B:left})});
  const result=await layoutPair({...request,reader});
  assert.equal(result.fallback,true);
  assert.notDeepEqual(result.options[0].image.data,result.options[1].image.data);
 }
});

test('an interrupted visual planner cannot publish a fallback preview',async()=>{
 const ctrl=new AbortController();
 const reader=async()=>{ ctrl.abort(); throw new Error('stopped'); };
 await assert.rejects(layoutPair({...request,reader,signal:ctrl.signal}),{name:'AbortError'});
});

test('an explicit reference target or a palette does not trigger a new layout',async()=>{
 const {previewTurn}=await import('../src/preview-pair.mjs');
 for (const ref of [{purpose:'exact_target'},{purpose:'palette'},{roles:['exact_target']},{purpose:'starting_image'},{roles:['brushwork']}]) {
  const runtime={study:{references:[{role:'reference',...ref},{role:'reference'}]},goal:{}};
  assert.equal(await previewTurn(runtime,{text:'paint the scene',command:{}}),false);
 }
});

test('opaque subjects use the proposed source silhouette instead of a pasted rectangle',async()=>{
 const reader=async()=>({text:JSON.stringify({A:left,B:right,subjects:{2:[[.1,.5],[.5,.1],[.9,.5],[.5,.9]]}})});
 const sources=[request.sources[0],{name:'figure',image:{width:100,height:100,data:Buffer.alloc(40000,255)}}];
 const {options:[a]}=await layoutPair({...request,width:200,height:100,sources,reader});
 assert.deepEqual(pixel(a.image,5,5),[100,0,0,255]);
 assert.deepEqual(pixel(a.image,50,50),[255,255,255,255]);
 assert.equal(a.layout[1][5].length,4);
});
