// SPDX-License-Identifier: GPL-3.0-or-later
import {createHash} from 'node:crypto';
import {cropRgba} from './brushwork-score.ts';
import {reduceRgba} from './bounded-image.ts';
import {encodeRgba} from './shapes/png.ts';
import {embedLocal,model} from './clipstral.mjs';
import {modelDirectory} from './shapes/model.ts';

const fingerprint=v=>createHash('sha256').update(typeof v==='string'?'text':'png').update(v).digest('hex');
const round=x=>Math.round(x*10000)/10000;
function similarity(a,b) {
  const dot=(v,w)=>v.reduce((sum,x,i)=>sum+x*w[i],0);
  const score=dot(a,b)/Math.sqrt(dot(a,a)*dot(b,b));
  if(!Number.isFinite(score)) throw Error('Invalid visual measurement.');
  return score;
}
const png=img=>encodeRgba(reduceRgba(img,1024*1024));
function region(img,bounds,canvas) {
  const [x,y,w,h]=bounds;
  if(!bounds.every(Number.isFinite)||w<=0||h<=0||x<0||y<0||x+w>canvas.width||y+h>canvas.height)
    throw Error('Element is outside this canvas.');
  const sx=img.width/canvas.width,sy=img.height/canvas.height;
  return png(cropRgba(img,[x*sx,y*sy,w*sx,h*sy]));
}
export class VisualProgress {
  constructor(dataDir,embed=embedLocal) {
    this.directory=modelDirectory(dataDir,model);
    this.embed=embed;
    this.cache=new Map();
  }
  async compare({canvas,after,beforePixels,afterPixels,elements,move,source,signal}) {
    if(!canvas.document_id||canvas.document_id!==after.document_id||canvas.region||after.region||
      !canvas.width||!canvas.height||canvas.width!==after.width||canvas.height!==after.height||
      !beforePixels||!afterPixels||beforePixels.width!==afterPixels.width||beforePixels.height!==afterPixels.height)
      throw Error('Canvas changed or could not be decoded.');
    const missing=new Map(),values=new Map();
    const add=value=>{
      const key=fingerprint(value);
      if(this.cache.has(key)) values.set(key,this.cache.get(key));
      else missing.set(key,value);
      return key;
    };
    const request=String(move.request??'').trim().slice(0,320);
    const priority=e=>e.move===move.number?2:request.toLowerCase().includes(e.name.toLowerCase())?1:0;
    const selected=elements.filter(e=>e.name?.trim()&&e.bounds?.length===4)
      .sort((a,b)=>priority(b)-priority(a)||b.move-a.move).slice(0,8);
    const jobs=[];
    if(request) jobs.push({name:'Whole scene',a:add(png(beforePixels)),b:add(png(afterPixels)),text:add(request)});
    for(const e of selected) {
      signal?.throwIfAborted();
      const a=add(region(beforePixels,e.bounds,canvas)),b=add(region(afterPixels,e.bounds,canvas));
      // A flattened foundation's entire reference isn't the individual doorway.
      const id=!e.foundation && e.source_ids?.[0];
      const asset=id && await source(id);
      jobs.push({name:e.name,bounds:e.bounds,id:id||undefined,a,b,text:add(e.name),asset:asset?add(png(asset)):undefined});
    }
    if(!jobs.length) throw Error('No subject or move description to measure.');
    if(missing.size) {
      const vectors=await this.embed(this.directory,[...missing.values()],signal);
      if(vectors.length!==missing.size) throw Error('Incomplete visual evidence.');
      let i=0;
      for(const key of missing.keys()) values.set(key,vectors[i++]);
    }
    signal?.throwIfAborted();
    const rows=jobs.map(({name,bounds,id,a,b,text,asset})=>{
      const pair=key=>{
        const before=similarity(values.get(a),values.get(key)),after=similarity(values.get(b),values.get(key));
        return {before:round(before),after:round(after),delta:round(after-before)};
      };
      const row={name,bounds,source_id:id,unchanged:a===b,intent:pair(text)};
      if(asset) {
        row.source=pair(asset);
        for(const other of jobs) {
          if(!other.asset||other.asset===asset) continue;
          const score=round(similarity(values.get(b),values.get(other.asset)));
          if(score>(row.closer_source?.score??row.source.after)) row.closer_source={name:other.name,source_id:other.id,score};
        }
      }
      return row;
    });
    for(const [k,v] of values) this.cache.set(k,v);
    while(this.cache.size>128) this.cache.delete(this.cache.keys().next().value);
    return {model:model.name,revision:model.revision,canvas_revision:after.revision,rows,omitted:elements.length-selected.length};
  }
}
export function previousProgress(moves,target) {
  const move=moves?.findLast(m=>m.status==='kept');
  if(!target||move?.visual_progress?.document!==target) return;
  return {move:move.number,rows:move.visual_progress.rows,omitted:move.visual_progress.omitted};
}
