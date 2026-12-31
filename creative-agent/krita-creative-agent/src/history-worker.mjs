// SPDX-License-Identifier: GPL-3.0-or-later
import {workerData} from 'node:worker_threads';
import {mkdtemp,rm,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {Surreal} from 'surrealdb';
import {createNodeEngines} from '@surrealdb/node';

const {port,dir}=workerData;
const db=new Surreal({engines:createNodeEngines()});
let temp;
async function execute({op,items}) {
  if(op==='open') {
    let target=dir;
    // The native URL parser treats percent escapes in Application Support literally.
    if(process.platform!=='win32' && /[^A-Za-z0-9_./-]/.test(dir)) {
      temp=await mkdtemp('/tmp/toska-history-');
      target=join(temp,'store');
      await symlink(dir,target,'dir');
    }
    await db.connect('surrealkv://'+target);
    await db.use({namespace:'toska',database:'history'});
    await db.query('DEFINE TABLE IF NOT EXISTS document SCHEMALESS; DEFINE TABLE IF NOT EXISTS catalog SCHEMALESS; DEFINE TABLE IF NOT EXISTS asset SCHEMALESS');
  } else if(op==='close') {
    try {await db.close();} finally {if(temp) await rm(temp,{recursive:true,force:true});}
  } else if(op==='catalog') {
    return (await db.query('SELECT VALUE payload FROM catalog'))[0];
  } else if(op==='commit') {
    await db.query(`BEGIN TRANSACTION;
      FOR $row IN $items {
        IF $row.remove {
          DELETE type::record('catalog',$row.key);
          FOR $part IN $row.parts ?? [] { DELETE type::record('asset',$part); };
        }
        ELSE { UPSERT type::record('catalog',$row.key) SET payload=$row.payload; };
      }; COMMIT TRANSACTION;`,{items});
  } else if(op==='blob') {
    const [key,data]=items;
    if(data!==undefined) await db.query("UPSERT type::record('asset',$key) SET content=$data",{key,data});
    return (await db.query("SELECT VALUE content FROM ONLY type::record('asset',$key)",{key}))[0];
  } else if(op==='keys') {
    return (await db.query('SELECT VALUE record::id(id) FROM document'))[0];
  } else if(op==='delete') {
    await db.query("DELETE array::map($items, |$k| type::record('document',$k))",{items});
  } else {
    if(op==='put') await db.query(`BEGIN TRANSACTION;
      FOR $item IN $items {
        UPSERT type::record('document',$item.digest) SET owner=$item.owner, body=$item.body;
      }; COMMIT TRANSACTION;`,{items});
    const keys=items.map(v=>v.digest);
    return (await db.query("SELECT record::id(id) AS digest, body FROM array::map($keys, |$k| type::record('document',$k))",{keys}))[0];
  }
}
port.on('message',async msg=>{
  try {port.postMessage({value:await execute(msg)});}
  catch(error) {port.postMessage({error:String(error.message).slice(0,240)});}
  finally {
    Atomics.store(msg.signal,0,1);
    Atomics.notify(msg.signal,0);
    if(msg.op==='close') port.close();
  }
});
