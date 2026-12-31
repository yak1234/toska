// SPDX-License-Identifier: GPL-3.0-or-later
// Loaded only on a legacy read. Node 22 prints an experimental warning to
// stderr on first import, which the panel interprets as a failed operation.
import {createRequire} from 'node:module';
export function openReadOnly(path) {
  const original=process.emitWarning;
  let sqlite;
  try {
    process.emitWarning=(warning,...args)=>{
      if(!String(warning?.message??warning).includes('SQLite is an experimental'))
        return original.call(process,warning,...args);
    };
    sqlite=createRequire(import.meta.url)('node:sqlite');
  } finally {process.emitWarning=original;}
  const db=new sqlite.DatabaseSync(path,{readOnly:true});
  return {
    begin:()=>db.exec('BEGIN'),
    iterate:sql=>db.prepare(sql).iterate(),
    get:(sql,...args)=>db.prepare(sql).get(...args),
    all:(sql,...args)=>db.prepare(sql).all(...args),
    close:()=>db.close()
  };
}
