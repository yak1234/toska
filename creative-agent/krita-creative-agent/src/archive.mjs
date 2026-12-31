// SPDX-License-Identifier: GPL-3.0-or-later
// Portable archive v2: raw image and file bytes followed by a checksummed JSON
// directory and its byte length. No live engine files or profile settings travel.
import {mkdir,readdir,readFile,rm,stat,open,rename,writeFile} from 'node:fs/promises';
import {dirname,join,relative,sep} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {openReadOnly} from './db.mjs';
import {openJournal,journalSnapshot} from './journal.mjs';
import {exportTurn,importTurn} from './durable-session.mjs';

export const ARCHIVE_FORMAT=2;
const magic='TOSKA-ARCHIVE-2\n';
const digest=data=>createHash('sha256').update(data).digest('hex');
const skip=new Set(['.previews','.model-references','.progress.json','paint-journal','turn-history']);
async function chatFiles(directory,base=directory) {
  const files=[];
  for(const entry of await readdir(directory,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;})){
    if(skip.has(entry.name)||/\.sqlite(?:-wal|-shm|-journal)?$/.test(entry.name)||entry.isSymbolicLink())continue;
    const path=join(directory,entry.name);
    if(entry.isDirectory())files.push(...await chatFiles(path,base));
    else if(entry.isFile())files.push(relative(base,path).split(sep).join('/'));
  }
  return files;
}
const linked=['sessions','entry_images','chat_images'];
function imageIds(item) {
  return new Set([...item.entry_images,...item.chat_images,...item.image_variants].map(r=>r.sha256).filter(Boolean));
}
export async function exportChats(store,destination,{ids}={}) {
  await store.initialize();
  const db=store.db,chosen=ids??db.chats(store.projectId).map(r=>r.id);
  if(!chosen.length)throw Error('There are no chats to export.');
  const tmp=destination+'.'+randomUUID(),file=await open(tmp,'wx',0o600);
  const index={format:ARCHIVE_FORMAT,chats:[],images:{}};
  let offset=Buffer.byteLength(magic);
  async function blob(data) {
    const info={offset,size:data.length,hash:digest(data)};
    await file.writeFile(data);
    offset+=data.length;
    return info;
  }
  try {
    await file.writeFile(magic);
    for(const id of chosen){
      const chat=db.get('chats',id);
      if(chat?.project_id!==store.projectId)throw Error('Conversation not found: '+id);
      const directory=store.studyDirectory(id);
      const item={chat:{...chat,record:JSON.stringify(await store.portable(JSON.parse(store.recordText(id))))},
        session_entries:store.history.entries(db.rows('session_entries',{chat_id:id})),files:[],
        journal:journalSnapshot(directory),turn:await exportTurn(directory)};
      delete item.chat.project_id;
      for(const t of linked)item[t]=db.rows(t,{chat_id:id});
      const sources=new Set(item.chat_images.map(r=>r.sha256));
      item.image_variants=db.rows('image_variants').filter(r=>sources.has(r.source));
      for(const sha of imageIds(item))if(!index.images[sha]){
        index.images[sha]={...db.get('images',sha),blob:await blob(db.image(sha))};
      }
      const rebuilt=new Set(store.rebuildableFiles(id));
      for(const path of await chatFiles(directory)){
        if(!rebuilt.has(join(directory,path)))item.files.push({path,blob:await blob(await readFile(join(directory,path)))});
      }
      index.chats.push(item);
    }
    const body=Buffer.from(JSON.stringify(index)),size=Buffer.alloc(8);
    size.writeBigUInt64LE(BigInt(body.length));
    await file.writeFile(body);
    await file.writeFile(Buffer.from(digest(body),'hex'));
    await file.writeFile(size);
    await file.sync();
    await file.close();
    await rename(tmp,destination);
  }finally{await file.close();await rm(tmp,{force:true});}
  return {chats:chosen.length,bytes:(await stat(destination)).size};
}

