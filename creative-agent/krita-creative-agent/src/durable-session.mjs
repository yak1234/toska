// SPDX-License-Identifier: GPL-3.0-or-later
// One durable task per Toska model turn. Pi Coding Agent still owns the model
// stream, extensions and tools within the turn. Never replay a partially run
// stream, which can have written layers or spent an image allowance.
import {openDatabase} from './db.mjs';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {createModels} from '@earendil-works/pi-ai/models';
import {Harness,createRegistry,defineExtension,defineTask,defineDoc} from '@earendil-works/pi-durable';


const ledger=defineDoc({
 kind:'toska.turns',version:1,scope:'conversation',history:'latest',fork:'initial',
 initial:()=>({pending:null,receipts:{}}),checkpointWhen:()=>true,
});
const database=directory=>join(directory,'durable.sqlite');
const keyFor=id=>createHash('sha256').update(id).digest('hex');

async function withHarness(directory,body){
 // The SQLite connection lock is released by the OS on process death. A second
 // writer must never recover a task that a live process is still executing.
 // Chord statically imports node:sqlite. Load after db.mjs has initialized
 // SQLite so the bundled Node 22 warning cannot enter the panel error channel.
 const {openNodeSqliteStorage}=await import('@earendil-works/pi-durable/storage/sqlite/node');
 const lock=openDatabase(join(directory,'durable-writer.sqlite'));
 let harness;
 try{
  try {lock.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');}
  catch(error){if(error.errcode===5)throw Error('This conversation is already running.');throw error;}
  const registry=createRegistry();
  let invoke, failure, root;
  const turn=defineTask({
   name:'toska.turn', version:1,initial:()=>({phase:'dispatch'}),
   phases:{async dispatch(task,runtime,ctx){
    let result='interrupted';
    if(invoke && invoke.id===task.id){
     const run=invoke.run;
     invoke=null;
     try{
      await run(async patch=>root.commit(async tx=>{
       const state=await tx.doc(ledger,root.id);
       if(state.pending?.taskId!==task.id)throw Error('Painting task changed during dispatch.');
       Object.assign(state.pending,patch);
      },ctx));
      result='completed';}
     catch(error){failure=error;result='failed';}
    }
    await runtime.commit(async tx=>{
     const state=await tx.doc(ledger,root.id);
     if(state.pending?.taskId!==task.id)throw Error('Unexpected painting task.');
     state.receipts[task.input.key]=result;
     state.pending=null;
     return {status:'terminal',outcome:{status:'completed',result}};
    },ctx);
   }},
   abort:(_task,runtime,ctx)=>runtime.commit(()=>({status:'terminal',outcome:{status:'aborted'}}),ctx),
  });
  registry.install(defineExtension({name:'toska',tasks:[turn]}));
  const storage=await openNodeSqliteStorage(database(directory));
  try { harness=await Harness.open(storage,{models:createModels(),registry},context); }
  catch(error){await storage.close(context);throw error;}
  root=await harness.root(context);
  return await body({
   snapshot:()=>harness.snapshot(ledger,root.id,context),
   async dispatch(input,run){
    const id=await root.commit(async tx=>{
     const state=await tx.doc(ledger,root.id);
     if(state.pending)throw Error('Inspect the interrupted turn and select Resume.');
     const previous=state.receipts[input.key];
     if(previous==='completed')return null;
     if(previous)throw Error('This turn previously '+previous+'. Review the canvas before continuing.');
     const taskId=await tx.createTask(turn,input,{ownership:{kind:'conversation'}});
     state.pending={taskId,...input};
     return taskId;
    },context);
    if(!id)return 'duplicate';
    invoke={id,run};
    const done=await harness.waitForTask(id,context);
    if(failure)throw failure;
    if(done.state.outcome.result!=='completed')throw Error('Painting turn did not complete.');
    return 'completed';
   },
   async retire(id){
    // A recovered task has no live callback. It can only mark itself interrupted.
    const task=await harness.waitForTask(id,context);
    if(task.state.outcome.result!=='interrupted')throw Error('Could not reconcile interrupted turn.');
   }
  });
 }finally{
  try{await harness?.close(context);}finally{lock.close();}
 }
}

export async function inspectDurableTurn(directory){
 if(!existsSync(database(directory)))return null;
 return withHarness(directory,async host=>(await host.snapshot()).pending);
}

export async function acknowledgeDurableTurn(directory,taskId){
 return withHarness(directory,async host=>{
  if(!taskId || (await host.snapshot()).pending?.taskId!==taskId)throw Error('The interrupted turn changed.');
  await host.retire(taskId);
 });
}

export async function runDurableTurn({directory,requestId,phase,stage=null,revision=null,canvasRevision=null},run){
 if(!requestId)throw Error('Missing durable request ID.');
 return withHarness(directory,host=>host.dispatch({key:keyFor(requestId),phase,stage,revision,canvasRevision},run));
}
