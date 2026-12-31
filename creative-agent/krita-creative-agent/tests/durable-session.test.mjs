// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runDurableTurn, inspectDurableTurn} from '../src/durable-session.mjs';

async function fixture(t){
 const directory=await mkdtemp(join(tmpdir(),'toska-turn-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 return {directory,requestId:'request-1',phase:'agent',stage:'edges',revision:1};
}
test('a settled durable turn survives reopen without another model or tool call',async t=>{
 const opts=await fixture(t);let calls=0;
 const run=async()=>{calls++};
 assert.equal(await runDurableTurn(opts,run),'completed');
 assert.equal(await runDurableTurn(opts,run),'duplicate');
 assert.equal(calls,1);
 assert.equal(await inspectDurableTurn(opts.directory),null);
});
test('a concurrent writer cannot run the same painting',async t=>{
 const opts=await fixture(t);
 await runDurableTurn(opts,async()=>{
  await assert.rejects(runDurableTurn(opts,async()=>assert.fail()),/already running/);
 });
});
test('failed turns do not replay their side effects',async t=>{
 const opts=await fixture(t);
 await assert.rejects(runDurableTurn(opts,async()=>{throw Error('local problem')}),/local problem/);
 await assert.rejects(runDurableTurn(opts,async()=>assert.fail()),/previously failed/);
});

import {spawnSync} from 'node:child_process';
import {acknowledgeDurableTurn} from '../src/durable-session.mjs';

test('a process killed inside a turn leaves a paused checkpoint and cannot repeat a write',async t=>{
 const opts=await fixture(t);
 const code=`import {runDurableTurn} from '${new URL('../src/durable-session.mjs',import.meta.url)}';
 await runDurableTurn(${JSON.stringify(opts)},async()=>process.kill(process.pid,'SIGKILL'));`;
 const child=spawnSync(process.execPath,['--input-type=module','-e',code],{timeout:15000,encoding:'utf8'});
 assert.equal(child.signal,'SIGKILL',child.stderr);
 const pending=await inspectDurableTurn(opts.directory);
 assert.equal(pending.stage,'edges');
 await assert.rejects(runDurableTurn(opts,async()=>assert.fail()),/Resume/);
 assert.deepEqual(await inspectDurableTurn(opts.directory),pending);
 await assert.rejects(acknowledgeDurableTurn(opts.directory,'wrong-id'),/changed/);
 await acknowledgeDurableTurn(opts.directory,pending.taskId);
 await assert.rejects(runDurableTurn(opts,async()=>assert.fail()),/previously interrupted/);
 assert.equal(await runDurableTurn({...opts,requestId:'fresh'},async()=>{}),'completed');
});

test('loading durable storage leaves the companion error channel clean',async t=>{
 const opts=await fixture(t);
 const result=spawnSync(process.execPath,['--input-type=module','-e',
  `const {runDurableTurn}=await import('${new URL('../src/durable-session.mjs',import.meta.url)}');
   await runDurableTurn(${JSON.stringify(opts)},async()=>{});`],{encoding:'utf8',timeout:15000});
 assert.equal(result.status,0,result.stderr);
 assert.equal(result.stderr,'');
});

test('a legacy completed receipt migrates once without replay',async t=>{
 const opts=await fixture(t);
 const {DatabaseSync}=await import('node:sqlite');
 const {createHash}=await import('node:crypto');
 const key=createHash('sha256').update(opts.requestId).digest('hex');
 const file=join(opts.directory,'durable.sqlite');
 const db=new DatabaseSync(file);
 db.exec("CREATE TABLE documents(id,kind,retired_at); INSERT INTO documents VALUES(7,'toska.turns',NULL); CREATE TABLE document_revisions(document_id,seq,kind,version,content)");
 db.prepare("INSERT INTO document_revisions VALUES(7,4,'base',1,?)").run(JSON.stringify({pending:null,receipts:{[key]:'completed'}}));
 db.close();
 assert.equal(await runDurableTurn(opts,async()=>assert.fail()),'duplicate');
 await rm(file);
 assert.equal(await runDurableTurn(opts,async()=>assert.fail()),'duplicate');
});
