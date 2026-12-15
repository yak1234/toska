// SPDX-License-Identifier: GPL-3.0-or-later
// node scripts/brush-footprints.ts --dev   (hidden Toska Dev, empty and idle)
// Inspect the PNGs before copying the printed folder's brush-footprints.json into src.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { decodeRgba } from '../src/png-rgba.ts';

type Fields = Record<string, unknown>;
export function requireDev(state: Fields, chat: Fields) {
  if (state.settings_folder !== 'ToskaDev' || state.bridge_port !== 5680 || state.has_canvas !== false ||
      chat.session_active !== false || chat.native_paths !== true) throw Error('Requires idle native Toska Dev with no canvas.');
}

// Cross sections of a black-on-white stroke, excluding its caps. Span includes gaps,
// ink is equivalent opaque px. A split requires a drop and recovery of 32 grey levels.
export function measure(image: {width:number; height:number; data:Uint8Array}, x0:number, y0:number, w:number, h:number) {
  let span = 0, ink = 0, continuity = 0, split = 0;
  for (let x=x0; x<x0+w; x++) {
    let first = h, last = -1, peak = 0, valley = 255, separated = false;
    for (let y=0; y<h; y++) {
      const dark = 255-image.data[((y+y0)*image.width+x)*4]!;
      ink += dark/255;
      if (dark >= 16) { first = Math.min(first,y); last=y; }
      if (dark <= peak-32) valley = Math.min(valley,dark);
      if (dark >= valley+32) separated=true;
      peak=Math.max(peak,dark);
    }
    if (last >= 0) { span += last-first+1; continuity++; }
    if (separated) split++;
  }
  const mean = (n:number) => Number((n/w).toFixed(3));
  return {span:mean(span), ink:mean(ink), continuity:mean(continuity), split:mean(split)};
}

const presets = ['f) Bristles-1 Details', 'f) Bristles-2 Flat Rough', 'b) Basic-5 Size'];
const sizes = [1,2,3,4,6,8,10,12,16,24,32,48,64,96];
const conditions = [0.35,0.7,1].flatMap(pressure => [0,0.5,1].map(speed => ({pressure,speed})));
const width = 384*conditions.length, height = 160*sizes.length;
const grid = conditions.flatMap(({pressure,speed}, col) => sizes.map((size,row) => {
  const x = 384*col+72, y = row*160+80;
  return {size,pressure,speed,x,y,stroke:{start:[x,y],segments:[[x+80,y,x+160,y,x+240,y]],size,
    opacity:1, flow:1, color:'#000000', pressure:[pressure,pressure], speed:[speed,speed]}};
}));

async function bridge(action:string, params:Fields={}) {
  const response = await fetch('http://127.0.0.1:5680', {method:'POST', redirect:'error',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify({action,params,timeout:120}),signal:AbortSignal.timeout(140000)});
  const data = await response.json() as Fields;
  if (!response.ok || data.error) throw Error(String(data.error ?? response.status));
  return data;
}

// A new document may unhide Dev. Restore only the previously hidden process,
// leaving it alone if it became the active app.
function hiddenDev() {
  const run = (script: string) => execFileSync('osascript', ['-l','JavaScript','-e',
    'ObjC.import("AppKit"); ' + script], {encoding:'utf8'}).trim();
  const pid = Number(execFileSync('lsof', ['-nP','-t','-iTCP@127.0.0.1:5680','-sTCP:LISTEN'], {encoding:'utf8'}));
  if (!Number.isInteger(pid) || pid <= 0) throw Error('Could not identify Dev bridge process.');
  const app = `const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid}); `;
  if (run(app + 'app.localizedName.js === "Toska Dev" && app.hidden && !app.active;') !== 'true')
    throw Error('Requires a hidden Toska Dev instance.');
  return () => run(app + 'if (app.localizedName.js === "Toska Dev" && !app.active && !app.hidden) app.hide;');
}

export function readSheet(bytes: Buffer) {
  const image = decodeRgba(bytes, width*height, {ignoreColour:true});
  if (!image || image.width!==width || image.height!==height) throw Error('Unexpected native PNG');
  return grid.map(({size,pressure,speed,x,y}) =>
    ({size,pressure,speed,...measure(image,x+72,y-80,96,160)}));
}

async function capture() {
  const root = resolve('output');
  await mkdir(root,{recursive:true});
  const out = await mkdtemp(join(root,'brush-footprints-'));
  console.log(out);
  const capturedAt = new Date().toISOString();
  const stamp = capturedAt.slice(0,16).replace(/[-:T]/g,'');
  const sheets = [];
  for (const [index,preset] of presets.entries()) {
    const session = randomUUID();
    const dir = join(out,'benchmark-runs',stamp+'-tool-choice','footprints-'+index,session);
    await mkdir(dir,{recursive:true});
    const creative = (operation:string,params:Fields={}) => bridge('creative',{operation,params,session_id:session,operation_id:randomUUID()});
    const state = await bridge('health'), chat = await bridge('creative',{operation:'health',params:{}});
    requireDev(state,chat);
    const restoreHidden = hiddenDev();
    const png = join(out,index+'.png');
    await creative('begin',{mode:'new', name:'Footprints '+index, width,height, background:'#ffffff', output_dir:dir});
    try {
      restoreHidden();
      const result = await creative('paint_pass',{name:preset,preset,strokes:grid.map(g=>g.stroke),sample_below:false});
      const job = result.stroke_job as Fields;
      if (result.pressure !== 'applied' || result.speed !== 'applied' || job?.strokes !== grid.length || result.stopped)
        throw Error('Incomplete native pen pass '+JSON.stringify([result.pressure,result.speed,job]));
      await bridge('save',{path:png});
    } finally {
      try { await creative('end'); }
      finally {
        const closed = await bridge('creative',{operation:'close_benchmark_copy',params:{path:join(dir,'painting.kra')}});
        restoreHidden();
        if (!closed.closed) throw Error('Could not close probe sheet.');
      }
    }
    const samples = readSheet(await readFile(png));
    sheets.push({preset,krita:state.krita_version,build:(chat.build as Fields).build_id,samples});
    console.log(preset,samples.length);
  }
  await writeFile(join(out,'brush-footprints.json'),JSON.stringify({capturedAt,sheets})
    .replaceAll('{"size":','\n    {"size":').replaceAll('{"preset":','\n  {"preset":')+'\n');
}

if (process.argv[1] && resolve(process.argv[1])===import.meta.filename && process.argv[2]==='--dev') await capture();
