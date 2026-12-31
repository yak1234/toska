// SPDX-License-Identifier: GPL-3.0-or-later
// Offline only. Live test sessions publish a separate tool-only projection.
import {existsSync} from 'node:fs';
import {join} from 'node:path';
type Entry={chat_id:string; key:string; seq:number; entry:string};
const {openHistory}=await import('../src/history.mjs' as string) as {
  openHistory(dir:string):{engine:unknown;entries(rows:Entry[]):Entry[];close():void};
};
const {Catalog}=await import('../src/catalog.mjs' as string) as {
  Catalog:new(engine:unknown)=>{rows(table:'session_entries'):Entry[]};
};
export function readTranscript(directory:string,chatId?:string) {
  if(!existsSync(join(directory,'catalog-version')))throw Error('Missing chat catalog.');
  const h=openHistory(directory);
  try{
    const rows=new Catalog(h.engine).rows('session_entries');
    const ids=[...new Set(rows.map(r=>r.chat_id))],chosen=chatId??(ids.length===1?ids[0]:undefined);
    if(!chosen)throw Error('Select a chat with --chat.');
    const selected=rows.filter(r=>r.chat_id===chosen).sort((a,b)=>a.key.localeCompare(b.key)||a.seq-b.seq);
    if(!selected.length)throw Error('No session entries for chat '+chosen);
    return {chatId:chosen,entries:h.entries(selected).map(r=>JSON.parse(r.entry))};
  }finally{h.close();}
}
