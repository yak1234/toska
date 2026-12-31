// SPDX-License-Identifier: GPL-3.0-or-later
// Bounded, off-document layout. The vision model may place the supplied sources, never supply pixels or file paths.
import { settleSubjects } from './depth/support.ts';
import { projectLayout } from './depth-layout.ts';
import { reduceRgba } from './bounded-image.ts';
import { encodeRgba } from './shapes/png.ts';

export function picture(image, side = 640) {
  const max = Math.round(image.width * image.height * Math.min(1,side/Math.max(image.width,image.height))**2);
  return {type:'image', mimeType:'image/png', data:encodeRgba(reduceRgba(image,Math.max(1,max))).toString('base64')};
}

function paper(width,height) {
  return {width,height,data:Buffer.alloc(width*height*4,Buffer.from([239,236,228,255]))};
}

// Only opaque sources need a cutout. Scan the outline in normalized source coordinates
// and soften its edge. Keep the original pixels and any artist-supplied alpha intact.
function subjectImage(source,outline) {
  const {width,height,data}=source;
  if (Math.min(width,height)<24) return source;
  for (let i=3;i<data.length;i+=4) if (data[i]<250) return source;
  const masked=Buffer.from(data);
  const feather=Math.max(1,Math.round(Math.min(width,height)*.018));
  let area=0;
  for (let y=0;y<height;y++) {
    const hits=[], v=(y+.5)/height;
    for(let i=0;i<outline.length;i++) {
      const [x0,y0]=outline[i], [x1,y1]=outline[(i+1)%outline.length];
      if((y0>v)!==(y1>v)) hits.push(width*(x0+(v-y0)*(x1-x0)/(y1-y0)));
    }
    hits.sort((a,b)=>a-b);
    let edge=0;
    for(let x=0;x<width;x++) {
      while(edge<hits.length && hits[edge]<x+.5) edge++;
      const blend=edge%2 ? Math.min(1,(x+.5-hits[edge-1])/feather,(hits[edge]-x-.5)/feather) : 0;
      masked[(y*width+x)*4+3]=Math.round(255*blend);
      area+=blend;
    }
  }
  return area>=width*height*.002 ? {width,height,data:masked} : source;
}

function validSubject(points) {
  return Array.isArray(points) && points.length>=3 && points.length<=64 &&
    points.every(p=>Array.isArray(p) && p.length===2 && p.every(v=>Number.isFinite(v) && v>=0 && v<=1));
}

// Aspect-preserving cover for the ground, contain for subjects. Average source pixels before compositing alpha.
function place(target,source,[x,y,w,h],cover=false) {
  const scale = (cover ? Math.max : Math.min)(w/source.width,h/source.height);
  const width = Math.max(1,Math.round(source.width*scale)), height = Math.max(1,Math.round(source.height*scale));
  const src = reduceRgba(source,width*height);
  const left = Math.round(x+(w-width)/2), top = Math.round(y+(h-height)/2);
  for (let py=Math.max(top,0); py<Math.min(target.height,top+height); py++) {
    const row = Math.floor((py-top)*src.height/height)*src.width;
    for (let px=Math.max(left,0); px<Math.min(target.width,left+width); px++) {
      const i = (row+Math.floor((px-left)*src.width/width))*4, j = (py*target.width+px)*4;
      const alpha = src.data[i+3]/255;
      for (let c=0;c<3;c++) target.data[j+c] = Math.round(src.data[i+c]*alpha+target.data[j+c]*(1-alpha));
    }
  }
}

export function frame(source,width,height) {
  const target=paper(width,height);
  place(target,source,[0,0,width,height],true);
  return target;
}

export function comparison(images) {
  const h = 520;
  const widths = images.map(im=>Math.min(720,Math.max(1,Math.round(h*im.width/im.height))));
  const target = paper(widths.reduce((n,w)=>n+w+8,-8),h);
  let x = 0;
  images.forEach((im,i)=>{ place(target,im,[x,0,widths[i],h]); x+=widths[i]+8; });
  return encodeRgba(target);
}

function defaultLayout(n,right) {
  const cols=Math.ceil(Math.sqrt(n-1)), rows=Math.ceil((n-1)/cols);
  return [[1,0,0,1,1], ...Array.from({length:n-1},(_,i)=>{
    const col=i%cols, row=Math.floor(i/cols);
    return [i+2,(col+(right ? .37 : .03))/cols,(row+(right ? .22 : .30))/rows,.6/cols,.65/rows];
  })];
}

