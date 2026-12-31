// SPDX-License-Identifier: GPL-3.0-or-later
import {fork} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {downloadModel, modelDirectory, modelReady} from '../shapes/model.ts';
import type {Rgba} from '../bounded-image.ts';
import {DEPTH_MODEL, WIDTH, HEIGHT} from './model.ts';
import type {DepthMap} from './support.ts';

function tensor(image:Rgba){
  const n=WIDTH*HEIGHT;
  const values=new Float32Array(3*n);
  const mean=[.485,.456,.406], std=[.229,.224,.225];
  for(let y=0;y<HEIGHT;y++) for(let x=0;x<WIDTH;x++){
    const source=4*(Math.floor((y+.5)*image.height/HEIGHT)*image.width+Math.floor((x+.5)*image.width/WIDTH));
    for(let c=0;c<3;c++) values[c*n+y*WIDTH+x]=(image.data[source+c]!/255-mean[c]!)/std[c]!;
  }
  return values;
}

export function inferDepth(path:string,image:Rgba,signal:AbortSignal):Promise<DepthMap>{
  signal.throwIfAborted();
  const source=new URL('./worker.ts',import.meta.url);
  const worker=existsSync(source)?source:new URL('./depth-worker.mjs',import.meta.url);
  const input=tensor(image);
  return new Promise((resolve,reject)=>{
    const child=fork(worker,[path],{serialization:'advanced',execArgv:[],stdio:['ignore','ignore','ignore','ipc']});
    const stop=()=>{child.kill();reject(signal.reason);};
    signal.addEventListener('abort',stop,{once:true});
    child.once('error',reject);
    child.once('close',()=>{
      signal.removeEventListener('abort',stop);
      reject(new Error('Depth estimation stopped'));
    });
    child.once('message',data=>{
      if(data instanceof Float32Array && data.length===WIDTH*HEIGHT && data.every(Number.isFinite))
        resolve({width:WIDTH,height:HEIGHT,data});
      else reject(new Error('Invalid depth map'));
    });
    child.send(input,error=>{if(error){child.kill();reject(error);}});
  });
}

export async function localDepth(dataDir:string,image:Rgba,signal:AbortSignal,activity:(message:string)=>void){
  const directory=modelDirectory(dataDir,DEPTH_MODEL);
  if (!await modelReady(directory,DEPTH_MODEL)){
    activity('Downloading Depth Anything for floor checks…');
    await downloadModel({directory,spec:DEPTH_MODEL,signal:AbortSignal.any([signal,AbortSignal.timeout(180000)])});
  }
  signal.throwIfAborted();
  activity('Checking the floor under the figures…');
  return inferDepth(join(directory,DEPTH_MODEL.files[0]!.name),image,AbortSignal.any([signal,AbortSignal.timeout(30000)]));
}
