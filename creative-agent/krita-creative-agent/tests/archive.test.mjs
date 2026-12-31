import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import {journalSnapshot} from '../src/journal.mjs';
import {DatabaseSync} from 'node:sqlite';
import { ProjectStore } from '../src/project-store.mjs';
import { exportChats, importArchive } from '../src/archive.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const user = (text, extra = []) => ({ role: 'user', content: [{ type: 'text', text }, ...extra], timestamp: 1 });
const reply = text => ({ role: 'assistant', content: [{ type: 'text', text }], api: 'openai-completions', provider: 't', model: 'm',
  usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop', timestamp: 2 });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function machine(root, name) {
  const project = join(root, name, 'project'); await mkdir(project, { recursive: true });
  const store = new ProjectStore({ projectRoot: project, dataDirectory: join(root, name, 'data') }); await store.initialize();
  return { project, store };
}

test('a chat moves to another machine through one archive file', async t => {
  const root = await mkdtemp(join(tmpdir(), 'archive-'));
  const a = await machine(root, 'a'), b = await machine(root, 'b');
  // Close before deleting: after-hooks run in order, and Windows cannot delete an open database.
  t.after(async () => { a.store.close(); b.store.close(); await rm(root, { recursive: true, force: true }); });
  const id = randomUUID(), directory = a.store.studyDirectory(id);
  await mkdir(join(directory, '.previews'), { recursive: true });
  await writeFile(join(directory, 'reference-1.png'), 'reference bytes');
  await writeFile(join(directory, '.previews', 'view.jpg'), 'scratch');
  await writeFile(join(a.project, 'painting.kra'), 'art'); await writeFile(join(b.project, 'painting.kra'), 'art copy');
  await a.store.saveStudy({ id, directory, name: 'Kremlin', painting_file: 'painting.kra', references: [{ path: join(directory, 'reference-1.png') }] },
    { status: 'paused', brief: { objective: 'Warm dusk' } });
  const manager = a.store.sessions.managers().create(directory, join(directory, 'sessions'));
  manager.appendMessage(user('Paint it', [{ type: 'image', data: png, mimeType: 'image/png' }])); manager.appendMessage(reply('Painting.'));
  // The plugin's journal with recent writes still in its WAL file (its connection open).
  const journal = new DatabaseSync(join(directory, 'journal.sqlite'));
  journal.exec("PRAGMA journal_mode = WAL; PRAGMA user_version=1; CREATE TABLE operations (operation_id TEXT PRIMARY KEY,fingerprint,receipt,updated_at); CREATE TABLE passes(seq,entry); INSERT INTO operations VALUES ('op-1','fp','{}',1)");

  const archivePath = join(root, 'Kremlin.creative-agent-archive');
  assert.deepEqual((await exportChats(a.store, archivePath, { ids: [id] })).chats, 1);
  journal.close();
  assert.deepEqual((await readdir(root)).filter(n => n.startsWith('Kremlin')), ['Kremlin.creative-agent-archive'], 'one standalone file');
  const before = sha(await readFile(archivePath));
  const bytes=await readFile(archivePath);
  assert.equal(bytes.subarray(0,16).toString(),'TOSKA-ARCHIVE-2\n');
  const index=JSON.parse(bytes.subarray(-40-Number(bytes.readBigUInt64LE(bytes.length-8)),-40));
  assert.deepEqual(index.chats[0].files,[]);
  assert.equal(index.chats[0].chat_images.filter(r=>r.role==='reference').length,1);

  const report = await importArchive(b.store, archivePath);
  assert.deepEqual(report, { imported: [id], skipped: [], replaced: [] });
  assert.equal(sha(await readFile(archivePath)), before, 'importing never changes the archive');
  const record = await b.store.load(id);
  assert.equal(record.study.name, 'Kremlin'); assert.equal(record.paintingPath, join(b.project, 'painting.kra'));
  assert.equal(await readFile(record.study.references[0].path, 'utf8'), 'reference bytes');
  assert.ok(record.study.references[0].path.startsWith(b.store.studyDirectory(id)));
  assert.deepEqual((await b.store.list({ query: 'kremlin' })).map(c => c.id), [id], 'searchable after import');
  const reopened = b.store.sessions.managers().open(manager.getSessionFile().replace(a.store.chatsDirectory, b.store.chatsDirectory), join(b.store.studyDirectory(id), 'sessions'), b.store.studyDirectory(id));
  assert.deepEqual(reopened.buildSessionContext(), manager.buildSessionContext());
  assert.deepEqual(journalSnapshot(b.store.studyDirectory(id)).operations.map(r=>r.operation_id),['op-1']);
  assert(!(await readdir(b.store.studyDirectory(id))).some(n=>n.endsWith('.sqlite')));
  await assert.rejects(readdir(join(b.store.studyDirectory(id), '.previews')), { code: 'ENOENT' }, 'previews are scratch and stay behind');

  assert.deepEqual((await importArchive(b.store, archivePath)).skipped, [id], 'a chat already here is skipped');
  await b.store.saveStudy({ ...record.study, name: 'Changed here' }, record.goal);
  assert.deepEqual((await importArchive(b.store, archivePath, { replace: true })).replaced, [id]);
  assert.equal((await b.store.load(id)).study.name, 'Kremlin');
  assert.equal(b.store.db.rows('images').length, 2, 'the log image and the reference, each once');
});

test('a whole project exports; an unknown archive format is refused', async t => {
  const root = await mkdtemp(join(tmpdir(), 'archive-'));
  const a = await machine(root, 'a'); t.after(() => a.store.close());
  for (const name of ['One', 'Two']) { const id = randomUUID(); await a.store.saveStudy({ id, directory: a.store.studyDirectory(id), name, references: [] }, { status: 'draft' }); }
  const path = join(root, 'project.creative-agent-archive');
  assert.equal((await exportChats(a.store, path)).chats, 2);
  const bytes=await readFile(path);
  bytes.write('TOSKA-ARCHIVE-9');
  await writeFile(path,bytes);
  const b = await machine(root, 'b'); t.after(() => b.store.close());
  t.after(() => rm(root, { recursive: true, force: true }));   // after both stores close
  await assert.rejects(importArchive(b.store, path), /different Creative Agent version/);
  assert.deepEqual(await b.store.list(), []);
});

test('portable scene archives restore both registry and directed edges in a fresh store',async t=>{
  const root=await mkdtemp(join(tmpdir(),'surreal archive '));
  const a=await machine(root,'one'), b=await machine(root,'two');
  t.after(async()=>{a.store.close();b.store.close();await rm(root,{recursive:true,force:true});});
  const id=randomUUID(),path=join(root,'painting.archive');
  const elements=['Man','Door'].map((name,i)=>({name,aliases:[],bounds:[i,3,40,100],layer_ids:[],move:1}));
  const moves=[{number:1,status:'kept',request:'Place the man',scene_links:[{from:'Man',to:'Door',type:'IN_FRONT_OF',origin:'finder',confidence:.89,fromMove:1,toMove:1}]}];
  await a.store.scenes.guidance(a.store.projectId,{op:'save',scope:'artist',text:'Never export this'});
  await a.store.saveStudy({id,name:'Hall',references:[],elements,scene_notes:[{scope:'chat',id:'1',text:'Distinct doors'}]},{moves});
  await exportChats(a.store,path);
  await a.store.delete(id);
  await importArchive(b.store,path);
  const saved=await b.store.load(id);
  assert.deepEqual(saved.study.elements,elements);
  assert.deepEqual(saved.goal.moves,moves);
  const graph=await b.store.scenes.query(b.store.sceneOwner(id),b.store.sceneRevision(id),saved.study.elements,saved.goal.moves,[],{subject:'Door'});
  assert.equal(graph.backend,'surrealdb');
  assert.equal(graph.edges[0].type,'IN_FRONT_OF');
  const recall=await b.store.scenes.recall(b.store.sceneOwner(id),b.store.sceneRevision(id),saved.study.elements,saved.goal.moves,[],{query:'man'},b.store.projectId,saved.study.scene_notes);
  assert.deepEqual(recall.guidance,['Distinct doors']);
  assert.equal(recall.past[0].request,'Place the man');
});

test('original SQLite archive imports read-only into a fresh Surreal profile',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'legacy-archive-'));
  const {store}=await machine(dir,'new');
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  const id=randomUUID(),path=join(dir,'older.archive'),old=new DatabaseSync(path);
  old.exec(`CREATE TABLE meta(key,value); INSERT INTO meta VALUES ('format','1');
    CREATE TABLE chats(id,title,record,updated_at,search_text);
    CREATE TABLE files(chat_id,path,bytes); CREATE TABLE sessions(chat_id,key);
    CREATE TABLE session_entries(chat_id,key,seq,entry); CREATE TABLE entry_images(chat_id);
    CREATE TABLE chat_images(chat_id,sha256); CREATE TABLE image_variants(source);`);
  const record=store.serialize({id,name:'Imported',references:[]},{status:'draft'});
  old.prepare("INSERT INTO chats VALUES (?,'Imported',?,?,'')").run(id,JSON.stringify(record),record.updated_at);
  old.prepare("INSERT INTO sessions VALUES (?,'session')").run(id);
  old.prepare("INSERT INTO session_entries VALUES (?,'session',0,?)").run(id,JSON.stringify({text:'Earlier'}));
  old.close();
  const before=sha(await readFile(path));
  assert.deepEqual((await importArchive(store,path)).imported,[id]);
  assert.equal(sha(await readFile(path)),before);
  assert.equal((await store.load(id)).study.name,'Imported');
  assert.deepEqual(store.sessions.load({chat:id,key:'session'}),[{text:'Earlier'}]);
  assert(!(await readdir(store.stateDirectory)).some(n=>n.includes('.sqlite')));
});
