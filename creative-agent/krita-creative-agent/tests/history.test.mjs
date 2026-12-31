import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openHistory} from '../src/history.mjs';

test('local history round trip and scope check',t=>{
  const dir=mkdtempSync(join(tmpdir(),'history test '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let h=openHistory(dir);
  const ref=h.put(['abc'],'{"hello":"🌻"}');
  h.close();
  h=openHistory(dir);
  try {
    assert.equal(h.get(['abc'],ref),'{"hello":"🌻"}');
    assert.throws(()=>h.get(['other'],ref),/corrupt/);
    h.collect({transaction:fn=>fn(),rows:()=>[]});
    assert.throws(()=>h.get(['abc'],ref),/corrupt/);
  } finally {h.close();}
});

import {ProjectStore} from '../src/project-store.mjs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';

test('empty install, migration failure, restart and local-only history',async t=>{
  const root=mkdtempSync(join(tmpdir(),'history-upgrade-'));
  const options={projectRoot:join(root,'project'),dataDirectory:join(root,'data')};
  const store=new ProjectStore(options);
  const other=new ProjectStore({...options,dataDirectory:join(root,'other')});
  t.after(()=>{store.close();other.close();rmSync(root,{recursive:true,force:true});});
  assert.deepEqual(await store.list(),[]);
  const id=randomUUID(),where={chat:id,key:'sessions/1.jsonl'};
  await store.saveStudy({id,name:'Studio',references:[]},{messages:[{text:'local only'}]});
  const text=store.recordText(id);
  const entries=Array.from({length:75},(_,n)=>({text:'Painting '+n}));
  store.sessions.replace(where,entries);
  const dir=join(root,'data');
  assert.equal((await import('node:fs')).existsSync(join(dir,'records.sqlite')),false);
  const tables=['projects','chats','settings','sessions','session_entries','images','chat_images','entry_images','image_variants'];
  const raw=new DatabaseSync(join(dir,'records.sqlite'));
  for(const table of tables){
    const rows=store.db.rows(table);
    const keys=Object.keys(rows[0]??{unused:1});
    raw.exec('CREATE TABLE '+table+' ('+keys.join(',')+')');
    for(const r of rows)raw.prepare('INSERT INTO '+table+' VALUES('+keys.map(()=>'?').join(',')+')').run(...keys.map(k=>r[k]));
  }
  store.close();
  raw.prepare('UPDATE chats SET record=?').run(text);
  const put=raw.prepare('UPDATE session_entries SET entry=? WHERE seq=?');
  entries.forEach((e,i)=>put.run(JSON.stringify(e),i));
  raw.exec('PRAGMA user_version=3');
  put.run('{',68);
  rmSync(join(dir,'chat-history'),{recursive:true});
  rmSync(join(dir,'catalog-version'));
  await assert.rejects(store.initialize(),SyntaxError);
  assert.equal(raw.prepare('PRAGMA user_version').get().user_version,3);
  assert.equal(raw.prepare('SELECT record FROM chats').get().record,text);
  put.run(JSON.stringify(entries[68]),68);
  raw.close();
  await store.initialize();
  assert.equal(store.recordText(id),text);
  assert.ok(!store.db.get('chats',id).record.includes('local only'));
  assert.ok(!store.db.rows('session_entries')[0].entry.includes('Painting'));
  store.close();
  await store.initialize();
  assert.deepEqual(store.sessions.load(where),entries);
  assert.equal((await store.load(id)).goal.messages[0].text,'local only');
  assert.deepEqual(await other.list(),[]);
  assert.equal(other.sessions.has(where),false);
});
