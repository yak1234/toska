// SPDX-License-Identifier: GPL-3.0-or-later
// Bounded, off-document layout. The vision model may place the supplied sources, never supply pixels or file paths.
import { reduceRgba } from './bounded-image.ts';
import { encodeRgba } from './shapes/png.ts';

export function picture(image, side = 640) {
  const max = Math.round(image.width * image.height * Math.min(1,side/Math.max(image.width,image.height))**2);
  return {type:'image', mimeType:'image/png', data:encodeRgba(reduceRgba(image,Math.max(1,max))).toString('base64')};
}

function paper(width,height) {
  return {width,height,data:Buffer.alloc(width*height*4,Buffer.from([239,236,228,255]))};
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

function validLayout(plan,n) {
  return Array.isArray(plan) && plan.length===n && new Set(plan.map(row=>row?.[0])).size===n &&
    plan.every(row=>Array.isArray(row) && row.length===5 && row.every(Number.isFinite) &&
      Number.isInteger(row[0]) && row[0]>=1 && row[0]<=n &&
      row[1]>=0 && row[2]>=0 && row[3]>=.03 && row[4]>=.03 && row[1]+row[3]<=1.001 && row[2]+row[4]<=1.001);
}

function defaultLayout(n,right) {
  const cols=Math.ceil(Math.sqrt(n-1)), rows=Math.ceil((n-1)/cols);
  return [[1,0,0,1,1], ...Array.from({length:n-1},(_,i)=>{
    const col=i%cols, row=Math.floor(i/cols);
    return [i+2,(col+(right ? .37 : .03))/cols,(row+(right ? .22 : .30))/rows,.6/cols,.65/rows];
  })];
}

export async function layoutPair({sources,request,width,height,reader,signal,previous}) {
  let layouts;
  if (reader) {
    const prompt = [
      'Plan two distinct compositions A and B for one coherent painting with shared light, depth and a clear focal point.',
      'The artist asks: '+request,
      'Canvas '+width+' by '+height+'. Return ONLY JSON {"A":[[1,0,0,1,1],[2,0.3,0.2,0.6,0.7]],"B":[...]}.',
      'Each row is [one-based source index,left,top,width,height] in fractions 0 to 1, back to front.',
      'Use EVERY source exactly once per layout. First is the full-bleed environment, other subjects fit their boxes preserving transparency and aspect. Do not hide any subject.',
      previous ? 'Revise these earlier placements: '+JSON.stringify(previous) : '',
    ].join('\n');
    try {
      const images = sources.map(({name,image},i)=>({label:'Source '+(i+1)+' '+name,picture:picture(image,384)}));
      const {text} = await reader({prompt,images,signal});
      const {A,B} = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi,''));
      if ([A,B].every(p=>validLayout(p,sources.length)) && JSON.stringify(A)!==JSON.stringify(B)) layouts=[A,B];
    } catch { signal.throwIfAborted(); } // Offline or malformed response: offer editable local placements.
  }
  signal.throwIfAborted();
  const fallback = !layouts;
  if (!layouts) {
    const right = /\bright\b/i.test(request.split('\n').at(-1));
    layouts = [defaultLayout(sources.length,right),defaultLayout(sources.length,!right)];
  }
  const options = layouts.map(layout=>{
    const image = paper(width,height);
    layout.forEach(([id,x,y,w,h],i)=>place(image,sources[id-1].image,i ? [x*width,y*height,w*width,h*height] : [0,0,width,height],i===0));
    return {image,layout};
  });
  return {options,fallback};
}
