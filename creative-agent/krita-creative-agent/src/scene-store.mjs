// SPDX-License-Identifier: GPL-3.0-or-later
// Embedded painting memory. SQLite selects the committed revision, never a mutable "latest" row.
import {localSubject} from './local-scene-embedding.mjs';
import {episodes,rankScene,subjectWords,terms} from './scene-recall.ts';
import {existsSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,realpath,rm,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {projectScene,neighborhood,resolveSubject} from './scene-graph.ts';

const queues=new Map();
const hash=value=>createHash('sha256').update(JSON.stringify(value,(_,v)=>
  v && typeof v==='object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)).digest('hex');

// Only one embedded writer can open a SurrealKV directory. Close before releasing
// it so archive tools and subsequent companion processes can reopen the store.
async function withEngine(path,fn) {
  await mkdir(path,{recursive:true});
  const dir=await realpath(path);
  const task=(queues.get(dir) ?? Promise.resolve()).catch(()=>{}).then(async()=>{
    const [{Surreal},{createNodeEngines}]=await Promise.all([import('surrealdb'),import('@surrealdb/node')]);
    const db=new Surreal({engines:createNodeEngines()});
    let temp;
    try {
      // The native engine opens URL escapes literally (including Application%20Support).
      let target=dir;
      if (process.platform!=='win32' && /[^A-Za-z0-9_./-]/.test(dir)) {
        temp=await mkdtemp('/tmp/toska-surreal-');
        target=join(temp,'store');
        await symlink(dir,target,'dir');
      }
      await db.connect('surrealkv://'+target);
      await db.use({namespace:'toska',database:'painting'});
      await db.query(`DEFINE TABLE IF NOT EXISTS checkpoint SCHEMALESS;
        DEFINE TABLE IF NOT EXISTS subject SCHEMALESS;
        DEFINE TABLE IF NOT EXISTS entity SCHEMALESS;
        DEFINE TABLE IF NOT EXISTS scene_edge TYPE RELATION IN entity OUT entity ENFORCED;
        DEFINE TABLE IF NOT EXISTS guidance SCHEMALESS;
        DEFINE TABLE IF NOT EXISTS episode SCHEMALESS;
        DEFINE INDEX IF NOT EXISTS by_rev ON episode FIELDS rev;
        DEFINE INDEX IF NOT EXISTS by_rev ON subject FIELDS rev;
        DEFINE INDEX IF NOT EXISTS by_rev ON entity FIELDS rev;
        DEFINE INDEX IF NOT EXISTS by_rev ON scene_edge FIELDS rev;`);
      // Search is optional. A missing analyzer must not prevent saving a painting.
      let indexed=true;
      try {
        await db.query(`DEFINE ANALYZER IF NOT EXISTS scene_words TOKENIZERS blank,class FILTERS lowercase;
          DEFINE INDEX IF NOT EXISTS subject_text ON subject FIELDS words FULLTEXT ANALYZER scene_words BM25;`);
      } catch { indexed=false; }
      return await fn(db,indexed);
    } finally {
      try {await db.close();} finally {if (temp) await rm(temp,{recursive:true,force:true});}
    }
  });
  queues.set(dir,task);
  try {return await task;} finally {if (queues.get(dir)===task) queues.delete(dir);}
}

function snapshot(elements,moves,references) {
  const links=moves.filter(m=>m.scene_links?.length).map(m=>({number:m.number,links:m.scene_links}));
  const scene=projectScene(elements,moves,references);
  return {elements,links,scene,history:episodes(moves)};
}

const insert=`
BEGIN TRANSACTION;
CREATE type::record('checkpoint',$rev) SET owner=$owner, links=$links, total=array::len($items);
FOR $row IN $items {
  CREATE type::record('subject',[$rev,$row.pos]) SET rev=$rev, pos=$row.pos, data=$row.data, words=$row.words;
};
FOR $event IN $history {
  CREATE type::record('episode',[$rev,$event.move]) SET rev=$rev, data=$event;
};
FOR $node IN $nodes {
  CREATE type::record('entity',[$rev,$node.id]) SET rev=$rev, data=$node;
};
FOR $edge IN $edges {
  LET $a=type::record('entity',[$rev,$edge.src]);
  LET $b=type::record('entity',[$rev,$edge.dst]);
  RELATE $a->scene_edge->$b SET rev=$rev, data=$edge;
};
COMMIT TRANSACTION;`;

export class SceneStore {
  constructor(directory) {this.path=join(directory,'scene-memory');}
  revision(owner,snap) {return hash([2,owner,snap]);}
  async stage(record,owner,previous) {
    const elements=record.study.elements ?? [], moves=record.goal?.moves ?? [];
    if (!elements.length && !moves.some(m=>m.scene_links?.length) && !episodes(moves).length) return record;
    const snap=snapshot(elements,moves,record.study.references ?? []);
    const rev=this.revision(owner,snap);
    if (rev!==previous) await withEngine(this.path,async db=>{
      const [found]=await db.query("SELECT VALUE owner FROM type::record('checkpoint',$rev)",{rev});
      if (found[0]===owner) return;
      await db.query(insert,{owner,rev,links:snap.links,history:snap.history,items:elements.map((data,pos)=>({data,pos,words:subjectWords(data)})),
        nodes:snap.scene.nodes,edges:snap.scene.edges});
    });
    const packed={...record,scene_revision:rev,study:{...record.study}};
    delete packed.study.elements;
    if (record.goal?.moves) packed.goal={...record.goal,moves:moves.map(({scene_links,...move})=>move)};
    return packed;
  }
  async expand(record,owner) {
    const rev=record.scene_revision;
    if (!rev) return record;
    const [meta,items]=await withEngine(this.path,db=>db.query(`
      SELECT * FROM type::record('checkpoint',$rev) WHERE owner=$owner;
      SELECT pos,data FROM subject WHERE rev=$rev ORDER BY pos;`,{rev,owner}));
    if (!meta[0] || items.length!==meta[0].total) throw Error('Scene checkpoint missing or incomplete. Restore the matching painting memory.');
    const links=new Map(meta[0].links.map(l=>[l.number,l.links]));
    record.study.elements=items.map(item=>item.data);
    for (const m of record.goal?.moves ?? []) if (links.has(m.number)) m.scene_links=links.get(m.number);
    delete record.scene_revision;
    return record;
  }
  async discard(owner,rev) {
    this.lastRecall=undefined;
    if (!rev) return;
    await withEngine(this.path,async db=>{
      const [owners]=await db.query("SELECT VALUE owner FROM type::record('checkpoint',$rev)",{rev});
      if (owners[0]!==owner) return;
      await db.query(`BEGIN TRANSACTION;
        DELETE scene_edge WHERE rev=$rev; DELETE entity WHERE rev=$rev;
        DELETE episode WHERE rev=$rev; DELETE subject WHERE rev=$rev; DELETE type::record('checkpoint',$rev);
        COMMIT TRANSACTION;`,{rev});
    });
  }
  // A stored note is artist-authored text only. No automatic transfer of source IDs,
  // tools, media, transcripts or scene records across chats.
  async guidance(project,action={}) {
    if(action.op) this.lastRecall=undefined;
    const scopes=['artist','project:'+project];
    if (!action.op && !existsSync(this.path)) return [];
    return withEngine(this.path,async db=>{
      if (action.op) {
        const {op,id,text,scope}=action;
        if (!['save','forget'].includes(op)) throw Error('Unknown memory action.');
        if (op==='forget' && !id) throw Error('Choose a saved note.');
        const key=id || randomUUID();
        if (id) {
          const [found]=await db.query("SELECT VALUE scope FROM type::record('guidance',$key)",{key});
          if (!scopes.includes(found[0])) throw Error('Note is unavailable.');
        }
        if (op==='forget') await db.query("DELETE type::record('guidance',$key)",{key});
        else {
          if (!['project','artist'].includes(scope) || typeof text!=='string' || !text.trim() || text.length>240)
            throw Error('Choose a scope and enter up to 240 characters.');
          const target=scope==='artist'?scopes[0]:scopes[1];
          const [saved]=await db.query('SELECT VALUE key FROM guidance WHERE scope=$target',{target});
          if (!saved.includes(key) && saved.length>=32) throw Error('Remove a note before adding another.');
          await db.query("UPSERT type::record('guidance',$key) SET key=$key, scope=$target, note=$text, changed=time::now()",{key,target,text:text.trim()});
        }
      }
      return readGuidance(db,project);
    });
  }
  async recover(published) {
    if (!existsSync(this.path)) return;
    const [rows]=await withEngine(this.path,db=>db.query("SELECT owner, record::id(id) AS rev FROM checkpoint"));
    for(const row of rows) if (!published.has(row.rev)) await this.discard(row.owner,row.rev);
  }
  async recall(owner,rev,elements,moves,references,options,project,chatNotes=[]) {
    // At most one result per companion. Recompute for new edits even before
    // publication. Notes written through the panel invalidate this entry.
    const key=hash([owner,rev,elements,episodes(moves),moves.map(m=>[m.number,m.status,m.scene_links]),references.map(r=>[r.id,r.name,r.source?.edited_from]),options,project,chatNotes]);
    if(this.lastRecall?.key===key) return structuredClone(this.lastRecall.result);
    const result=await this.readScene(owner,rev,elements,moves,references,options,project,chatNotes);
    this.lastRecall={key,result:structuredClone(result)};
    return result;
  }
  async readScene(owner,rev,elements,moves,references,options,project,chatNotes) {
    const snap=snapshot(elements,moves,references);
    const committed=rev && rev===this.revision(owner,snap);
    const rank=async (scene,history,backend,hits,notes)=>{
      const first=rankScene(scene,elements,history,options,backend,hits,notes);
      if(first.elements.length || !process.env.TOSKA_EMBEDDINGGEMMA) return first;
      const match=await localSubject(options.query,scene.nodes.filter(n=>n.kind==='Element').map(n=>n.name));
      return match?rankScene(scene,elements,history,options,backend,hits,notes,match):first;
    };
    const local=()=>rank(snap.scene,snap.history,'local',new Set(),chatNotes);
    if (!existsSync(this.path)) return local();
    try {
      return await withEngine(this.path,async (db,indexed)=>{
        const notes=project ? [...chatNotes,...await readGuidance(db,project)] : [];
        if (!committed) return rank(snap.scene,snap.history,'local',new Set(),notes);
        const [meta,past,edges]=await db.query(`
          SELECT VALUE owner FROM type::record('checkpoint',$rev);
          SELECT VALUE data FROM episode WHERE rev=$rev;
          SELECT VALUE data FROM scene_edge WHERE rev=$rev;`,{rev});
        if(meta[0]!==owner || past.length!==snap.history.length || edges.length!==snap.scene.edges.length)
          return local();
        const keys=terms(options.query).slice(0,8), hits=new Set();
        if(indexed && keys.length) {
          // Only the count selects clauses. All words and the revision are bound values.
          const clauses=keys.map((_,i)=>'words @'+(i+1)+'@ $k'+i).join(' OR ');
          const values=Object.fromEntries(keys.map((k,i)=>['k'+i,k]));
          try {
            const [positions]=await db.query('SELECT VALUE pos FROM subject WHERE rev=$rev AND ('+clauses+')',{rev,...values});
            for(const i of positions) hits.add(snap.scene.nodes.find(n=>n.kind==='Element' && n.name===elements[i]?.name)?.id);
          } catch { /* local term matching still works */ }
        }
        const ids=new Set(edges.map(e=>[e.src,e.type,e.dst].join(':')));
        const scene={...snap.scene,edges:snap.scene.edges.filter(e=>ids.has([e.src,e.type,e.dst].join(':')))};
        return rank(scene,past,'surrealdb',hits,notes);
      });
    } catch {return local();}
  }
  async query(owner,rev,elements,moves,references,{subject,hops=1}) {
    const name=resolveSubject(elements,subject);
    if (!name) return {message:'No unique registered subject. Use its full name.',subjects:elements.slice(-32).map(e=>e.name)};
    const snap=snapshot(elements,moves,references), scene=snap.scene;
    if (rev!==this.revision(owner,snap)) {
      // An uncommitted turn or a canvas/size filter must never expose the previous snapshot.
      return {backend:'local',...neighborhood(scene,name,hops,id=>scene.edges.filter(e=>e.src===id || e.dst===id))};
    }
    return withEngine(this.path,async db=>{
      const root=scene.nodes.find(n=>n.kind==='Element' && n.name===name);
      if (!root) return {backend:'surrealdb',nodes:[],edges:[],truncated:true};
      const fetched=new Map();
      let frontier=[root.id];
      for (let step=0;step<hops && frontier.length;step++) {
        const [rows]=await db.query(`
          LET $ids=array::map($frontier, |$index| type::record('entity',[$rev,$index]));
          SELECT VALUE data FROM scene_edge WHERE rev=$rev AND (in IN $ids OR out IN $ids);`,{rev,frontier}).then(results=>results.slice(-1));
        const next=new Set();
        for (const edge of rows) {
          fetched.set([edge.src,edge.type,edge.dst].join(':'),edge);
          for(const id of [edge.src,edge.dst]) if (!frontier.includes(id)) next.add(id);
        }
        frontier=[...next].slice(0,48);
      }
      const ordered=scene.edges.map(e=>fetched.get([e.src,e.type,e.dst].join(':'))).filter(Boolean);
      return {backend:'surrealdb',...neighborhood(scene,name,hops,id=>ordered.filter(e=>e.src===id || e.dst===id))};
    });
  }
}

async function readGuidance(db,project) {
  const [rows]=await db.query('SELECT key,note,scope,changed FROM guidance WHERE scope IN $scopes ORDER BY changed DESC LIMIT 64',
    {scopes:['artist','project:'+project]});
  return rows.map(r=>({id:r.key,text:r.note,scope:r.scope==='artist'?'artist':'project'}));
}