export async function layoutPair({sources,request,width,height,reader,signal,previous,fixedGround=false,estimateDepth}) {
  let layouts, subjects;
  if (reader) {
    const prompt = [
      'Plan two distinct compositions A and B for one coherent painting with shared light, depth and a clear focal point.',
      'The artist asks: '+request,
      'Canvas '+width+' by '+height+'. Return ONLY JSON {"A":[[1,0,0,1,1],[2,0.3,0.2,0.6,0.7]],"B":[...]}.',
      'Each row is [one-based source index,left,top,width,height] in fractions 0 to 1, back to front.',
      'Include every source. First is the full-bleed environment [id,0,0,1,1], used once. For simple flat layouts use each subject once.',
      fixedGround ? 'Source 1 is the established foundation. Keep it first in both layouts.' : '',
      'For scenes with depth or repeated appearances, keep the first row and replace ALL subject rows with objects with keys source (index), name, depth, foot [x,y], and height.',
      'Use unique positional names. Depth 0 is far and 1 is near. Foot is bottom center on the supporting surface and height is a fraction of canvas height. Allow room for source aspect. Keep subjects inside the canvas.',
      'Repeat a subject only when requested, up to 12 extra instances. For same-size upright subjects on one floor, estimate height directly from nearby architecture. Inspect the floor boundary at the proposed x. Both feet must land inside visible floor below the wall base, never on walls. The nearer foot must have a larger y and the nearer figure a larger height. Keep head levels similar for a level camera at eye height.',
      'If the artist requests partial overlap of exactly two appearances of one subject, give ONLY the nearer object an overlap field between 0 and 1 (fraction of narrower box, around 0.35 for small visible contact). The renderer will bring their centers together around the proposed midpoint. Otherwise omit overlap.',
      'When all subjects stand on one visible floor and source 1 is the environment, use subject objects and add a top-level "floor_bbox_2d" array alongside A and B. Locate the foreground floor of source 1 as [left,top,right,bottom] on a 0–1000 grid. Exclude distant floors through doorways. Omit if unsure or on different levels.',
      sources.map(({image},i)=>'Source '+(i+1)+': '+image.width+' by '+image.height+', width as a fraction of canvas width per unit of normalized height: '+(image.width/image.height*height/width).toFixed(4)).join('\n'),
      'For foreground subjects from opaque images include a subjects object keyed by source number, e.g. "subjects":{"2":[[0.2,0.1],[0.7,0.15],[0.6,0.8],[0.3,0.85]]}. Trace the requested subject silhouette closely using 12–40 [x,y] points in ORIGINAL SOURCE fractions, excluding its old sky, ground and frame. Omit outlines for intentional rectangular artwork.',
      previous ? 'Revise these earlier placements: '+JSON.stringify(previous) : '',
    ].join('\n');
    try {
      const images = sources.map(({name,image},i)=>({label:'Source '+(i+1)+' '+name,picture:picture(image,fixedGround && i===0 ? 1024 : 384)}));
      const {text} = await reader({prompt,images,signal,layout:true});
      const {A,B,subjects:outlines,floor_bbox_2d} = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi,''));
      const plans=[A,B].map(plan=>projectLayout(plan,sources,width,height,fixedGround,floor_bbox_2d));
      if (plans.every(Boolean) && JSON.stringify(plans[0].rows)!==JSON.stringify(plans[1].rows)) { layouts=plans; subjects=outlines; }
    } catch { signal.throwIfAborted(); } // Offline or malformed response: offer editable local placements.
  }
  signal.throwIfAborted();
  const fallback = !layouts;
  if (!layouts) {
    const right = /\bright\b/i.test(request.split('\n').at(-1));
    layouts = [right,!right].map(side=>({rows:defaultLayout(sources.length,side)}));
  }
  let depthStatus;
  if (estimateDepth && layouts.some(plan=>plan.sharedFloor) && layouts[0].rows[0][0]===layouts[1].rows[0][0]) {
    const ground=sources[layouts[0].rows[0][0]-1].image;
    try {
      const depth=await estimateDepth(frame(ground,width,height),signal);
      signal.throwIfAborted();
      depthStatus='unchanged';
      for(const plan of layouts){
        if(plan.sharedFloor && settleSubjects(plan,depth)) depthStatus='adjusted';
      }
    } catch {
      signal.throwIfAborted();
      depthStatus='unavailable';
    }
  }
  const cutouts=new Map();
  const options = layouts.map(({rows,appearances})=>{
    const layout=rows.map((row,i)=>i && validSubject(subjects?.[row[0]]) ? [...row,subjects[row[0]]] : row);
    const image = paper(width,height);
    layout.forEach(([id,x,y,w,h,outline],i)=>{
      const source=sources[id-1].image;
      if (outline && !cutouts.has(id)) cutouts.set(id,subjectImage(source,outline));
      place(image,outline ? cutouts.get(id) : source,i ? [x*width,y*height,w*width,h*height] : [0,0,width,height],i===0);
    });
    return {image,layout,...(appearances ? {appearances} : {})};
  });
  return {options,fallback,depthStatus};
}
