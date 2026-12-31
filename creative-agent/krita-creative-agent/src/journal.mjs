// SPDX-License-Identifier: GPL-3.0-or-later
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {openHistory} from './history.mjs';
import {openReadOnly} from './db.mjs';

export const journalName='paint-journal';
const key=(kind,id)=>createHash('sha256').update(JSON.stringify([kind,id])).digest('hex');
function legacy(directory) {
  const path=join(directory,'journal.sqlite');
  if(!existsSync(path))return {operations:[],passes:[]};
  const db=openReadOnly(path);
  try {
    db.begin();
    if(db.get('PRAGMA user_version').user_version!==1)throw Error('Unsupported legacy painting journal.');
    return {operations:db.all('SELECT * FROM operations ORDER BY updated_at'),passes:db.all('SELECT * FROM passes ORDER BY seq')};
  } finally {db.close();}
}
export function openJournal(directory) {
  const handle=openHistory(directory,journalName);
  try {
    const call=handle.engine.call;
    const rows=call('catalog').map(s=>JSON.parse(s));
    const changes=({operations=[],passes=[],removed=[]})=>[
      ...operations.map(r=>({key:key('operation',r.operation_id),payload:JSON.stringify(r),remove:false})),
      ...passes.map(r=>({key:key('pass',r.seq),payload:JSON.stringify(r),remove:false})),
      ...removed.map(seq=>({key:key('pass',seq),remove:true}))
    ];
    if(!rows.length) {
      const old=legacy(directory);
      call('commit',[{key:'schema',payload:'{"version":1}',remove:false},...changes(old)]);
      rows.push(...old.operations,...old.passes);
    } else if(!rows.some(r=>r.version===1))throw Error('Unsupported or damaged painting journal.');
    const operations=new Map(rows.filter(r=>r.operation_id!=null).map(r=>[r.operation_id,r]));
    const passes=new Map(rows.filter(r=>r.seq!=null).map(r=>[r.seq,r]));
    return {
      snapshot:()=>({operations:[...operations.values()].sort((a,b)=>a.updated_at-b.updated_at),
        passes:[...passes.values()].sort((a,b)=>a.seq-b.seq)}),
      sync(delta) {
        call('commit',changes(delta));
        for(const r of delta.operations??[])operations.set(r.operation_id,r);
        for(const r of delta.passes??[])passes.set(r.seq,r);
        for(const seq of delta.removed??[])passes.delete(seq);
      },
      close:()=>handle.close()
    };
  }catch(error){handle.close();throw error;}
}

export function journalSnapshot(directory) {
  if(!existsSync(join(directory,journalName)))return legacy(directory);
  const journal=openJournal(directory);
  try{return journal.snapshot();}finally{journal.close();}
}
