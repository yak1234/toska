// SPDX-License-Identifier: GPL-3.0-or-later
import {createHash,randomBytes} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {access,mkdtemp,rm,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {downloadModel,modelDirectory,modelReady} from './shapes/model.ts';

const revision='90337f42814a8a293645111edca17c3db39b3a15';
const repo='QuixoticAI/Clipstral-1B-GGUF';
const runner='jinfer-0.4.1-darwin-aarch64';
const weight=(name,size,sha256)=>({name,size,sha256,url:'https://huggingface.co/'+repo+'/resolve/'+revision+'/'+name});
export const model={
  name:'clipstral-1b-q8',label:'Clipstral',licence:'Apache-2.0',revision,repo,
  files:[
    weight('Clipstral-1B-Q8_0.gguf',839620544,'52a5c56f8b10b19e276daf39b4faa8a0e14469013296d03a8fcd6489a194857d'),
    weight('mmproj-Clipstral-1B-Q8_0.gguf',489724256,'2aec3791a060b0790c94256844dee65dbb6525d09ef9b0fce931ea85faf7c8a5'),
    {name:runner+'.tar.gz',size:10107160,sha256:'61e60898b29465c91cd9c14489550c01fe94879b087217b3e2694cdf107d62a5',
      url:'https://github.com/qxoticai/qxotic/releases/download/v0.4.1/'+runner+'.tar.gz'}
  ]
};
const bin=dir=>join(dir,runner,'bin','jinfer');
async function verify(path,expected) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path)) hash.update(chunk);
  if(hash.digest('hex')!==expected) throw Error('Clipstral checksum mismatch. Reinstall from Painting memory.');
}
async function checkRunner(dir) {
  await verify(bin(dir),'6aed2313a23a597cfe0969a29af334922361f7c5f70ac2d8ae047e7ef80aad4a');
}
export async function installClipstral(dataDir,onProgress,signal) {
  if(process.platform!=='darwin'||process.arch!=='arm64') throw Error('Clipstral requires Apple Silicon.');
  const directory=modelDirectory(dataDir,model);
  await downloadModel({directory,spec:model,onProgress,signal});
  await verify(join(directory,model.files[2].name),model.files[2].sha256);
  const tmp=await mkdtemp(join(directory,'.install-'));
  try {
    await promisify(execFile)('/usr/bin/tar',['-xzf',join(directory,model.files[2].name),'-C',tmp],{signal});
    await checkRunner(tmp);
    await rm(join(directory,runner),{recursive:true,force:true});
    await rename(join(tmp,runner),join(directory,runner));
  } finally {await rm(tmp,{recursive:true,force:true});}
}
export async function clipReady(dataDir) {
  const directory=modelDirectory(dataDir,model);
  return await modelReady(directory,model) && await access(bin(directory)).then(()=>true,()=>false);
}
async function portNumber() {
  const server=createServer();
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return port;
}
// A fresh, authenticated loopback process per comparison. No provider keys,
// inherited proxies, image paths, redirects or remote endpoints.
export async function embedLocal(directory,inputs,signal) {
  await checkRunner(directory);
  const key=randomBytes(32).toString('hex'),port=await portNumber();
  const child=spawn(bin(directory),['server','-m',join(directory,model.files[0].name),
    '--with','media='+join(directory,model.files[1].name),'-t','4','--host','127.0.0.1',
    '--port',String(port),'--api-key',key,'--concurrency','1'],{
    cwd:directory,env:{HOME:directory,PATH:'/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin',JINFER_OFFLINE:'1'},
    stdio:['ignore','pipe','pipe']});
  const deadline=AbortSignal.timeout(30000);
  const startup=signal?AbortSignal.any([signal,deadline]):deadline;
  try {
    await new Promise((resolve,reject)=>{
      const failed=()=>reject(Error('Clipstral failed to start.'));
      child.once('error',failed);
      child.once('exit',failed);
      let log='';
      function ready(data) {
        log=(log+String(data)).slice(-1024);
        if(log.includes('127.0.0.1:'+port+' ')) resolve();
      }
      child.stdout.on('data',ready);
      child.stderr.on('data',ready);
      startup.addEventListener('abort',failed,{once:true});
      startup.throwIfAborted();
    });
    const result=[];
    for(let i=0;i<inputs.length;i+=4) {
      const input=inputs.slice(i,i+4).map(v=>typeof v==='string'?v:
        [{type:'image_url',image_url:{url:'data:image/png;base64,'+v.toString('base64')}}]);
      const timeout=AbortSignal.timeout(300000);
      const response=await fetch('http://127.0.0.1:'+port+'/v1/embeddings',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({input}),
        signal:signal?AbortSignal.any([signal,timeout]):timeout});
      if(!response.ok) throw Error('Clipstral failed to encode the painting. Check the local model and FFmpeg.');
      const {data}=await response.json();
      if(!Array.isArray(data)||data.length!==input.length) throw Error('Incomplete Clipstral response.');
      data.sort((a,b)=>a.index-b.index).forEach(({embedding:v,index},j)=>{
        if(index!==j||!Array.isArray(v)||v.length!==1024||!v.every(Number.isFinite)) throw Error('Invalid Clipstral vector.');
        result.push(v);
      });
    }
    return result;
  } finally {child.kill();}
}
