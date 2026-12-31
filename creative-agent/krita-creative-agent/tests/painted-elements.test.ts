// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {lineage, paintedElements} from '../src/painted-elements.ts';

const canvas = {width:1000,height:500,target:0};
const refs = [{id:'man',name:'man.png',source:{edited_from:'original'}},{id:'original',source:{edited_from:'man'}}];
const layers = [
  {layer_id:'left',title:'Left — silhouette',bounds:[150,150,100,200] as [number,number,number,number]},
  {layer_id:'right',title:'Right — silhouette',bounds:[700,150,200,300] as [number,number,number,number]},
];
const plan = {reference_id:'pair',source_ids:['ground','man'],appearances:[
  {name:'far man',source:2,foot:[.2,.7] as [number,number],depth:.3,height:.4},
  {name:'near man',source:2,foot:[.8,.9] as [number,number],depth:.8,height:.6},
]};
const jobs = layers.map(l=>({id:l.layer_id,layer_ids:[l.layer_id],status:'complete',recipe:{reference_id:'man',target:l.bounds}}));

test('one source can own two distinct appearances and lineage follows edits without cycling',()=>{
  assert.deepEqual(lineage(['pair'],refs,plan),['pair','ground','man','original']);
  const records=paintedElements(2,canvas,layers,jobs,refs,plan);
  assert.deepEqual(records.map(e=>[e.name,e.depth,e.layer_ids,e.source_ids]),[
    ['far man',.3,['left'],['man','original']],['near man',.8,['right'],['man','original']]]);
});

test('incomplete, unmatched and ambiguous placements never fabricate a depth or a native subject',()=>{
  const left=layers.slice(0,1);
  const job=jobs[0]!;
  assert.deepEqual(paintedElements(2,canvas,left,[{...job,status:'painting'}],refs,plan),[]);
  const mismatch={...job,recipe:{reference_id:'man',target:[300,20,70,80]}};
  assert.deepEqual(paintedElements(2,canvas,left,[mismatch],refs,plan),[]);
  const one={...plan,appearances:plan.appearances.slice(0,1)};
  assert.equal(paintedElements(2,canvas,left,[mismatch],refs,one)[0]?.depth,undefined);
  const ambiguous={...plan,appearances:[...one.appearances,...one.appearances]};
  assert.deepEqual(paintedElements(2,canvas,left,[job],refs,ambiguous),[]);
});