const incompatible=()=>Error('This archive was made by a different Creative Agent version.');
async function reader(source) {
  const file=await open(source,'r');
  const length=(await file.stat()).size;
  async function read(offset,size){
    if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(size)||size<0||offset<0||offset+size>length)throw Error('Invalid archive bounds');
    const data=Buffer.alloc(size);
    for(let pos=0;pos<size;){
      const {bytesRead}=await file.read(data,pos,size-pos,offset+pos);
      if(!bytesRead)throw Error('Truncated archive');
      pos+=bytesRead;
    }
    return data;
  }
  try{
    const header=(await read(0,magic.length)).toString();
    if(header==='SQLite format 3\0'){await file.close();return legacy(source);}
    if(header!==magic)throw incompatible();
    const trailer=await read(length-40,40),size=Number(trailer.readBigUInt64LE(32));
    const body=await read(length-40-size,size);
    if(digest(body)!==trailer.subarray(0,32).toString('hex'))throw Error('Corrupt archive directory');
    const index=JSON.parse(body);
    if(index.format!==ARCHIVE_FORMAT)throw incompatible();
    const bytes=async({blob})=>{
      const data=await read(blob.offset,blob.size);
      if(digest(data)!==blob.hash)throw Error('Corrupt archive file');
      return data;
    };
    return {items:index.chats,bytes,image:async sha=>({...index.images[sha],bytes:await bytes(index.images[sha])}),close:()=>file.close()};
  }catch(e){await file.close();throw e;}
}

function legacy(source) {
  const db=openReadOnly(source);
  try{
    if(Number(db.get("SELECT value FROM meta WHERE key='format'")?.value)!==1)throw incompatible();
    const items=db.all('SELECT * FROM chats ORDER BY id').map(chat=>{
      const item={chat,files:db.all('SELECT path,chat_id FROM files WHERE chat_id=?',chat.id)};
      for(const t of [...linked,'session_entries'])item[t]=db.all('SELECT * FROM '+t+' WHERE chat_id=?',chat.id);
      item.image_variants=db.all('SELECT * FROM image_variants WHERE source IN (SELECT sha256 FROM chat_images WHERE chat_id=?)',chat.id);
      return item;
    });
    return {items,image:sha=>db.get('SELECT * FROM images WHERE sha256=?',sha),
      bytes:f=>db.get('SELECT bytes FROM files WHERE chat_id=? AND path=?',f.chat_id,f.path).bytes,close:()=>db.close()};
  }catch(e){db.close();throw e;}
}

export async function importArchive(store,source,{replace=false}={}) {
  await store.initialize();
  const archive=await reader(source),db=store.db;
  const report={imported:[],skipped:[],replaced:[]};
  try{
    for(const item of archive.items){
      const {chat}=item,id=chat.id,existing=db.get('chats',id);
      if(existing&&!replace){report.skipped.push(id);continue;}
      if(existing&&existing.project_id!==store.projectId)throw Error('Conversation belongs to another project.');
      const portable=JSON.parse(chat.record);
      if(portable.scene_revision||portable.study?.id!==id)throw Error('Invalid portable scene record.');
      const directory=store.studyDirectory(id),tmp=directory+'.'+randomUUID(),backup=tmp+'.old';
      await mkdir(tmp,{recursive:true});
      try{
        for(const f of item.files){
          const path=join(tmp,...f.path.split('/'));
          if(!path.startsWith(tmp+sep))throw Error('The archive has a file outside its chat folder.');
          await mkdir(dirname(path),{recursive:true});
          await writeFile(path,await archive.bytes(f),{flag:'wx'});
        }
        if(item.journal){
          const journal=openJournal(tmp);
          try{journal.sync(item.journal);}finally{journal.close();}
        }
        if(item.turn)await importTurn(tmp,item.turn);
        for(const sha of imageIds(item)){
          const image=await archive.image(sha);
          if(image?.sha256!==sha||digest(image.bytes)!==sha)throw Error('Invalid archive image');
          db.addImage(image);
        }
        const record=store.history.put([id],JSON.stringify(await store.scenes.stage(portable,store.sceneOwner(id))));
        const entries=item.session_entries.map(r=>({...r,entry:store.history.put([id,r.key,r.seq],r.entry)}));
        const moved=await rename(directory,backup).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;});
        try{
          await rename(tmp,directory);
          db.transaction(()=>{
            for(const t of [...linked,'session_entries'])db.drop(t,{chat_id:id});
            db.put('chats',{...chat,project_id:store.projectId,record});
            for(const t of [...linked,'image_variants'])for(const row of item[t]) {
              if(t==='image_variants')db.put(t,row);else db.put(t,{...row,chat_id:id});
            }
            for(const r of entries)db.put('session_entries',{...r,chat_id:id});
          });
        }catch(e){
          await rename(directory,tmp).catch(()=>{});
          if(moved)await rename(backup,directory);
          throw e;
        }
        if(moved)await rm(backup,{recursive:true,force:true});
        (existing?report.replaced:report.imported).push(id);
      }finally{await rm(tmp,{recursive:true,force:true});}
    }
  }finally{await archive.close();}
  return report;
}
