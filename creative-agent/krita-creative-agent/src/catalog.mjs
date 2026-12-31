// SPDX-License-Identifier: GPL-3.0-or-later
// One synchronous metadata cache per open SurrealKV engine. Only changed records
// cross the worker boundary. Blobs are content-addressed and loaded on demand.
import {createHash} from 'node:crypto';
import {existsSync,writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {openReadOnly} from './db.mjs';

const columns={
  projects:['id'],chats:['id'],settings:['key'],sessions:['chat_id','key'],
  session_entries:['chat_id','key','seq'],images:['sha256'],
  entry_images:['chat_id','key','seq','sha256'],chat_images:['chat_id','role','sha256'],
  image_variants:['source','kind'],metadata:['key']
};
const hash=data=>createHash('sha256').update(data).digest('hex');
const words=text=>text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
const chunk=1024*1024;
const parts=row=>Array.from({length:Math.ceil(row.size/chunk)},(_,i)=>row.sha256+'-'+i);

export class Catalog {
  constructor(engine) {
    this.engine=engine;
    this.tables=new Map(Object.keys(columns).map(t=>[t,new Map()]));
    for(const item of engine.call('catalog')) {
      const [table,row]=JSON.parse(item);
      this.tables.get(table).set(this.key(table,row),row);
    }
  }
  key(table,row) {
    const fields=columns[table].map(c=>row[c]);
    if(fields.some(x=>x==null))throw Error('Incomplete '+table+' record');
    return JSON.stringify([table,...fields]);
  }
  get(table,...fields) {return this.tables.get(table).get(JSON.stringify([table,...fields]));}
  rows(table,filter={}) {
    const fields=Object.entries(filter);
    return [...this.tables.get(table).values()].filter(r=>fields.every(([k,v])=>r[k]===v));
  }
  chats(project_id,query='') {
    const tokens=words(query);
    return this.rows('chats',{project_id}).filter(r=>{
      if(!tokens.length)return true;
      const all=words(r.title+' '+r.search_text);
      return tokens.every(term=>all.some(w=>w.startsWith(term)));
    }).sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
  }
  transaction(fn) {
    if(this.pending)return fn();
    this.pending=new Map();
    try {
      const result=fn();
      if(result?.then)throw Error('Catalog transactions must be synchronous');
      const changes=[...this.pending.values()];
      if(changes.length)this.engine.call('commit',changes.map(({table,key,map,old})=>{
        if(map.has(key))return {key:hash(key),remove:false,payload:JSON.stringify([table,map.get(key)])};
        return {key:hash(key),remove:true,parts:table==='images'&&old?parts(old):[]};
      }));
      if(process.env.TOSKA_QA_TOOL_INDEX==='1'&&this.qaPath&&changes.some(c=>c.table==='session_entries')){
        try {
          const rows=this.rows('session_entries').sort((a,b)=>a.key.localeCompare(b.key)||a.seq-b.seq);
          const entries=this.history.entries(rows).flatMap(r=>{
            const m=JSON.parse(r.entry)?.message;
            if(m?.role!=='assistant'||!Array.isArray(m.content))return [];
            return [{chat:r.chat_id,message:{role:m.role,content:m.content.filter(c=>c?.type==='toolCall')}}];
          });
          writeFileSync(this.qaPath+'.tmp',JSON.stringify(entries),{mode:0o600});
          renameSync(this.qaPath+'.tmp',this.qaPath);
        }catch{/* QA observation must never affect the committed turn. */}
      }
      return result;
    } catch(error) {
      for(const {key,map,old} of this.pending.values())old?map.set(key,old):map.delete(key);
      throw error;
    } finally {this.pending=null;}
  }
  change(table,row,remove=false) {
    this.transaction(()=>{
      const key=this.key(table,row),map=this.tables.get(table);
      if(!this.pending.has(key))this.pending.set(key,{table,key,map,old:map.get(key)});
      if(remove)map.delete(key);else map.set(key,row);
    });
  }
  put(table,row) {this.change(table,row);}
  drop(table,filter) {
    this.transaction(()=>{for(const row of this.rows(table,filter))this.change(table,row,true);});
  }
  entries(chat_id,key) {return this.rows('session_entries',{chat_id,key}).sort((a,b)=>a.seq-b.seq);}
  image(sha256) {
    const row=this.get('images',sha256);
    if(!row)throw Error('Missing image '+sha256);
    const bytes=Buffer.concat(parts(row).map(key=>Buffer.from(this.engine.call('blob',[key]))));
    if(hash(bytes)!==sha256)throw Error('Corrupt image '+sha256);
    return bytes;
  }
  addImage({sha256,mime,bytes,created_at=new Date().toISOString()}) {
    if(hash(bytes)!==sha256)throw Error('Image hash mismatch');
    if(this.get('images',sha256))return;
    const row={sha256,mime,size:bytes.length,created_at};
    parts(row).forEach((key,i)=>{
      const data=bytes.subarray(i*chunk,(i+1)*chunk);
      if(!Buffer.from(this.engine.call('blob',[key,data])).equals(data))throw Error('Image verification failed');
    });
    this.put('images',row);
  }
  collectImages() {
    const used=new Set([...this.rows('entry_images'),...this.rows('chat_images')].map(r=>r.sha256));

    this.transaction(()=>{
      for(const row of this.rows('image_variants')) {
        if(!used.has(row.source))this.change('image_variants',row,true);
        else if(row.sha256)used.add(row.sha256);
      }
      for(const row of this.rows('images'))if(!used.has(row.sha256)){
        this.change('images',row,true);
      }
    });
  }
  imageIds(chat_id) {
    return new Set(['entry_images','chat_images'].flatMap(t=>this.rows(t,{chat_id}).map(r=>r.sha256)));
  }
  usage(chat) {
    const session_bytes=this.rows('session_entries',{chat_id:chat.id}).reduce((n,r)=>n+JSON.parse(r.entry).bytes,0);
    const image_bytes=[...this.imageIds(chat.id)].reduce((n,id)=>n+this.get('images',id).size,0);
    return {chat_id:chat.id,title:chat.title,record_bytes:JSON.parse(chat.record).bytes,session_bytes,image_bytes};
  }
}

function migrate(db,history,file) {
  const legacy=openReadOnly(file);
  try {
    legacy.begin();
    const version=legacy.get('PRAGMA user_version').user_version;
    if(version>4)throw Object.assign(Error('Agent records were written by a newer Creative Agent version.'),{code:'DB_NEWER'});
    if(!version||legacy.get('PRAGMA quick_check').quick_check!=='ok')throw Error('Invalid legacy records');
    const names=new Set(legacy.all("SELECT name FROM sqlite_master WHERE type='table'").map(r=>r.name));
    for(const table of Object.keys(columns)) {
      if(table==='metadata')continue;
      if(!names.has(table)) {
        if(version<(table==='chat_images'||table==='image_variants'?3:2)&&!['projects','chats'].includes(table))continue;
        throw Error('Missing legacy table '+table);
      }
      for(const row of legacy.iterate('SELECT * FROM '+table)) {
        if(table==='images'){db.addImage(row);continue;}
        if(table==='chats'||table==='session_entries'){
          const field=table==='chats'?'record':'entry',owner=table==='chats'?[row.id]:[row.chat_id,row.key,row.seq];
          const body=version===4?history.get(owner,row[field]):row[field];
          JSON.parse(body);
          if(version!==4)row[field]=history.put(owner,body);
        }
        db.put(table,row);
      }
    }
    if(legacy.get('PRAGMA foreign_key_check'))throw Error('Legacy image or transcript link is missing');
  } finally {legacy.close();}
}

export function openCatalog(directory,history) {
  const engine=history.engine;
  if(engine.catalog)return engine.catalog;
  const db=new Catalog(engine),file=join(directory,'records.sqlite'),marker=join(directory,'catalog-version');
  const version=db.get('metadata','schema')?.value;
  if(version===undefined) {
    if(existsSync(marker)||(!existsSync(file)&&engine.call('keys').length))throw Error('Missing Toska records index. Restore the matching backup.');
    db.transaction(()=>{
      if(existsSync(file))migrate(db,history,file);
      db.put('metadata',{key:'schema',value:1});
    });
  } else if(version!==1)throw Object.assign(Error('Agent records were written by a newer Creative Agent version.'),{code:'DB_NEWER'});
  if(!existsSync(marker))writeFileSync(marker,'1\n',{mode:0o600});
  if(process.env.TOSKA_QA_TOOL_INDEX==='1') {
    db.qaPath=join(directory,'qa-calls.json');
    db.history=history;
  }
  engine.catalog=db;
  return db;
}
