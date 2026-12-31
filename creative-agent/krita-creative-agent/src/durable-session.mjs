// SPDX-License-Identifier: GPL-3.0-or-later
// Pi owns the model stream. Only Toska's request checkpoint and receipts
// survive it. Never replay a callback after it might have painted.
import {join} from 'node:path';
import {existsSync,realpathSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {openReadOnly} from './db.mjs';
import {openHistory} from './history.mjs';

const writers=new Set();
const name='turn-history';
function legacy(directory) {
  const path=join(directory,'durable.sqlite');
  if(!existsSync(path))return {pending:null,receipts:{}};
  const db=openReadOnly(path);
  try {
    const rows=db.all("SELECT id FROM documents WHERE kind='toska.turns' AND retired_at IS NULL");
    if(!rows.length&&!db.get('SELECT 1 FROM tasks LIMIT 1'))return {pending:null,receipts:{}};
    if(rows.length!==1)throw Error('Ambiguous legacy turn ledger.');
    const row=db.get('SELECT * FROM document_revisions WHERE document_id=? ORDER BY seq DESC LIMIT 1',rows[0].id);
    if(row?.kind!=='base'||row.version!==1)throw Error('Unsupported legacy turn checkpoint.');
    return JSON.parse(row.content);
  } finally {db.close();}
}

async function ledger(directory,body) {
  const path=realpathSync(directory);
  if(writers.has(path))throw Error('This conversation is already running.');
  writers.add(path);
  let handle;
  try {
    // SurrealKV holds its exclusive filesystem lock until this turn ends.
    handle=openHistory(path,name);
    const call=handle.engine.call;
    const rows=call('catalog');
    const state=rows.length===0?legacy(path):JSON.parse(rows[0]);
    if(rows.length>1||!state.receipts||!Object.hasOwn(state,'pending'))throw Error('Invalid turn checkpoint.');
    const save=()=>call('commit',[{key:'ledger',payload:JSON.stringify(state),remove:false}]);
    if(!rows.length)save();
    return await body(state,save);
  } finally {
    try {handle?.close();} finally {writers.delete(path);}
  }
}

export async function inspectDurableTurn(directory) {
  if(!existsSync(join(directory,name))&&!existsSync(join(directory,'durable.sqlite')))return null;
  return ledger(directory,state=>state.pending);
}

export async function acknowledgeDurableTurn(directory,taskId) {
  return ledger(directory,(state,save)=>{
    if(!taskId||state.pending?.taskId!==taskId)throw Error('The interrupted turn changed.');
    state.receipts[state.pending.key]='interrupted';
    state.pending=null;
    save();
  });
}

export async function runDurableTurn({directory,requestId,phase,stage=null,revision=null,canvasRevision=null},run) {
  if(!requestId)throw Error('Missing durable request ID.');
  const key=createHash('sha256').update(requestId).digest('hex');
  return ledger(directory,async(state,save)=>{
    if(state.pending)throw Error('Inspect the interrupted turn and select Resume.');
    const previous=state.receipts[key];
    if(previous==='completed')return 'duplicate';
    if(previous)throw Error('This turn previously '+previous+'. Review the canvas before continuing.');
    state.pending={taskId:randomUUID(),key,phase,stage,revision,canvasRevision};
    save();
    let outcome='failed';
    try {
      await run(async patch=>{Object.assign(state.pending,patch);save();});
      outcome='completed';
      return outcome;
    } finally {
      state.receipts[key]=outcome;
      state.pending=null;
      save();
    }
  });
}

export async function exportTurn(directory) {
  if(!existsSync(join(directory,name)))return legacy(directory);
  return ledger(directory,state=>state);
}
export async function importTurn(directory,checkpoint) {
  if(!checkpoint?.receipts||!Object.hasOwn(checkpoint,'pending'))throw Error('Invalid turn ledger.');
  return ledger(directory,(state,save)=>{
    state.pending=checkpoint.pending;
    state.receipts=checkpoint.receipts;
    save();
  });
}
