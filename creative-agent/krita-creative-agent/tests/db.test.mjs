import { pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {openReadOnly} from '../src/db.mjs';
import {openHistory} from '../src/history.mjs';
import {openCatalog} from '../src/catalog.mjs';
import {DatabaseSync} from 'node:sqlite';

test('legacy reader never creates a database and rejects writes',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'legacy-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const path=join(dir,'old.sqlite');
 assert.throws(()=>openReadOnly(path));
 const fixture=new DatabaseSync(path);fixture.exec('CREATE TABLE notes(text)');fixture.close();
 const db=openReadOnly(path);
 try{assert.throws(()=>db.all("INSERT INTO notes VALUES ('test')"),/readonly/);}finally{db.close();}
});

test('nested catalog transactions publish all or nothing across restart',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'atomic-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const history=openHistory(dir),db=openCatalog(dir,history);
 try{
   db.put('settings',{key:'a',value:1});
   assert.throws(()=>db.transaction(()=>{
     db.put('settings',{key:'a',value:2});
     db.transaction(()=>db.put('settings',{key:'b',value:3}));
     throw Error('interrupt');
   }));
   assert.equal(db.get('settings','a').value,1);
 }finally{history.close();}
 const next=openHistory(dir);
 try{assert.deepEqual(openCatalog(dir,next).rows('settings'),[{key:'a',value:1}]);}finally{next.close();}
});

// A shell with NODE_NO_WARNINGS set (or --no-warnings in NODE_OPTIONS) hides every warning, so the
// child runs without them: the test is about what db.mjs silences, not about the developer's shell.
function quietless() {
  const env = { ...process.env }; delete env.NODE_NO_WARNINGS;
  if (env.NODE_OPTIONS) env.NODE_OPTIONS = env.NODE_OPTIONS.replace(/--no-warnings\b/g, '').trim();
  return env;
}

test('only the SQLite experimental warning is silenced', () => {
  const module = fileURLToPath(new URL('../src/db.mjs', import.meta.url));
  const run = spawnSync(process.execPath, ['--input-type=module', '-e',
    `const {openReadOnly}=await import(${JSON.stringify(pathToFileURL(module).href)});try{openReadOnly("/no-such-dir/toska.sqlite")}catch{}; process.emitWarning('other warning'); await new Promise(r => setTimeout(r, 50));`], { encoding: 'utf8', env: quietless() });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /SQLite/); assert.match(run.stderr, /other warning/);
});
