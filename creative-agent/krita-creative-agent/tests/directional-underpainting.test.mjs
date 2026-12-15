import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {generateReferencePlan} from '../src/reference-generator.mjs';
import {referenceTools,canvasSteps} from '../src/reference-tool.mjs';

const canvas={width:96,height:96},box=[0,0,96,96];
const recipe={name:'Study',reference_id:'ref',preset:'Basic',source:box,target:box,seed:42,focal_regions:[[32,32,32,32]]};
const image={...canvas,data:Buffer.alloc(96*96*4)};
for(let y=0;y<96;y++)for(let x=0;x<96;x++)image.data.set(x<47?[255,0,0,255]:[0,76,0,255],4*(y*96+x));
const length=s=>Math.hypot(s.start[0]-s.segments[0][4],s.start[1]-s.segments[0][5]);
const average=values=>values.reduce((sum,x)=>sum+x,0)/values.length;
test('directional studies follow even equal-value colour boundaries and preserve the sampling budget',()=>{
 const args={...recipe,steps:[12,6,3]};
 const plan=generateReferencePlan(args,image,canvas,{directional:true});
 assert.deepEqual(plan,generateReferencePlan(args,image,canvas,{directional:true}));
 assert.equal(plan.total,generateReferencePlan(args,image,canvas).total);
 const [coarse,fine,focal]=plan.passes.map(p=>p.strokes);
 assert.ok(plan.passes.every(pass=>pass.strokes.every(s=>length(s)>0)));
 assert.ok(average(coarse.map(length))>average(fine.map(length))*2);
 assert.ok(average(fine.map(length))>average(focal.map(length))*2);
 const edge=fine.filter(s=>Math.abs((s.start[0]+s.segments[0][4])/2-47)<3);
 assert.ok(edge.length>=5);
 assert.ok(edge.every(s=>Math.abs(s.start[0]-s.segments[0][4])<.01));
 assert.ok(average(edge.map(s=>s.size))<average(fine.map(s=>s.size)));
 assert.ok(average(edge.map(s=>s.opacity))>average(fine.map(s=>s.opacity)));
 for(const s of fine){
  assert.ok(['#ff0000','#004c00'].includes(s.color));
  assert.ok((s.start[0]-47)*(s.segments[0][4]-47)>=0);
 }
 for(const s of focal)assert.ok([...s.start,...s.segments[0]].every(x=>x>=32&&x<=64));
});

test('only automatic study underpaintings opt in and a paused job retains its original layout',async t=>{
 for(const [run_stages,stage_history] of [[true,{}],[true,null],[false,{}]]){
  const directory=await mkdtemp(join(tmpdir(),'study-transfer-')),path=join(directory,'ref.png');
  t.after(()=>rm(directory,{recursive:true,force:true}));
  await writeFile(path,'fixture');
  const painted=[];
  const runtime={mode:'agent',executionPhase:'agent',config:{reference_batch:64},
   goal:{run_stages,revision:1,current_step:0,brief:{steps:[{},{},{},{},{}]}},currentMove:{stage_history},
   study:{directory,references:[{id:'ref',path}]},emit(){},
   async callNative(op,p){
    if(op==='observe')return {...canvas,revision:'r'+painted.length};
    if(op==='decode_reference')return {...canvas,rgba_base64:image.data.toString('base64'),sha256:p.sha256};
    throw new Error(op);
   }};
  const tools=referenceTools(runtime,async(id,args)=>{
   painted.push(...args.strokes);
   if(painted.length===args.strokes.length)runtime.cancelRequested=true;
   return {details:{status:'ok',revision:'r'+painted.length,layer_id:'layer'}};
  });
  const first=await tools[0].execute('start',recipe);
  assert.equal(first.details.status,'paused');
  runtime.cancelRequested=false;
  runtime.goal.run_stages=!Boolean(run_stages&&stage_history);
  runtime.currentMove={stage_history:{}};
  const last=await tools[1].execute('resume',{job_id:first.details.job_id});
  assert.equal(last.details.completed_strokes,last.details.total_strokes);
  const expected=generateReferencePlan({...recipe,steps:canvasSteps(recipe)},image,canvas,{directional:Boolean(run_stages&&stage_history)});
  assert.deepEqual(painted,expected.passes.flatMap(pass=>pass.strokes));
 }
});

test('opaque coarse marks cover the jittered cells even when shortened on contours',()=>{
 const args={...recipe,steps:[12,6,3]};
 const coarse=generateReferencePlan(args,image,canvas,{directional:true}).passes[0];
 for(const s of coarse.strokes){
  const x=(s.start[0]+s.segments[0][4])/2,y=(s.start[1]+s.segments[0][5])/2;
  const dx=6+Math.abs(x%12-6),dy=6+Math.abs(y%12-6);
  assert.ok(s.size/2>=Math.hypot(dx,dy)-1e-6);
 }
});
