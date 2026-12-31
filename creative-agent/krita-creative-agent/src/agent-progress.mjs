// SPDX-License-Identifier: GPL-3.0-or-later
import {resolve} from 'node:path';
import {imageContent} from './files.mjs';
import {VisualProgress} from './visual-progress.mjs';
import {clipReady,installClipstral} from './clipstral.mjs';
import {visibleElements} from './foundation-elements.ts';

const status=(host,message)=>host.emit({type:'status',message});
export async function prepareProgress(host,command) {
  if(command.confirmed!==true||host.busy||host.clipDownload) throw Error('Confirm Clipstral setup while idle.');
  const controller=host.clipDownload=new AbortController();
  try {
    let previous=-1;
    await installClipstral(host.store.stateDirectory,(n,total)=>{
      const percent=Math.floor(100*n/total);
      if(previous!==percent) status(host,'Downloading Clipstral '+percent+'%');
      previous=percent;
    },controller.signal);
    host.clipUnavailable=false;
    status(host,'Clipstral is ready. Agent will measure visual changes after painting moves.');
  } finally {host.clipDownload=undefined;}
}

async function pixels(host,path) {
  const {content}=await imageContent(host.study.directory,resolve(host.study.directory,path));
  const result=await host.decodeImage(Buffer.from(content.data,'base64'));
  if(!result) throw Error('Unreadable progress view.');
  return result;
}
function peek(host) {
  const study=host.study;
  return host.bridge.call('peek',{output_dir:study.directory,guides:false,document_id:study.target_document_id},study.id);
}
export async function startProgress(host,canvas) {
  if(host.mode!=='agent'||!host.store?.stateDirectory||host.cancelRequested) return;
  try {
    if(!await clipReady(host.store.stateDirectory)) {
      if(!host.clipUnavailable) status(host,'Visual progress unavailable. Choose More → Set up Clipstral to install the local model.');
      host.clipUnavailable=true;
      return;
    }
    if(canvas.region || !host.study.target_document_id) throw Error('No whole canvas.');
    const view=await peek(host);
    if(!view.revision||view.document_id!==host.study.target_document_id||
      (canvas.revision && canvas.revision!==view.revision)) throw Error('Stale preview.');
    return {canvas:view,beforePixels:await pixels(host,view.unguided_path??view.image_path),study:host.study};
  } catch {status(host,'Clipstral could not capture a matching before view. No progress score.');}
}
export async function finishProgress(host,move,start) {
  const valid=()=>start&&host.study===start.study&&host.currentMove===move&&move.actions&&!host.cancelRequested&&
    !host.runError&&!host.faulted&&!move.host_undos&&!move.review?.undone_batches&&host.study.target_document_id===start.canvas.document_id;
  if(!valid()) return;
  try {
    const after=await peek(host);
    if(!after.revision||!valid()) throw Error('Stale preview.');
    const elements=visibleElements(host.study.elements,{width:after.width,height:after.height,target:host.study.previous_targets?.length??0});
    const service=host.visualProgress??=new VisualProgress(host.store.stateDirectory);
    status(host,'Clipstral is checking the painting and registered subjects…');
    const evidence=await service.compare({...start,after,afterPixels:await pixels(host,after.unguided_path??after.image_path),
      elements,move,signal:host.lunaSignal(),source:async id=>{
        const ref=host.study.references?.find(r=>r.id===id);
        return ref?.path ? pixels(host,ref.path).catch(()=>null) : null;
      }});
    if(!valid()) return;
    const current=await peek(host);
    if(!valid()||current.document_id!==after.document_id||current.revision!==after.revision)
      throw Error('The painting changed during inspection.');
    move.visual_progress={...evidence,document:after.document_id};
    const changed=evidence.rows.filter(r=>r.bounds&&!r.unchanged);
    status(host,'Clipstral measured '+changed.length+' changed regions. '+evidence.rows.filter(r=>r.bounds&&r.unchanged).length+
      ' unchanged. '+(evidence.omitted?evidence.omitted+' unmeasured. ':'')+'Similarity is advisory.');
  } catch {
    if(valid()) status(host,'Clipstral could not verify this move. Check the canvas, local model and FFmpeg. No progress score.');
  }
}
