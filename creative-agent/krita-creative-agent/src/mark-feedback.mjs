// SPDX-License-Identifier: GPL-3.0-or-later
import {decodeRgba} from './png-rgba.ts';

// Sample two axes in the placed image. A single boundary has no repeat interval.
// An axial mean keeps opposite flow directions equivalent.
export function localStyle(field,[x,y,w,h]) {
  let a=0,b=0,n=0,changes=0,samples=0;
  const intervals=[];
  for(const vertical of [false,true]) {
    const length=vertical?h:w, step=Math.max(1,length/128);
    for(let line=0;line<16;line++){
      let previous=null,last=-1,inside=false;
      for(let s=0;s<length;s+=step){
        const u=x+(vertical?(line+.5)*w/16:s),v=y+(vertical?s:(line+.5)*h/16);
        const colour=field.colour(u,v);
        if(!colour){previous=null;last=-1;inside=false;continue;}
        const flow=field.flow(u,v);
        if(flow){const [dx,dy]=flow;a+=dx*dx-dy*dy;b+=2*dx*dy;n++;}
        if(previous){
          samples++;
          const edge=colour.some((value,i)=>Math.abs(value-previous[i])>=18);
          if(edge && !inside){
            changes++;
            if(last>=0)intervals.push(s-last);
            last=s;
          }
          inside=edge;
        }
        previous=colour;
      }
    }
  }
  intervals.sort((p,q)=>p-q);
  const coherence=n?Math.hypot(a,b)/n:0;
  return {spacing_px:intervals.length>=4?Math.round(10*intervals[Math.floor(intervals.length/2)])/10:null,
    axis_degrees:coherence>.25?(Math.round(Math.atan2(b,a)*90/Math.PI)+180)%180:null,
    coherence:Math.round(coherence*100)/100,texture:Math.round(1000*changes/Math.max(1,samples))/1000};
}

// The plugin returns a guide-free document tile. Never replace the move-level
// comparison token or compare different documents or differently aligned crops.
export async function brushTile(runtime,region) {
  const view=runtime.decisionObservation;
  if(!(view?.brush_tiles || runtime.currentMove?.brush_tiles) || !view || !view.document_id || !view.revision || runtime.cancelRequested || runtime.faulted)return null;
  try {
    const out=await runtime.callNative('inspect_multiscale',{regions:[region],retain:false,expected_revision:view.revision});
    const tile=out?.tiles?.[0];
    if(out?.status!=='ok'||!tile || tile.rect?.length!==4 || !tile.rect.every(Number.isInteger))return null;
    const pixels=decodeRgba(Buffer.from(tile.png,'base64'),512*512,{ignoreColour:true});
    if(!pixels || pixels.width!==tile.rect[2] || pixels.height!==tile.rect[3])return null;
    return {rect:tile.rect,pixels,document:view.document_id};
  } catch {return null;}
}

export function measureMarks(before,after,[x,y,w,h]){
  if(!before||!after||before.document!==after.document||before.rect.some((v,i)=>v!==after.rect[i]))return null;
  const [left,top,width,height]=before.rect;
  const a=before.pixels.data,b=after.pixels.data;
  let sample_pixels=0,changed_pixels=0,significant_pixels=0;
  for(let py=Math.max(top,y);py<Math.min(top+height,y+h);py++)
    for(let px=Math.max(left,x);px<Math.min(left+width,x+w);px++){
      const i=4*((py-top)*width+px-left);
      sample_pixels++;
      if(!a[i+3]&&!b[i+3])continue;
      const delta=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]),Math.abs(a[i+3]-b[i+3]));
      if(delta)changed_pixels++;
      if(delta>=8)significant_pixels++;
    }
  if(!sample_pixels)return null;
  return {tile:before.rect,sample_pixels,changed_pixels,significant_pixels,
    ...(significant_pixels===0?{note:'No channel changed by 8/255 in this sample. Inspect placement, preset footprint and local contrast before repeating. Subtle changes may be intentional.'}:{})};
}
