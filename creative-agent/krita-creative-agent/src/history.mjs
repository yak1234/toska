// SPDX-License-Identifier: GPL-3.0-or-later
import {Worker,MessageChannel,receiveMessageOnPort} from 'node:worker_threads';
import {mkdirSync,realpathSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';

// Pi's SessionManager commits synchronously. Keep the asynchronous engine on its
// own event loop and never publish a pointer until the bytes read back correctly.
const engines=new Map();
function connect(dir) {
  const {port1,port2}=new MessageChannel();
  const worker=new Worker(new URL('./history-worker.mjs',import.meta.url),{
    execArgv:[],workerData:{port:port2,dir},transferList:[port2]});
  worker.unref();
  let failure;
  worker.on('error',e=>{failure=e;});
  function call(op,items=[]) {
    if(failure) throw failure;
    const signal=new Int32Array(new SharedArrayBuffer(4));
    port1.postMessage({signal,op,items});
    if(Atomics.wait(signal,0,0,60000)==='timed-out') {
      failure=Error('History worker unavailable. No changes published.');
      worker.terminate();
      throw failure;
    }
    const {value,error}=receiveMessageOnPort(port1).message;
    if(error) throw Error('Toska history: '+error);
    return value;
  }
  try {call('open');} catch(error) {worker.terminate();throw error;}
  return {call,users:0};
}
function digest(owner,body) {
  return createHash('sha256').update(JSON.stringify(owner)).update('\0').update(body).digest('hex');
}
function document(owner,body) {return {owner,body,digest:digest(owner,body)};}
function pointer(item) {
  const scene_revision=item.owner.length===1 ? JSON.parse(item.body).scene_revision : undefined;
  // Only disposable QA profiles need a live tool-call projection for the external test driver.
  let message;
  if(process.env.TOSKA_QA_TOOL_INDEX==='1' && item.owner.length===3) {
    const m=JSON.parse(item.body)?.message;
    if(m?.role==='assistant' && Array.isArray(m.content))
      message={role:m.role,content:m.content.filter(p=>p?.type==='toolCall')};
  }
  return JSON.stringify({history:item.digest,bytes:Buffer.byteLength(item.body),scene_revision,message});
}
export function openHistory(directory) {
  const path=join(directory,'chat-history');
  mkdirSync(path,{recursive:true,mode:0o700});
  const dir=realpathSync(path);
  const engine=engines.get(dir) ?? connect(dir);
  engines.set(dir,engine);
  engine.users++;
  function checked(op,items) {
    const found=new Map(engine.call(op,items).map(r=>[r.digest,r.body]));
    return items.map(item=>{
      const body=found.get(item.digest);
      if(typeof body!=='string'||digest(item.owner,body)!==item.digest)
        throw Error('Missing or corrupt Toska history. Restore chat-history with its matching records index.');
      return body;
    });
  }
  let closed=false;
  return {
    close() {
      if(closed) return;
      closed=true;
      if(!--engine.users) {engines.delete(dir);engine.call('close');}
    },
    put(owner,body) {
      const item=document(owner,body);
      checked('put',[item]);
      return pointer(item);
    },
    get(owner,text) {
      return checked('read',[{owner,digest:JSON.parse(text).history}])[0];
    },
    entries(rows) {
      const out=[];
      for(let i=0;i<rows.length;i+=64) {
        const batch=rows.slice(i,i+64);
        const values=checked('read',batch.map(r=>({owner:[r.chat_id,r.key,r.seq],digest:JSON.parse(r.entry).history})));
        out.push(...batch.map((r,j)=>({...r,entry:values[j]})));
      }
      return out;
    },
    migrate(db,publish=true,verifyOnly=false) {
      const existing=new Set(engine.call('keys'));
      if(existing.size && !db.all('SELECT 1 FROM chats LIMIT 1').length && !db.all('SELECT 1 FROM session_entries LIMIT 1').length)
        throw Error('Existing history without a matching records index. Restore the matching backup.');
      for(const [source,column] of [['chats','record'],['session_entries','entry']]) {
        let last=null;
        for(;;) {
          const rows=db.all('SELECT rowid,* FROM '+source+' WHERE (? IS NULL OR rowid>?) ORDER BY rowid LIMIT 64',last,last);
          if(!rows.length) break;
          const items=rows.map(r=>document(source==='chats'?[r.id]:[r.chat_id,r.key,r.seq],r[column]));
          const missing=items.filter(r=>!existing.has(r.digest));
          if(verifyOnly && missing.length) throw Error("Incomplete history");
          if(missing.length) checked('put',missing);
          if(missing.length<items.length) checked('read',items.filter(r=>existing.has(r.digest)));
          if(publish) rows.forEach((r,i)=>db.run('UPDATE '+source+' SET '+column+'=? WHERE rowid=?',pointer(items[i]),r.rowid));
          last=rows.at(-1).rowid;
        }
      }
    },
    collect(db) {
      db.transaction(()=>{
        const live=new Set(db.all("SELECT json_extract(record,'$.history') AS k FROM chats UNION ALL SELECT json_extract(entry,'$.history') AS k FROM session_entries").map(r=>r.k));
        const keys=new Set(engine.call('keys'));
        for(const k of live) {
          if(!keys.delete(k)) throw Error('Missing Toska history. Restore chat-history with its matching records index.');
        }
        const dead=[...keys];
        for(let i=0;i<dead.length;i+=256) engine.call('delete',dead.slice(i,i+256));
      });
    }
  };
}
