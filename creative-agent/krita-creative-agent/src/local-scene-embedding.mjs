// SPDX-License-Identifier: GPL-3.0-or-later
// Optional, local-only EmbeddingGemma adapter. Paths come from the process
// environment, never from a painting, archive, chat message or model tool.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {isAbsolute,join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile,rm,stat} from 'node:fs/promises';

const run=promisify(execFile);
const line=text=>String(text).replace(/[\r\n\0\\]/g,' ').slice(0,120);
export function closestSubject(rows,count) {
  if(rows.length!==count+1) return;
  const q=rows[count];
  if(!Array.isArray(q)||q.length!==768) return;
  const scores=rows.slice(0,count).map((v,index)=>({
    index,score:Array.isArray(v)&&v.length===q.length?v.reduce((s,x,i)=>s+x*q[i],0):NaN,
  }));
  if(scores.some(s=>!Number.isFinite(s.score))) return;
  scores.sort((a,b)=>b.score-a.score);
  const first=scores[0];
  if(first?.score>=.30 && first.score-(scores[1]?.score??0)>=.06)
    return {index:first.index,similarity:Math.round(first.score*1000)/1000};
}

export async function localSubject(query,names) {
  const bin=process.env.TOSKA_LLAMA_EMBEDDING,model=process.env.TOSKA_EMBEDDINGGEMMA;
  if(process.platform!=='darwin'||!bin||!model||!isAbsolute(bin)||!isAbsolute(model)||
     !names.length||names.length>96||!query.trim()) return;
  let dir;
  try {
    if(!(await stat(model)).isFile()||!(await stat(bin)).isFile()) return;
    dir=await mkdtemp(join(tmpdir(),'toska-local-'));
    const file=join(dir,'subjects');
    await writeFile(file,[...names.map(n=>'title: none | text: '+line(n)),'task: search result | query: '+line(query)].join('\n'),{mode:0o600});
    // No server, shell, credentials or network. Only subject labels and query text.
    const {stdout}=await run('/usr/bin/sandbox-exec',['-p','(version 1)(allow default)(deny network*)',bin,'--offline','-m',model,
      '-t','4','-ngl','0','-c','2048','-b','2048','-ub','512','--embd-normalize','2','--embd-output-format','array','-f',file],
      {timeout:15000,maxBuffer:2*1024*1024,env:{PATH:'/usr/bin:/bin',HOME:dir,TMPDIR:dir}});
    return closestSubject(JSON.parse(stdout),names.length);
  } catch {return undefined;}
  finally {if(dir) await rm(dir,{recursive:true,force:true}).catch(()=>{});}
}
