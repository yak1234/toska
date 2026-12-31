import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {SceneStore} from '../src/scene-store.mjs';
import {episodes} from '../src/scene-recall.ts';

async function fixture(t) {
 const dir=await mkdtemp(join(tmpdir(),'scene memory #'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return new SceneStore(dir);
}
const door={name:'Blue doorway',move:1,aliases:['blue entrance'],layer_ids:['base'],bounds:[10,10,80,230],source_ids:['adapted']};
const man={name:'Man',move:2,aliases:[],layer_ids:['coat'],bounds:[50,28,50,196],depth:.42,depth_source:'finder'};
const elements=[door,man,...Array.from({length:34},(_,i)=>({...door,move:4,name:'Chair '+i,aliases:[],bounds:[300,320,10,10],source_ids:[]}))];
const references=[{id:'adapted',source:{edited_from:'stock'}}];
const moves=[{number:1,request:'Each doorway needs distinct detail',status:'kept',skill_execution:{applied:['reference-transfer']}},
 {number:2,request:'Paint man',status:'kept',scene_links:[{from:'Man',to:door.name,fromMove:2,toMove:1,type:'IN_FRONT_OF',origin:'finder',confidence:.7}]},
 {number:3,status:'undone',request:'Blue doorway',summary:'Copied distorted arch',correction:'Avoid the generated extra hinge'},
 {number:4,retry_of:3,status:'kept',request:'Doorway hinge'},
 ...[5,6,7,8].map(number=>({number,status:'ready',request:'Sky'}))];
const record={study:{elements,references},goal:{moves}};
test('search uses native full text, actual links, lineage and old corrections, refreshes after edits',async t=>{
 const store=await fixture(t),{scene_revision:rev}=await store.stage(record,'a');
 const search=(query,opts={},current=elements)=>store.recall('a',rev,current,moves,references,{query,...opts});
 const r=await search('blue entrance');
 assert.equal(r.backend,'surrealdb');
 assert.deepEqual(r.elements.map(e=>e.name),[door.name,'Man']);
 assert.ok(r.elements[0].why.includes('full_text'));
 assert.equal(r.elements[0].depth,undefined);
 assert.equal(r.elements[1].depth,.42);
 assert.equal(r.elements[1].links[0].confidence,.7);
 assert.deepEqual(r.elements[0].source_ids,['adapted','stock']);
 assert.equal(r.past[0].status,'undone');
 assert.equal(r.past[0].correction,moves[2].correction);
 assert.deepEqual(r.past.find(p=>p.move===1).techniques,['reference-transfer']);
 assert.ok(!JSON.stringify(r.elements).includes('distorted'));
 assert.equal((await search('chair')).ambiguous,true);
 const changed=await search('man',{},[{...man,bounds:[0,2,5,5]}]);
 assert.equal(changed.backend,'local');assert.equal(changed.elements[0].links.length,0);
 assert.deepEqual(changed.elements[0].bounds,[0,2,5,5]);
 const overlap=await store.recall('a',rev,[door,man],[],references,{query:'unrelated',region:[11,11,1,1]});
 assert.deepEqual(overlap.elements[1].why,['overlap']);assert.deepEqual(overlap.elements[1].links,[]);
 assert.equal((await search('unrelated',{depth:.42})).elements[0].name,'Man');
 assert.equal((await search('unrelated',{layer:'coat'})).elements[0].name,'Man');
 assert.equal((await search("x' DELETE scene_edge; --")).elements.length,0);
 assert.equal((await search('blue')).backend,'surrealdb');
});
test('bounded history, stable retry identity and prompt budget',async t=>{
 const store=await fixture(t);
 const all=Array.from({length:150},(_,i)=>({number:i+1,status:'kept',request:'chair '+'古'.repeat(230)}));
 const events=episodes(all);
 assert.ok(events.length<=96 && Buffer.byteLength(JSON.stringify(events))<=65536);
 assert.equal(events[0].move,150);
 assert.equal(episodes(moves).find(m=>m.move===4).supersedes,3);
 const r=await store.recall('a',null,elements,all,[],{query:'chair'});
 assert.ok(r.truncated && r.elements.length<=8 && r.past.length<=4 && Buffer.byteLength(JSON.stringify(r))<=4096);
 assert.deepEqual(r,await store.recall('a',null,elements,all,[],{query:'chair'}));
});
test('notes are scoped, editable and revocable. Orphan cleanup respects published revisions',async t=>{
 const store=await fixture(t),separate=await fixture(t);
 const [note]=await store.guidance('A',{op:'save',scope:'project',text:'Distinct arches'});
 assert.deepEqual(await store.guidance('B'),[]);
 assert.deepEqual(await separate.guidance('A'),[]);
 await assert.rejects(store.guidance('B',{op:'forget',id:note.id}));
 await store.guidance('A',{op:'save',id:note.id,scope:'artist',text:'Use dry scumbling'});
 assert.deepEqual((await store.recall('b',null,[],[],[],{query:'dry'},'B')).guidance,['Use dry scumbling']);
 await store.guidance('B',{op:'forget',id:note.id});
 assert.deepEqual(await store.guidance('A'),[]);
 const packed=await store.stage(record,'a');
 const orphan=await store.stage(record,'b');
 await store.recover(new Set([packed.scene_revision]));
 await assert.rejects(store.expand(orphan,'b'),/missing/);
 assert.deepEqual(await store.expand(packed,'a'),record);
});
