// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {addFoundation} from '../src/foundation-elements.ts';
import {projectScene,validateLinks,neighborhood} from '../src/scene-graph.ts';
import {SceneStore} from '../src/scene-store.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
async function memory(t) {
  const root=await mkdtemp(join(tmpdir(),'scene data # '));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return new SceneStore(root);
}
const man={name:'Man',aliases:['traveller'],move:2,layer_ids:['ink'],bounds:[557,179,85,304],source_ids:['man.png','stock'],depth:.9,depth_source:'placement'};
const door={name:'Door',aliases:[],move:1,layer_ids:[],bounds:[590,220,128,205]};
const shadow={name:'Shadow',aliases:[],move:3,layer_ids:['shade'],bounds:[539,460,120,22]};
const scene=[door,man,shadow], refs=[{id:'man.png',source:{edited_from:'stock'}}];
const claim={from:'traveller',to:'Door',type:'IN_FRONT_OF',confidence:.85};
const moves=[{number:2,scene_links:validateLinks([claim],scene,2,'painter')},
  {number:3,scene_links:validateLinks([{from:'Man',type:'CASTS',to:'Shadow',confidence:.7}],scene,3,'painter')}];

test('visual evidence cannot assign layer ownership, guess ambiguous names, or speak for other moves',()=>{
  const invalid=[{type:'PAINTED_ON'},{type:'DERIVED_FROM'},{type:'LEFT_OF] DELETE n'},{confidence:-1},{confidence:'1'},
    {confidence:Infinity},{to:'Man'},{from:'Unknown'},{to:'missing'}];
  assert.deepEqual(validateLinks(invalid.map(v=>({...claim,...v})),scene,2,'finder'),[]);
  assert.deepEqual(validateLinks([claim],scene,3,'painter'),[]);
  assert.deepEqual(validateLinks([claim],[...scene,{...door,aliases:['traveller']}],2,'painter'),[]);
  assert.equal(validateLinks([claim,{...claim,confidence:.5}],scene,2,'painter')[0].confidence,.85);
});

test('Finder keeps an observed relationship but cannot invent an unknown endpoint',()=>{
  const claims=[];
  const elements=addFoundation([],JSON.stringify([{name:'Lamp',bbox_2d:[0,0,100,120],relations:[
    {type:'LEFT_OF',to:'Door',confidence:.97},{type:'CASTS',to:'Light',confidence:.2}]},
    {name:'Door',bbox_2d:[300,0,500,800]}]),{width:1200,height:800,target:0},1,['stock'],claims);
  const links=validateLinks(claims,elements,1,'finder');
  assert.equal(links.length,1); assert.equal(links[0].origin,'finder');
  assert.deepEqual(links[0].to,'Door');
});

test('queries show incoming and outgoing dependencies, assets and layers. Undo and replacement remove stale links',async t=>{
  const queryScene=(...args)=>store.query('owner',null,...args);
  const store=await memory(t);
  const run=async(els,history,subject,hops=1)=>(await queryScene(els,history,refs,{subject,hops})).edges.map(e=>e.type);
  assert.deepEqual(await run(scene,moves,'Door'),['IN_FRONT_OF','CREATED_IN']);
  assert.ok((await run(scene,moves,'Door',2)).includes('CASTS'));
  const lineage=await queryScene(scene,moves,refs,{subject:'Man',hops:2});
  assert.ok(lineage.edges.some(e=>e.type==='DERIVED_FROM' && lineage.nodes.find(n=>n.id===e.src)?.kind==='Asset'));
  const types=await run(scene,moves,'traveller');
  for(const t of ['CASTS','PAINTED_ON','IN_FRONT_OF','DERIVED_FROM']) assert.ok(types.includes(t));
  assert.ok(!(await run(scene,[moves[0],{...moves[1],status:'undone'}],'Man')).includes('CASTS'));
  assert.ok(!(await run([{...door,move:5},man],moves,'Man')).includes('IN_FRONT_OF'));
  assert.deepEqual((await queryScene([],moves,refs,{subject:'Man'})).subjects,[]);
});

test('query limits bound large layer histories',async t=>{
  const result=await (await memory(t)).query('owner',null,[{...man,layer_ids:Array.from({length:1500},(_,i)=>String(i))}],[],refs,{subject:'Man'});
  assert.equal(result.truncated,true);assert.equal(result.edges.length,48);
});

test('embedded graph agrees with local traversal after reopening, including hostile display names',async t=>{
  const store=await memory(t);
  const elements=[...scene,{...door,name:"雨') DELETE n //",layer_ids:['art']}];
  const record={study:{elements,references:refs},goal:{moves}};
  const packed=await store.stage(record,'owner');
  const graph=projectScene(elements,moves,refs);
  assert.deepEqual(await store.expand(structuredClone(packed),'owner'),record);
  await assert.rejects(store.expand(structuredClone(packed),'other'),/missing/);
  for(const name of ['Door','Man','Shadow',"雨') DELETE n //"]) {
    const expected=neighborhood(graph,name,2,id=>graph.edges.filter(e=>e.src===id||e.dst===id));
    assert.deepEqual(await store.query('owner',packed.scene_revision,elements,moves,refs,{subject:name,hops:2}),{backend:'surrealdb',...expected});
  }
  await store.discard('owner',packed.scene_revision);
  await assert.rejects(store.expand(packed,'owner'),/missing/);
});
