import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Value} from 'typebox/value';
import {paintingTools} from '../src/tools.mjs';
import {planSurface} from '../src/surface-tools.mjs';
import {recipeSchema} from '../src/stroke-generator.mjs';
import {typedMarks} from '../src/typed-strokes.ts';
import {mutates} from '../src/craft.mjs';

const region = [500, 320, 800, 600];
const request = {material:'water',name:'Harbour',preset:'Brush',region};
function pixels(stripes = 0) {
  const data = Buffer.alloc(200*150*4, 255);
  for (let i=0; i<200*150; i++) data.fill(stripes && Math.floor((i%200)/stripes)%2 ? 40 : 140, i*4, i*4+3);
  return {data,width:200,height:150};
}

test('material scales to measured spacing in document pixels and honours explicit choices', () => {
  const fine = planSurface(pixels(4), region, request);
  const smooth = planSurface(pixels(), region, request);
  assert.ok(fine.recipe.size[1] < smooth.recipe.size[1]);
  assert.equal(fine.surface.feature_width_px,16);
  assert.equal(fine.recipe.direction,'horizontal');
  assert.equal(fine.recipe.colour_from,'form');
  const profiles = new Set();
  for (const material of ['skin','hair','fabric','foliage','water','clouds','stone','metal','architecture']) {
    const {recipe} = planSurface(pixels(), region, {...request,material});
    assert.ok(Value.Check(recipeSchema,recipe));
    profiles.add(JSON.stringify([recipe.size, recipe.length, recipe.direction, recipe.opacity]));
  }
  assert.equal(profiles.size,9);
  const {recipe} = planSurface(pixels(), region, {...request,size:[1,1],palette:['#00aaff'],direction:'vertical',density:2});
  assert.equal(recipe.stroke_count,2048);
  assert.deepEqual(recipe.size,[1,1]);
  assert.equal(recipe.direction,'vertical');
  assert.equal(recipe.colour_from,'palette');
  assert.throws(()=>planSurface(pixels(), region, {...request, region:[0,0,800,600]}), /view/);
});

