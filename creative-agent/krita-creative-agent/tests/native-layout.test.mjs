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

test('repeated appearances use ground contact, projected height and stable far-to-near ordering', async()=>{
 const far={source:2,name:'figure beyond',depth:.2,foot:[.5,.6],horizon:.4,heightAtBottom:.6};
 const near={...far,name:'figure beside',depth:.9,foot:[.5,.8]};
 const reader=async()=>({text:JSON.stringify({A:[background,near,far],B:[background,near,{...far,foot:[.2,.6]}]})});
 const {options:[a],fallback}=await layoutPair({...request,reader,width:200,height:100});
 assert.equal(fallback,false);
 assert.deepEqual(a.appearances.map(p=>p.name),['figure beyond','figure beside']);
 assert.deepEqual(a.layout.map(row=>row.map(n=>Math.round(n*100))),[[100,0,0,100,100],[200,45,40,10,20],[200,40,40,20,40]]);
 assert.deepEqual(pixel(a.image,100,79),[50,0,100,255]);
 assert.deepEqual(pixel(a.image,100,80),[100,0,0,255]);
});

test('malformed geometry cannot multiply unlabelled sources or push a subject off the page', async()=>{
 const ok={source:2,name:'near',depth:.8,foot:[.5,.8],height:.4};
 for(const bad of [ok,{...ok,name:'far',source:1},{...ok,name:'far',foot:[0,.4]},{...ok,name:'far',depth:4},
   {...ok,name:'far',horizon:.9,heightAtBottom:.4},{...ok,name:'far',foot:[.4,.2],height:.8}]) {
  const reader=async()=>({text:JSON.stringify({A:[background,ok,bad],B:left})});
  assert.equal((await layoutPair({...request,reader})).fallback,true);
 }
});

test('depth order controls occlusion regardless of model row order',async()=>{
 const far={source:2,name:'back',depth:0,foot:[.5,.75],height:.5};
 const near={...far,source:3,name:'front',depth:1};
 const reader=async()=>({text:JSON.stringify({A:[background,near,far],B:[background,{...near,foot:[.75,.75]},far]})});
 const sources=[...request.sources,solid('front',[1,240,2,255])];
 const {options:[a,b]}=await layoutPair({...request,width:100,height:100,sources,reader});
 assert.deepEqual(pixel(a.image,50,50),[1,240,2,255]);
 assert.deepEqual(pixel(b.image,49,50),[50,0,100,255]);
});

test('partial overlap uses the narrower projected width and updates both approved feet without mutating the plan',async()=>{
 const far={source:2,name:'behind',depth:.1,foot:[.7,.6],horizon:.4,heightAtBottom:.6};
 const near={...far,name:'front',depth:.9,foot:[.3,.8],overlap:.35};
 const reader=async()=>({text:JSON.stringify({A:[background,near,far],B:[background,far,{...near,foot:[.5,.8]}]})});
 const {options:[a],fallback}=await layoutPair({...request,reader,width:200,height:100});
 assert.equal(fallback,false);
 const [,back,front]=a.layout;
 assert.ok(Math.abs(front[1]+front[3]-back[1]-.035)<1e-8);
 for(const [i,row] of [back,front].entries()) assert.ok(Math.abs(a.appearances[i].foot[0]-row[1]-row[3]/2)<1e-8);
 assert.ok(a.appearances[0].foot[0]>a.appearances[1].foot[0]);
 for(const overlap of [-1,0,1,2,'0.1']){
   const invalid=async()=>({text:JSON.stringify({A:[background,far,{...near,overlap}],B:left})});
   assert.equal((await layoutPair({...request,reader:invalid})).fallback,true);
 }
});

test('a shared floor translates the pair together and ignores boxes under a different part of the scene',async()=>{
 const far={source:2,name:'behind',depth:.1,foot:[.4,.65],height:.18};
 const near={source:2,name:'front',depth:.9,foot:[.55,.72],height:.25,overlap:.35};
 for(const [box,expected] of [[[0,720,1000,1000],.7424],[[800,720,1000,1000],.65],[[0,980,1000,1000],.65],[null,.65]]) {
   const reader=async()=>({text:JSON.stringify({floor_bbox_2d:box,A:[background,near,far],B:[background,far,{...near,foot:[.7,.75]}]})});
   const {options:[a]}=await layoutPair({...request,reader,width:1200,height:799});
   assert.ok(Math.abs(a.appearances[0].foot[1]-expected)<1e-8);
   assert.ok(Math.abs(a.appearances[1].foot[1]-expected-.07)<1e-8);
   for(const [i,row] of a.layout.slice(1).entries()) assert.ok(Math.abs(a.appearances[i].foot[1]-row[2]-row[4])<1e-8);
 }
});
