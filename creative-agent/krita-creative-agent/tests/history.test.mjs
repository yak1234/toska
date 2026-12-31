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
    h.collect({transaction:fn=>fn(),all:()=>[]});
    assert.throws(()=>h.get(['abc'],ref),/corrupt/);
  } finally {h.close();}
});

import {ProjectStore} from '../src/project-store.mjs';
import {DatabaseSync} from '../src/db.mjs';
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
  const path=store.db.path;
  store.close();
  // Recreate the original v3 inline layout and inject an interruption mid-upgrade.
  const raw=new DatabaseSync(path);
  raw.prepare('UPDATE chats SET record=?').run(text);
  const put=raw.prepare('UPDATE session_entries SET entry=? WHERE seq=?');
  entries.forEach((e,i)=>put.run(JSON.stringify(e),i));
  raw.exec(`PRAGMA user_version=3;
    CREATE TRIGGER interrupt BEFORE UPDATE ON session_entries WHEN NEW.seq=68
    BEGIN SELECT RAISE(ABORT,'interrupted'); END;`);
  rmSync(join(root,'data','chat-history'),{recursive:true});
  await assert.rejects(store.initialize(),/interrupted/);
  assert.equal(raw.prepare('PRAGMA user_version').get().user_version,3);
  assert.equal(raw.prepare('SELECT record FROM chats').get().record,text);
  raw.exec('DROP TRIGGER interrupt');
  raw.close();
  await store.initialize();
  assert.equal(store.recordText(id),text);
  assert.ok(!store.db.get('SELECT record FROM chats').record.includes('local only'));
  assert.ok(!store.db.get('SELECT entry FROM session_entries').entry.includes('Painting'));
  store.close();
  await store.initialize();
  assert.deepEqual(store.sessions.load(where),entries);
  assert.equal((await store.load(id)).goal.messages[0].text,'local only');
  assert.deepEqual(await other.list(),[]);
  assert.equal(other.sessions.has(where),false);
});