async function harness(t) {
  const directory = await mkdtemp(join(tmpdir(),'surface-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const image_path = join(directory,'image.png');
  await writeFile(image_path,'canvas');
  const calls=[];
  const runtime={mode:'agent',executionPhase:'agent',study:{directory},emit(){},
    decisionObservation:{width:1400,height:1000,region,image_path},
    async callNative(op,args,id) {
      if (op==='trace_reference') return {...pixels(),rgba_base64:pixels().data.toString('base64'),sha256:args.sha256};
      calls.push({op,args,id});
      return {layer_id:'layer-'+calls.length,checkpoint:'test.kra'};
    }};
  const tools = paintingTools(runtime);
  return {runtime, calls, surface: tools.find(t=>t.name==='repaint_surface'), light:tools.find(t=>t.name==='relight_region')};
}

test('adaptive marks use guarded recipe chunks, replay the original plan, and respect stop', async t => {
  const {runtime,calls,surface}=await harness(t);
  const args={...request,size:[5,7],palette:['#112233']};
  const result=await surface.execute('water',args);
  assert.ok(calls.length>1 && calls.length<=8);
  assert.ok(calls.every(({op,args})=>op==='paint_pass' && args.strokes.length<=256 && args.strokes.every(s=>s.color==='#112233')));
  assert.equal(result.details.surface.material,'water');
  assert.deepEqual(typedMarks({tool:'repaint_surface',args}).broad,['repaint_surface']);
  const count=calls.length;
  runtime.decisionObservation.image_path=null;
  const replay=await surface.execute('water',args);
  assert.deepEqual(replay.details.surface,result.details.surface);
  assert.equal(calls.length,count);
  await assert.rejects(surface.execute('water',{...args,material:'hair'}),/different arguments/);
  runtime.cancelRequested=true;
  await assert.rejects(surface.execute('water2',args),/stopped/);
  assert.equal(calls.length,count);
});

test('relight is a guarded mutation, validates amount and uses the dedicated native op', async t => {
  const {calls,light}=await harness(t);
  const args={name:'Key light',box:region,amount:.4};
  assert.equal(mutates('relight'),true);
  assert.equal(mutates('relight_preview'),false);
  for (const amount of [0,3,NaN]) await assert.rejects(light.execute('key',{...args,amount}));
  await light.execute('key',args);
  assert.deepEqual(calls,[{op:'relight',args,id:'key'}]);
});

test('default marks sample local colours from the observed canvas, then stop between chunks', async t => {
  const {runtime, calls, surface}=await harness(t);
  const dispatch=runtime.callNative;
  runtime.callNative=async (...params)=>{
    const result=await dispatch(...params);
    if (params[0]==='paint_pass') runtime.cancelRequested=true;
    return result;
  };
  const result=await surface.execute('hair',{...request,material:'hair'});
  assert.equal(calls.length,1);
  assert.equal(result.details.status,'stopped');
  assert.equal(result.details.form_from,'canvas');
  assert.ok(calls[0].args.strokes.some(s=>s.color!=='#808080'));
});

test('approved studies use measured sizes even when the painter fills optional knobs',async t=>{
 const {runtime,surface}=await harness(t);
 runtime.goal={run_stages:true};
 runtime.currentMove={stage_history:{step_id:'brushwork'},intent:'Paint this scene with varied water and foliage.'};
 const args={...request,palette:['#112233'],size:[5,7],length:[10,20]};
 const result=await surface.execute('measured',args);
 const expected=planSurface(pixels(),region,request);
 assert.deepEqual(result.details.surface.size,expected.surface.size);
 assert.deepEqual(result.details.surface.length,expected.surface.length);
 assert.equal(result.details.surface.scale_source,'adaptive');
 runtime.currentMove.intent='Use a 5–7 px brush for the water.';
 const fixed=await surface.execute('fixed',args);
 assert.deepEqual(fixed.details.surface.size,args.size);
 assert.equal(fixed.details.surface.scale_source,'artist');
});

test('surface gestures reach the pass and retain explicit paint handling with immutable evidence', async t=>{
 const {runtime,calls,surface}=await harness(t);
 const opts={...request,dry_brush:.5,wet_pickup:.25,depletion:.6,broken_color:.3,mark_scale:'accent'};
 const {details}=await surface.execute('touch',opts);
 assert.ok(calls[0].args.strokes.every(s=>s.tilt?.length && s.time_ms.at(-1)>0 && s.rotation.length===s.speed.length));
 assert.equal(details.surface.handling.wet_pickup,.25);
 assert.equal(details.surface.mark_scale,'accent');
 assert.equal(details.surface.style_source,'canvas');
 assert.equal(details.surface.local_style.spacing_px,null);
 assert.equal(details.surface.deposit,undefined);
 await assert.rejects(surface.execute('bad',{...opts,depletion:1.01}));
 const mass=await surface.execute('mass',{...opts,mark_scale:'mass'});
 assert.ok(mass.details.surface.size[1]>details.surface.size[1]);
});

test('calibration resolves bristles on broad surfaces while respecting narrow features and artist size',()=>{
 const args={...request,preset:'f) Bristles-1 Details',material:'hair'};
 const broad=planSurface(pixels(),region,args);
 assert.ok(broad.recipe.size[0]>=24);
 const fine=planSurface(pixels(4),region,args);
 assert.ok(fine.recipe.size[1]<16);
 assert.ok(fine.surface.calibration.constrained);
 assert.deepEqual(planSurface(pixels(),region,{...args,size:[2,3]}).recipe.size,[2,3]);
});

test('each native brush sample survives replay without re-reading a changed canvas',async t=>{
 const {runtime,surface}=await harness(t);
 const {encodeRgba}=await import('../src/shapes/png.ts');
 const original=runtime.callNative;
 let reads=0;
 Object.assign(runtime.decisionObservation,{brush_tiles:true,document_id:'study',revision:'before'});
 runtime.currentMove={brush_tiles:true};
 runtime.callNative=async(op,args,id)=>{
   if(op==='inspect_multiscale'){
     assert.equal(args.retain,false);
     const data=Buffer.alloc(16*16*4,255);
     if(reads++) data[28]=100;
     return {status:'ok',tiles:[{rect:[600,400,16,16],png:encodeRgba({width:16,height:16,data}).toString('base64')}]};
   }
   const out=await original(op,args,id);
   if(op==='paint_pass') runtime.decisionObservation.revision='after';
   return out;
 };
 const {details}=await surface.execute('native',request);
 assert.equal(details.surface.deposit.significant_pixels,1);
 assert.equal(runtime.currentMove.brush_passes[0].deposit.sample_pixels,256);
 assert.deepEqual((await surface.execute('native',request)).details.surface.deposit,details.surface.deposit);
 assert.equal(reads,2);
 assert.equal(runtime.currentMove.brush_passes.length,1);
});
