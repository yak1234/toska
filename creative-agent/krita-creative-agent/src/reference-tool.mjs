// @ts-check
import { PLUGIN_DECODE_PIXELS, REFERENCE_MB, STEP_MAX, WORKING_PIXELS } from './reference-limits.ts';
import { boundedImage } from './bounded-image.ts';
import { decodeRgba, pngSize } from './png-rgba.ts';
import { goalSourceFile, staleGoalSource } from './goal-sharpen.ts';
import { scaleRect, sharpenedNote } from './reference-sharpen.ts';
import { isPaintingMode } from './modes.mjs';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import { defineTool } from '@earendil-works/pi-coding-agent';
import {Type} from 'typebox';
import {containedFile,imageContent} from './files.mjs';
import {scopePlan,loadAreaMask,scopedShare,chipLine} from './paint-only-here.ts';
import {referencePassKind,SHIPPED_POLICY} from './colour-mixing/mixing-policy.ts';
import {passMixing,presetCoverage,measuredModels} from './colour-mixing/pass-mixing.ts';
import {transferSolver,overlapShare} from './colour-mixing/transfer-colours.ts';
import {MIX_MODELS} from './colour-mixing/mix.ts';
import {paintPlan,planColours,choosePaintSet,checkPaints,STRICTNESSES,DEFAULT_STRICTNESS} from './colour-mixing/paint-set.ts';
import {PAINT_NAMES} from './colour-mixing/paints.ts';
import {CATALOG} from './brush-catalog.mjs';
import {referenceSchema,edgeSchema,surfaceSchema,generateReferencePlan,generateEdgePlan,generateSurfacePlan,analysisCopy,estimateReferenceStrokes,DEFAULT_STEPS,REFERENCE_GENERATOR_VERSION,cropToAspect,EDGE_LIMIT,STUDY_LAYOUTS,DAB_WIDTH,DAB_HALF_LENGTH,DAB_JITTER} from './reference-generator.mjs';
import {EDGE_SPACING_MAX} from './reference-limits.ts';
// Strokes per native call. Each call re-reads the canvas and journals its receipt; at 128 that
// overhead was ~80% of a 157k-stroke job. The plugin accepts up to 1024 per pass.
export const REFERENCE_BATCH=1024;
const hash=value=>createHash('sha256').update(value).digest('hex');
const atomic=async(path,value)=>{await writeFile(path+'.tmp',JSON.stringify(value)+'\n');await rename(path+'.tmp',path);};
// What the painter is told of the whole-picture underpainting's steps (underpaintingSteps).
const underpaintingNote=j=>{const f=j.fitted,timing=`${j.total} strokes, about ${f.minutes} min`;
 return (f.widened?`Steps for the whole-picture underpainting set on the canvas and widened to fit the underpainting budget (about ${f.underpainting} strokes, ${UNDERPAINTING_MINUTES} min at the measured rate): [${j.recipe.steps}] source px`
  :`Steps for the whole-picture underpainting set on the canvas: [${j.recipe.steps}] source px`)
  +`, ${f.canvas_px} canvas px between fine ${j.directional?'directional strokes':'dabs'} (${timing}; you asked for [${f.from}]). Finish it with paint_finish, then make it crisp with paint_accents.`;};
// A transfer from its own paint set (colour-mixing task 7d): what the painter is told of it.
const paintSetNote=({paints,strictness,report:r})=>`Painted from ${paints.length} paints (${paints.join(', ')}), ${strictness}: every dab mixed from at most three of them within \u0394E00 ${r.limit} of the reference`
 +(r.unmixed?`; ${r.unmixed} dab${r.unmixed===1?'':'s'} no mix reached ${r.unmixed===1?'was':'were'} laid in the reference colour`:'')+`. ${Math.round(r.changed_share*1000)/10}% of dabs changed colour, the largest difference \u0394E00 ${r.largest_delta_e}.`;
// Jobs belong to a plan revision. Older jobs also recorded a stage; steps no longer gate work.
const scope=r=>r.goal?JSON.stringify([r.goal.revision]):null;
const sameScope=(job,r)=>{if(job.scope===scope(r))return true;try{return !!r.goal&&JSON.parse(job.scope)[0]===r.goal.revision;}catch{return false;}};
const allowed=r=>{if(!isPaintingMode(r.mode)||r.executionPhase!=='agent'||r.cancelRequested||r.faulted)throw new Error('Reference painting requires active Agent execution without pending recovery.');};
const summary=j=>({job_id:j.id,name:j.recipe.name,status:j.status,completed_strokes:j.completed,total_strokes:j.total,pass:j.pass+1,pass_count:j.pass_count,
 ...(j.closeup?{closeup:j.closeup}:{}),
 ...(j.fitted?{fitted:j.fitted.underpainting?underpaintingNote(j):`Steps widened from [${j.fitted.from}] to [${j.recipe.steps}] so the transfer fits ${j.fitted.move?`one Agent move (about ${j.fitted.move} strokes)`:`about ${j.fitted.minutes} of the ${j.fitted.left} minutes left`}; the dabs are larger, so refine focal areas by hand, and make the picture crisp with paint_accents.`}:{}),
 ...(j.inside_label?{inside:j.inside_label+'. Only the dabs inside it were planned; Krita keeps every write there.'}:{}),
 ...(j.repaired?{repaired:`The host adjusted this call: ${j.repaired}.`}:{}),
 ...(j.sharpened?.note?{sharpened:j.sharpened.note}:{}),
 ...(j.mixing&&j.mixing!=='rgb'?{mixing:j.solve===false?`${j.mixing}: each dab mixes with the paint beneath, in the reference colour (unsolved).`:`${j.mixing}: each dab mixes with the paint beneath, its colour chosen so the mix lands on the reference colour.`}:{}),
 ...(j.paint_set?{paint_set:{...j.paint_set.report,chosen:j.paint_set.chosen,note:paintSetNote(j.paint_set)}}:{}),
 ...(j.ground?{ground:'A toned ground layer in the reference\u2019s colours, top to bottom, lies under the transfer, so gaps between dabs show its tone, not white canvas.'}:{}),
 next_action:j.status==='complete'?'Review the finished canvas.':j.status==='awaiting_review'?'Inspect this pass image, then continue_reference_painting for the next refinement pass.':'Resume with continue_reference_painting after inspecting any interruption.'});
// A transfer is underpainting: on a large canvas its dabs are 25-60 px whatever the steps, so running
// it again re-rolls the same mosaic. A traced run spent 8 hours on five transfers and ten blur masks
// in the last steps and never painted the hands, mirror or materials. Past the first half of the plan
// it is refused; after one transfer has painted, or on a painting that already existed (a live finishing
// run's first move on the New Moscow mosaic was a whole-canvas transfer), only a patch of at most REGION_SHARE.
export const REGION_SHARE=0.2;
// An edge pass over the stroke limit (LIVE 2026-10-23/24, four calls refused) is rebuilt with fewer, stronger edges: its
// min_contrast raised by the factor it is over (estimated from the strokes planned so far), up to a sane ceiling, then its
// spacing. At most EDGE_RETRIES rebuilds; past them the call is refused with what to change.
export const EDGE_RETRIES=3,EDGE_CONTRAST_CEILING=.5;
export function editEdgeRecipe(recipe,{estimate,limit}){
 const contrast=recipe.min_contrast??.1,spacing=recipe.spacing??1.5,factor=Math.max(1.25,(estimate/limit)*1.2);
 if(contrast<EDGE_CONTRAST_CEILING)return {...recipe,min_contrast:Math.min(EDGE_CONTRAST_CEILING,Math.round(contrast*factor*1000)/1000)};
 if(spacing<EDGE_SPACING_MAX)return {...recipe,spacing:Math.min(EDGE_SPACING_MAX,Math.round(spacing*factor*100)/100)};
 return null;
}
// A face or hands is a few percent of the canvas. A fine transfer from a close-up reference there,
// followed by edges, is how those get resolved, and that happens late, so a focal patch is never refused.
export const FOCAL_SHARE=0.03;
// A repair patch stretched from a small source crop paints its dabs as round blobs at actual pixels:
// a traced repair stretched 485 reference px over 2000 canvas px (4x) three times and never passed.
export const MAX_PATCH_SCALE=2;
// A painting the chat started on counts as existing unless it is an unsaved one-layer document (File > New).
// An opened JPEG of a finished painting is one layer too, so the layer count alone let a full transfer through.
// Judged by what is visible: the plugin reports painted_share, the part of the canvas that differs from its
// dominant colour. A live run took a blank, saved new document (Background plus an empty Paint Layer 1)
// for a painting and refused the whole-canvas transfer of its sky asset. An older plugin without
// painted_share falls back to the layer count and filename.
export const PAINTED_SHARE=0.05;
export const existingPainting=(runtime,observation)=>runtime.study?.canvas?.mode==='current'&&
 (Number.isFinite(observation.painted_share)?observation.painted_share>=PAINTED_SHARE:((observation.layers?.length??0)>1||!!observation.filename));
// A part (cut out of a reference in the panel) is see-through outside the area the artist chose, so a transfer from it
// paints only there: the late-plan rule measures that area, and the size caps do not apply.
export function partShare(recipe,part){
 const [sx,sy,sw,sh]=recipe.source,[bx,by,bw,bh]=part.bounds;
 return Math.max(0,Math.min(sx+sw,bx+bw)-Math.max(sx,bx))*Math.max(0,Math.min(sy+sh,by+bh)-Math.max(sy,by))/(sw*sh);
}
// Where the artist has protected what matters, the size caps step aside: the plugin keeps every protected pixel.
// Inside the artist's Paint only here area (paint-only-here.ts, goal 6) a transfer is measured by the area (`inside.share`),
// and the size caps step aside until a transfer has painted that area (`inside.painted`).
// A made image no transfer has painted yet (`newAsset`: make_asset's, a cut-out of one) is a new subject, not the reference
// again: the late-plan rule steps aside for it on at most REGION_SHARE (Istanbul, 2026-11-10: four ship images made after
// the plan's last step could not be painted in, and the painter filled flat ship shapes).
export function transferRefusal(goal,recipe,canvas,paintedJobs,{established=false,protectedAreas=0,part=null,inside=null,newAsset=false}={}){
 const steps=goal?.brief?.steps?.length??0,step=goal?.current_step??0;
 const instead='Paint it yourself: paint_contours for silhouettes and overlaps, paint_pass with small brushes and long directed strokes for edges and detail, clipped create_layer for light and shadow.';
 const share=inside?inside.share:recipe.target[2]*recipe.target[3]/(canvas.width*canvas.height)*(part?partShare(recipe,part):1),uncapped=protectedAreas||part||(inside&&!inside.painted);
 // A focal patch lifts the size and late-plan rules, not the stretch limit (every transfer has it).
 if(share<=FOCAL_SHARE)return stretchRefusal(recipe,{established,paintedJobs});
 // An untouched Paint only here area lifts the late-plan rule too: a folder plan's element steps come last (underpainting,
 // accents, then the elements the artist names) and paint their element inside the area the artist drew.
 const late=steps>1&&step>=Math.ceil(steps/2)&&!(inside&&!inside.painted);
 if(late&&newAsset&&share>REGION_SHARE)return `A made image that is new to the painting may be placed this late in the plan on a region of at most ${Math.round(REGION_SHARE*100)}% of the canvas (this target is ${Math.round(share*100)}%). Place it smaller, or ${instead[0].toLowerCase()+instead.slice(1)}`;
 if(late&&!newAsset)return `Reference transfer is for underpainting and is off from step ${Math.ceil(steps/2)+1} of ${steps}: it only stamps the reference again as dabs. A focal patch (one face or hand) of at most ${Math.round(FOCAL_SHARE*100)}% of the canvas is still allowed. ${instead}`;
 if(!uncapped&&established&&share>REGION_SHARE)return `This painting already exists, so a reference transfer may only fill a missing region of at most ${Math.round(REGION_SHARE*100)}% of the canvas (this target is ${Math.round(share*100)}%); a full transfer would stamp dabs over the finished surface. ${instead}`;
 if(!uncapped&&paintedJobs>0&&share>REGION_SHARE)return `This plan already has a reference transfer. Another one may only fill a missing region of at most ${Math.round(REGION_SHARE*100)}% of the canvas (this target is ${Math.round(share*100)}%); a second full transfer re-rolls the same dabs. ${instead}`;
 return stretchRefusal(recipe,{established,paintedJobs});
}
// The finishing transfers re-sample the same reference too: a traced chat stretched the goal (1448 px wide on a 6000 px
// canvas) 4x for the hair and the figure with paint_reference_surface and paint_reference_edges, and the stretched edges
// and smudge flow read as blobs. On a painted canvas (an existing painting, or after any reference job has painted) an
// edges or surface transfer, or a patch, past MAX_PATCH_SCALE is refused. There is no focal exemption: a small area
// (hair, a face) is where a stretched edge shows most. A part is measured like any reference: the stretch is the same.
export function stretchRefusal(recipe,{established=false,paintedJobs=0}={}){
 const scale=recipe.target[2]/recipe.source[2];
 if(!(established||paintedJobs>0)||scale<=MAX_PATCH_SCALE)return null;
 const kind=recipe.mode==='edges'?'An edges':recipe.mode==='surface'?'A surface':'A patch';
 return `${kind} transfer of "${recipe.name}" at [${recipe.target}] stretches the reference ${Math.round(scale*10)/10}x (${recipe.source[2]} source px over ${recipe.target[2]} canvas px); past ${MAX_PATCH_SCALE}x its edges and strokes read as blobs at actual pixels. Attach a sharper or closer reference of this area (a close-up) and transfer from it, or stop refining this area here and ask the artist; hand strokes (paint_pass with small brushes) remain.`;
}
// A transfer paints 12-40 dabs a second (larger dabs are slower). A traced 20-minute Starry Night
// planned 184,000 strokes at steps [10,5,2.5], hours of work, and stopped inside its coarse pass with the
// canvas showing between the dabs. Under a time allowance the steps widen (strokes fall with the square
// of the step) so the job takes at most TRANSFER_TIME_SHARE of the time left, at the slowest measured
// rate, or the rate this chat has measured.
export const STROKES_PER_SECOND=12;
export const TRANSFER_TIME_SHARE=.5;
export function fitStepsToTime(recipe,seconds,rate=STROKES_PER_SECOND){
 return fitStepsToBudget(recipe,Math.max(500,seconds*TRANSFER_TIME_SHARE*rate));
}
// An Agent move is one visible step with no time allowance. A traced clouds move planned 156,304 strokes
// and painted for ten minutes (with a checkpoint save every chunk) before Luna could look at it. Its
// transfer gets about two minutes at the 300 strokes a second measured there.
export const AGENT_MOVE_STROKES=40000;
// A repaint of a part from its own picture (repaint_from_asset) is finished paint, and nothing refines it afterwards. Under
// the move's budget a large part's dabs fall far apart (live 2026-11-24, test-30 and test-31: the car, a quarter of a
// 6000 x 4500 canvas, 21 px between fine dabs, grainy; sharpening its picture 4x changed nothing). Its budget follows the
// canvas it covers: REPAINT_FINE_PX between fine dabs (the coarse pass 2.4 times wider, as DEFAULT_STEPS), never under
// the move's budget and never over the underpainting's.
export const REPAINT_FINE_PX=8;
export const repaintBudget=([,,w,h])=>Math.min(250000,Math.max(AGENT_MOVE_STROKES,Math.round(w*h*(1+1/5.76)/REPAINT_FINE_PX**2)));
// The coarse base of a local crop (Hybrid Crisp; coarse-base.ts, strict TypeScript for local-asset-edit.ts).
export {COARSE_BASE_MIN,COARSE_BASE_MAX,COARSE_BASE_STROKES_PER_MP,coarseBaseBudget} from './coarse-base.ts';
// The whole-picture underpainting (rehearsal in Toska, 2026-10-24, New Moscow: a 1448 x 1086 goal onto 6000 x 4500):
// under the move budget its steps were widened from [5,2,1] to [16.89,6.76,3.38] source px, 28 canvas px between fine
// dabs, coarse at preview scale (39,958 strokes in 57 s, 700 a second). It is the picture's foundation and a move of its
// own, so it has its own budget: what UNDERPAINTING_MINUTES take at the rate this chat measured (else
// MEASURED_STROKES_PER_SECOND), at most UNDERPAINTING_STROKES. Its steps are set on the canvas (canvasSteps), then
// widened to that budget: the dab grid follows the canvas, and the goal's resolution decides only how sharp each dab's
// colour is, so a goal sharpened 4x is no longer given 4x larger source steps for the same strokes.
// New Moscow: about 11.7 canvas px between fine dabs (2.4x finer), 210,000 strokes, about 5 minutes.
export const UNDERPAINTING_CANVAS_STEPS=[24,5,2.5];      // coarse, fine, focal: canvas px between dabs
export const UNDERPAINTING_MINUTES=5;
export const UNDERPAINTING_STROKES=250000;
export const MEASURED_STROKES_PER_SECOND=700;
export const underpaintingBudget=(rate=MEASURED_STROKES_PER_SECOND)=>Math.min(UNDERPAINTING_STROKES,Math.round((rate>0?rate:MEASURED_STROKES_PER_SECOND)*UNDERPAINTING_MINUTES*60));
const round2=v=>Math.round(v*100)/100;
/** Source-pixel steps for canvas-pixel spacings px (coarse, fine, focal) of a source→target transfer. A fine dab is never
 * closer than a source pixel (finer adds no detail: that is where a sharpened goal paints finer), a focal one never under
 * the schema's .75, and the steps still decrease. */
export function canvasSteps({source,target},px=UNDERPAINTING_CANVAS_STEPS){
 const scale=target[2]/source[2],fine=Math.min(STEP_MAX/2,Math.max(1,round2(px[1]/scale)));
 const coarse=Math.min(STEP_MAX,Math.max(round2(px[0]/scale),round2(fine*2)));
 let focal=Math.max(.75,round2(px[2]/scale));if(focal>=fine)focal=Math.max(.75,round2(fine*.5));
 return [coarse,fine,focal];
}
export function fitStepsToBudget(recipe,budget){
 const from=recipe.steps??DEFAULT_STEPS,strokes=estimateReferenceStrokes({...recipe,steps:from});
 if(strokes<=budget)return null;
 const k=Math.sqrt(strokes/budget),steps=from.map(s=>Math.min(STEP_MAX,Math.round(s*k*100)/100));
 for(let i=1;i<steps.length;i++)if(steps[i]>=steps[i-1])steps[i]=Math.round(steps[i-1]*50)/100;   // still coarse to fine at the STEP_MAX cap
 return {recipe:{...recipe,steps},from,strokes,budget:Math.round(budget)};
}
// The first transfer on a fresh canvas is the underpainting of the whole picture. A traced Great Wave
// transferred only the wave (a third of the canvas) first; after that, transfers are patches of at
// most REGION_SHARE, so the sky, the boats and Fuji could never be transferred. When the artist's
// reference has the canvas's proportions (within ASPECT_TOLERANCE) it is the picture itself, so its whole area goes first.
export const WHOLE_SHARE=.9;
export const ASPECT_TOLERANCE=.03;
export function wholeReferenceRefusal(recipe,reference,canvas){
 if(reference.role&&reference.role!=='reference'||reference.part_kind)return null;          // an asset, a part or a crop is not the picture
 const [,,sw,sh]=recipe.source,[,,tw,th]=recipe.target,share=tw*th/(canvas.width*canvas.height);
 if(share<=FOCAL_SHARE)return null;
 // A reference of other proportions is a part (a figure for a landscape), and may go anywhere.
 if(Math.abs(reference.width/reference.height/(canvas.width/canvas.height)-1)>ASPECT_TOLERANCE)return null;
 if(share>=WHOLE_SHARE&&sw*sh>=WHOLE_SHARE*reference.width*reference.height)return null;
 // All of the reference over all of the canvas, trimmed by the few pixels the proportions differ.
 const source=reference.width/reference.height>canvas.width/canvas.height
  ?(w=>[Math.floor((reference.width-w)/2),0,w,reference.height])(Math.round(reference.height*canvas.width/canvas.height))
  :(h=>[0,Math.floor((reference.height-h)/2),reference.width,h])(Math.round(reference.width*canvas.height/canvas.width));
 return `This reference has the canvas\u2019s proportions, so the first transfer underpaints the whole picture from all of it: source [${source}], target [0,0,${canvas.width},${canvas.height}]. After the first transfer, transfers are patches of at most ${Math.round(REGION_SHARE*100)}% of the canvas, so a regional first transfer would leave the rest of the picture untransferable. Then refine regions with patches, make it crisp with paint_accents, and add hand strokes.`;
}
// The colours a toned ground grades through, top to bottom: the source crop's average in each band.
// A dab transfer leaves canvas between its dabs (white specks over a dark Vermeer); the ground shows there instead.
export const GROUND_BANDS=6;
export function groundStops(pixels,source){
 const [sx,sy,sw,sh]=source,stride=Math.max(1,Math.floor(Math.min(sw,sh)/200)),hex=rgb=>'#'+rgb.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
 const bands=[];let alpha=0,n=0;
 for(let b=0;b<GROUND_BANDS;b++){
  const sum=[0,0,0];let weight=0;
  for(let y=sy+Math.floor(b*sh/GROUND_BANDS);y<sy+Math.floor((b+1)*sh/GROUND_BANDS);y+=stride)for(let x=sx;x<sx+sw;x+=stride){const i=(y*pixels.width+x)*4,a=pixels.data[i+3]/255;weight+=a;alpha+=a;n++;for(let k=0;k<3;k++)sum[k]+=pixels.data[i+k]*a;}
  bands.push(weight?hex(sum.map(v=>v/weight)):null);
 }
 // A cut-out (an asset on transparency) has no rectangle of colour to put under it.
 if(!n||alpha/n<.95||bands.includes(null))return null;
 return [{offset:0,color:bands[0]},...bands.map((color,b)=>({offset:Math.round((b+.5)/GROUND_BANDS*1000)/1000,color})),{offset:1,color:bands.at(-1)}];
}
// A part keeps its original's size, mostly transparent: it may be as large as any attached reference (12 MB).
// jobHash: a job begun on the goal before it was sharpened resumes on that picture (goal-sharpen.ts goalSourceFile).
async function reference(runtime,id,jobHash){const ref=runtime.study.references.find(r=>r.id===id);if(!ref)throw new Error('Use an attached reference ID.');const file=await containedFile(runtime.study.directory,goalSourceFile(ref,jobHash)),limit=REFERENCE_MB;if((await stat(file)).size>limit*1024*1024)throw new Error('Use a reference smaller than '+limit+' MB for native reconstruction.');const data=await readFile(file);return {data,sha256:hash(data)};}
// The largest reference the plugin's finders take (find_accents): a full-size goal image.
export const TRACE_REFERENCE_MB=REFERENCE_MB;
// paint_accents' finder (accents-tool.ts): the plugin's find_accents reads the reference at most WORKING_PIXELS (same size
// limit as tracing) and sends back only the accents, in its listed pixels (`size`). A larger one goes as a bounded copy of
// that size made here (bounded-image.ts), the pixels the plugin would decode: a goal sharpened 4x is not decoded whole on
// Krita's GUI thread for every accents call.
export async function findReferenceAccents(runtime,{reference_id,...request}){
 const ref=runtime.study.references.find(r=>r.id===reference_id);if(!ref)throw new Error('Use an attached reference ID.');
 const file=await containedFile(runtime.study.directory,ref.path);
 if((await stat(file)).size>TRACE_REFERENCE_MB*1024*1024)throw new Error(`This reference is too large to find accents in (over ${TRACE_REFERENCE_MB} MB). Attach a smaller copy.`);
 let data,sha256;
 if(request.size)({data,sha256}=await boundedImage(runtime.study.directory,file,WORKING_PIXELS));
 else{data=await readFile(file);sha256=hash(data);}
 return runtime.callNative('find_accents',{image_base64:data.toString('base64'),sha256,...request});
}
// Mixing in the transfer (colour-mixing task 7b): paint_from_reference may name a mixing model, else the mixing policy's
// reference_transfer kind decides, and either applies only where the transfer's preset has a measured card (passMixing; an
// explicit model without one is refused with the measured pairs). The job resolves its model once and records it, so every
// chunk and continuation mixes the same way, and sends it explicitly: paint_pass's wrapper turns rgb into nothing, so a
// transfer that does not mix makes the plugin calls it always made. A mixing job solves each dab's colour against the canvas
// view at the start of each pass at the preset's measured coverage (transfer-colours.ts).
export function referenceTools(runtime,executePass,fillRegion,mixing={catalog:()=>CATALOG,policy:()=>SHIPPED_POLICY}){
 const folder=()=>join(runtime.study.directory,'reference-paintings');
 const path=id=>{if(!/^[a-f0-9]{32}$/.test(id))throw new Error('Invalid reference painting ID.');return join(folder(),id+'.json');};
 async function jobs(){let names;try{names=await readdir(folder());}catch(e){if(e.code!=='ENOENT')throw e;names=[];}const all=[];for(const name of names.filter(n=>/^[a-f0-9]{32}\.json$/.test(n)))all.push(JSON.parse(await readFile(join(folder(),name),'utf8')));return all;}
 // The jobs of this plan revision that painted, without those whose moves the artist all undid (runtime.undoneReferenceJobs,
 // from the studio's move record): the artist's rule is that an undone colour pass counts as not done, so the whole
 // underpainting may be retried after an Undo, and nothing is stretched against paint that is gone.
 async function paintedJobs(){const undone=runtime.undoneReferenceJobs?.()??new Set();return (await jobs()).filter(j=>sameScope(j,runtime)&&j.completed>0&&!undone.has(j.id));}
 async function response(job,result){let images=[];if(result?.image_path){const im=await imageContent(runtime.study.directory,result.image_path);images=[im.content];}return {content:[{type:'text',text:JSON.stringify(summary(job))},...images],details:{...summary(job),...(job.layer_ids?.length?{layer_ids:[...job.layer_ids]}:{}),...(job.group_id?{group_id:job.group_id}:{}),...(result?.image_path?{image_path:result.image_path}:{})}};}
 // image_path lets Guide pacing check progress after a reference job (a traced finishing run had one pace check in 20 minutes).
 // The stroke plan is never stored: it follows from the recipe, the reference pixels and the canvas
 // size, so a resume rebuilds it and checks it against plan_hash. Stored plans were 25-37 MB a job.
 async function decode(source){
  // A large plain PNG (a goal sharpened 4x) is read here: the plugin would hold it on Krita's GUI thread and send it back as base64.
  const declared=pngSize(source.data);
  if(declared&&declared.width*declared.height>PLUGIN_DECODE_PIXELS){const own=decodeRgba(source.data);if(own)return own;}
  const decoded=await runtime.callNative('decode_reference',{image_base64:source.data.toString('base64'),sha256:source.sha256});
  if(decoded.sha256!==source.sha256)throw new Error('Decoded reference identity differs.');
  return {width:decoded.width,height:decoded.height,data:Buffer.from(decoded.rgba_base64,'base64')};
 }
 // A job inside a Paint only here area keeps only the dabs centred inside it, read from the job's own area: a resume
 // rebuilds the same plan whatever the chat's area is now.
 const buildPlan=async(recipe,pixels,canvas,inside,directional=false,coverCells=true)=>{
  const analysed=analysisCopy(recipe,pixels);   // edges and surface: a very large crop is read reduced (reference-generator.mjs)
  const plan=({edges:generateEdgePlan,surface:generateSurfacePlan}[recipe.mode]??generateReferencePlan)(analysed.recipe,analysed.image,{width:canvas.width,height:canvas.height},{limit:runtime.config?.edge_limit??EDGE_LIMIT,directional,coverCells});
  // The plan is the job's: it carries the recipe as asked, not the reduced copy it was analysed from. With the reduced
  // one every surface or edges transfer from a large (sharpened) reference stopped before its first stroke with "The saved
  // reference job no longer matches its stroke plan" (live, Istanbul, 2026-11-10: three surface transfers).
  const asked=analysed.recipe===recipe?plan:{...plan,recipe};
  return inside?scopePlan(asked,await loadAreaMask(inside,runtime.study.directory)):asked;
 };
 async function start(id,recipe,signal){
  signal?.throwIfAborted();allowed(runtime);await mkdir(folder(),{recursive:true});const identifier=hash(id).slice(0,32);let old;try{old=JSON.parse(await readFile(path(identifier),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(old){if(JSON.stringify(old.requested??old.recipe)!==JSON.stringify(recipe))throw new Error('Operation ID reused with different reference instructions.');return response(old,await runtime.callNative('observe'));}
  // The mixing model is the job's, not the recipe's: the recipe (and its stroke plan) stay as they were; `requested` keeps it.
  // So is `solve` (default true): false lays the reference colours unsolved, for an A/B of the solve itself.
  const given=recipe,chosen=recipe.mixing,solved=recipe.solve!==false;
  // So is the paint set (task 7d): `paints` ('auto' or library names) and `strictness`; the dabs' colours are laid from it
  // after the plan is built, so the plan hash covers them and every chunk and continuation paints the same colours.
  const askedPaints=recipe.paints,strictness=recipe.strictness??DEFAULT_STRICTNESS;
  if('mixing' in recipe||'solve' in recipe||'paints' in recipe||'strictness' in recipe){const {mixing:_chosen,solve:_solve,paints:_paints,strictness:_strictness,...rest}=recipe;recipe=rest;}
  if(askedPaints===undefined&&given.strictness!==undefined)throw new Error('strictness applies to a paint set: give paints too (\'auto\' or names), or leave strictness out.');
  if(askedPaints!==undefined){
   if(recipe.mode)throw new Error('A paint set is for paint_from_reference\u2019s dab transfer only.');
   if(!STRICTNESSES.includes(strictness))throw new Error(`strictness is one of ${STRICTNESSES.join(', ')}.`);
   if(askedPaints!=='auto'){if(!Array.isArray(askedPaints))throw new Error(`paints is 'auto' or a list of paint names: ${PAINT_NAMES.join(', ')}.`);checkPaints(askedPaints);}
  }
  let jobMixing=null;
  if(!recipe.mode){
   const sent=passMixing({preset:recipe.preset,...(chosen!==undefined?{mixing:chosen}:{}),kind:referencePassKind(recipe.mode)},mixing.catalog(),mixing.policy());
   if('error' in sent)throw new Error(sent.error);
   jobMixing=sent.mixing_model??'rgb';
  }
  // A detail transfer from the goal samples a confirmed close-up of that area instead (closeups.ts); until the artist has
  // confirmed one, it samples the goal and the close-up is shown to them beside the run.
  const asked=given,routed=await runtime.closeups?.route(recipe);
  if(routed)recipe=routed.recipe;
  // A source rect in the goal's pixels from before it was sharpened (the whole old picture, or one an earlier transfer
  // used) is scaled to the sharpened pixels; the job records what was asked.
  {const goalRef=runtime.study.references.find(r=>r.id===recipe.reference_id),scaled=goalRef?.sharpened?staleGoalSource(recipe.source,goalRef,
    // A transfer that sharpened its reference itself (sharpenFirst) asked in the old pixels: that rect, repeated, is stale too.
    (await jobs()).flatMap(j=>j.sharpened?.from&&j.requested?[j,{reference_hash:j.sharpened.from,recipe:{reference_id:j.requested.reference_id,source:j.requested.source}}]:[j])):null;
   if(scaled)recipe={...recipe,source:scaled};}
  // Shapes the host puts right instead of refusing (argument repair, LIVE 2026-10-23/24): told in the job's summary.
  const repaired=[];
  {const fit=cropToAspect(recipe.source,recipe.target);
   if(fit){
    const [cx,cy,cw,ch]=fit.source,focal=(recipe.focal_regions??[]).map(([x,y,w,h])=>{const x0=Math.max(x,cx),y0=Math.max(y,cy),x1=Math.min(x+w,cx+cw),y1=Math.min(y+h,cy+ch);return [x0,y0,x1-x0,y1-y0];}).filter(r=>r[2]>0&&r[3]>0);
    repaired.push(`source [${recipe.source}] cropped to [${fit.source}] (the target's proportions)`+(fit.target!==recipe.target?`, target [${recipe.target}] to [${fit.target}]`:''));
    recipe={...recipe,source:fit.source,target:fit.target,...(recipe.focal_regions?{focal_regions:focal}:{})};
   }}
  let source=await reference(runtime,recipe.reference_id);
  const observation=await runtime.callNative('observe');runtime.decisionObservation=observation;
  let pixels=await decode(source);
  let ground=null,fitted=null,requested=asked,sharpened=null,directional=false;
  // Sharpen patch references (reference-sharpen.ts, approved 2026-11-10): a transfer refused for its stretch sharpens its
  // reference 4x first (runtime.sharpenReference; the call waits, the status line says how far), reads the sharpened
  // picture, scales its source and focal rects to the new pixels, and is checked again. `check` gives the refusal for the
  // recipe as it is now. Any other refusal, no sharpener, Never, a part or a failure: refused, with the reason.
  const sharpenFirst=async check=>{
   const refusal=check();
   if(!refusal||refusal!==stretchRefusal(recipe,{established:true}))return refusal;
   // A local asset edit's coarse base (studio-asset-edit.ts Stage 4) runs inside one open Krita move, which Krita lands after
   // 120 s without work: nothing is sharpened there (the host sharpened, or tried, before the move opened), and the stretch
   // is allowed, since the artist approved the preview of exactly this picture.
   if(runtime.assetEditTransfer)return null;
   const ref=runtime.study.references.find(r=>r.id===recipe.reference_id);
   if(ref?.sharpened)return `${refusal} ${sharpenedNote(ref)} It is already sharpened, so it has no more detail to give at this size.`;
   if(!ref||!runtime.sharpenReference)return refusal;
   const why=runtime.sharpenReference.refusal?.(ref);
   if(why)return `${refusal} It was not sharpened first: ${why}.`;
   const label=ref.name??ref.id,was=ref.width;
   let done;
   try{done=await runtime.sharpenReference(ref,{signal,onProgress:(at,total,message)=>runtime.emit({type:'status',phase:'painting',message:message??`Sharpening "${label}" 4x for this transfer: ${Math.floor(at/Math.max(1,total)*100)}%\u2026`})});}
   catch(error){signal?.throwIfAborted();return `${refusal} Sharpening it first failed: ${String(error?.message??error).replace(/\.?$/,'.')}`;}
   source=await reference(runtime,recipe.reference_id);pixels=await decode(source);
   const k=done.scale??pixels.width/was,size={width:pixels.width,height:pixels.height};
   recipe={...recipe,source:scaleRect(recipe.source,k,size),...(recipe.focal_regions?{focal_regions:recipe.focal_regions.map(r=>scaleRect(r,k,size))}:{})};
   const fit=cropToAspect(recipe.source,recipe.target);   // rounding may leave the proportions a pixel off
   if(fit)recipe={...recipe,source:fit.source,target:fit.target};
   sharpened={note:done.note,from:ref.sharpened?.from?.sha256??null};
   const still=check();
   return still&&still===stretchRefusal(recipe,{established:true})?`${still} ${done.note} It is already sharpened, so it has no more detail to give at this size.`:still;
  };
  // The artist's Paint only here area (paint-only-here.ts): every transfer while it is set paints inside it only.
  const area=runtime.goal?.paint_only_here??null,inside=area?{sha256:area.sha256,mask_path:area.mask_path,bounds:area.bounds}:null;
  if(area&&scopedShare(area,recipe.target)<=0)throw new Error(`The target [${recipe.target}] lies outside the area the artist chose (${chipLine(area).toLowerCase()}, bounds [${area.bounds}]): transfer the reference area that lies under it, or the whole reference over the whole canvas.`);
  if(!recipe.mode&&scope(runtime)){
   const all=await paintedJobs(),painted=all.filter(j=>!j.recipe.mode).length,established=existingPainting(runtime,observation);
   const ref=runtime.study.references.find(r=>r.id===recipe.reference_id),part=ref?.part_kind==='part'&&ref.bounds?ref:null;
   const scoped=area?{share:scopedShare(area,recipe.target),painted:all.some(j=>!j.recipe.mode&&j.inside?.sha256===area.sha256)}:null;
   const newAsset=ref?.role==='asset'&&!all.some(j=>!j.recipe.mode&&j.recipe.reference_id===ref.id);
   const refusal=await sharpenFirst(()=>transferRefusal(runtime.goal,recipe,observation,painted,{established,protectedAreas:observation.protected_areas?.length??0,part,inside:scoped,newAsset})
    ??(!painted&&!established&&!area?wholeReferenceRefusal(recipe,{...ref,width:pixels.width,height:pixels.height},observation):null));
   if(refusal)throw new Error(refusal);
   const left=runtime.timeLeftMs?.(),[,,ttw,tth]=recipe.target;
   const whole=!painted&&!established&&!area&&ttw*tth>=WHOLE_SHARE*observation.width*observation.height;
   const from=recipe.steps??DEFAULT_STEPS;
   if(whole)recipe={...recipe,steps:canvasSteps(recipe)};          // the underpainting's dab grid follows the canvas
   if(Number.isFinite(left)){const fit=fitStepsToTime(recipe,left/1000,runtime.referenceStrokeRate);if(fit){recipe=fit.recipe;fitted={from,minutes:Math.round(left*TRANSFER_TIME_SHARE/6000)/10,left:Math.round(left/6000)/10};}}
   if(whole){
    // Persist this on the job. A continuation may run after the study has left
    // automatic mode, and existing jobs must retain the original dab layout.
    directional=!!(runtime.goal.run_stages&&runtime.currentMove?.stage_history);
    const budget=runtime.config?.underpainting_strokes??underpaintingBudget(runtime.referenceStrokeRate),fit=fitStepsToBudget(recipe,budget);
    if(fit)recipe=fit.recipe;
    const rate=runtime.referenceStrokeRate>0?runtime.referenceStrokeRate:MEASURED_STROKES_PER_SECOND;
    if(!fitted)fitted={from,underpainting:budget,widened:!!fit,canvas_px:Math.round(recipe.steps[1]*ttw/recipe.source[2]*10)/10,
     minutes:Math.max(1,Math.round(estimateReferenceStrokes(recipe)/rate/6)/10)};
   }
   else if(runtime.mode==='agent'){const budget=runtime.repaintStrokes??runtime.config?.agent_transfer_strokes??AGENT_MOVE_STROKES,fit=fitStepsToBudget(recipe,budget);if(fit){recipe=fit.recipe;fitted={from:fitted?.from??fit.from,move:budget};}}
   const [tx,ty,tw,th]=recipe.target,stops=fillRegion&&!painted&&!established&&tw*th>REGION_SHARE*observation.width*observation.height?groundStops(pixels,recipe.source):null;
   if(stops)ground={status:'pending',args:{name:recipe.name+' \u00b7 ground',area:[{shape:'rectangle',bounds:recipe.target}],gradient:{type:'linear',start:[tx+tw/2,ty],end:[tx+tw/2,ty+th],stops}}};
  }
  if(recipe.mode){
   const established=existingPainting(runtime,observation),painted=(await paintedJobs()).length;
   const refusal=await sharpenFirst(()=>stretchRefusal(recipe,{established,paintedJobs:painted}));
   if(refusal)throw new Error(refusal);
  }
  let plan;
  for(let tries=0;;tries++){
   try{plan=await buildPlan(recipe,pixels,observation,inside,directional);break;}
   catch(error){
    if(recipe.mode!=='edges'||!/^More than/.test(error.message)||!error.estimate)throw error;
    const next=tries<EDGE_RETRIES?editEdgeRecipe(recipe,error):null;
    if(!next)throw new Error(`This region has about ${error.estimate} edge strokes, over the ${error.limit}-stroke limit even at min_contrast ${recipe.min_contrast??.1} and spacing ${recipe.spacing??1.5}. Choose a smaller region (focal areas, not the whole picture), or raise spacing.`);
    recipe=next;
   }
  }
  if(recipe.mode==='edges'&&(recipe.min_contrast!==asked.min_contrast||recipe.spacing!==asked.spacing))
   repaired.push(`over the ${runtime.config?.edge_limit??EDGE_LIMIT}-stroke limit: min_contrast ${asked.min_contrast??.1} raised to ${recipe.min_contrast??.1}`+(recipe.spacing!==asked.spacing?`, spacing ${asked.spacing??1.5} to ${recipe.spacing}`:''));
  if(repaired.length)runtime.diagnostics?.record?.({type:'argument_repair',tool:recipe.mode==='edges'?'paint_reference_edges':recipe.mode==='surface'?'paint_reference_surface':'paint_from_reference',repairs:repaired});
  // The paint set: 'auto' is chosen from the plan's own dab colours (what the transfer reads), then every dab is laid from it.
  let paintSet=null;
  if(askedPaints!==undefined&&plan.total){
   const names=askedPaints==='auto'?choosePaintSet(planColours(plan),strictness).paints:[...askedPaints],laid=paintPlan(plan,names,strictness);
   plan=laid.plan;paintSet={paints:names,strictness,chosen:askedPaints==='auto'?'auto':'named',report:laid.report};
   runtime.diagnostics?.record?.({type:'transfer_paint_set',chosen:paintSet.chosen,...laid.report});
  }
  if(inside&&!plan.total)throw new Error(`No dab of this transfer lies inside the area the artist chose (${chipLine(area).toLowerCase()}): transfer the reference area that lies under it.`);
  const job={id:identifier,version:REFERENCE_GENERATOR_VERSION,recipe,...(directional?{directional,coverCells:true}:{}),...(jobMixing?{mixing:jobMixing}:{}),...(jobMixing&&!solved?{solve:false}:{}),...(paintSet?{paint_set:paintSet}:{}),...(inside?{inside,inside_label:chipLine(area)}:{}),...(requested!==recipe?{requested}:{}),...(routed?{closeup:routed.note}:{}),...(fitted?{fitted}:{}),...(ground?{ground}:{}),...(repaired.length?{repaired:repaired.join('; ')}:{}),...(sharpened?{sharpened}:{}),reference_hash:source.sha256,plan_hash:hash(JSON.stringify(plan)+'\n'),canvas:{width:observation.width,height:observation.height},scope:scope(runtime),status:'ready',pass:0,pass_count:plan.passes.length,offset:0,completed:0,total:plan.total,last_revision:observation.revision,layer_id:null,pending:null};await atomic(path(identifier),job);return run(job,signal,plan);
 }
 // The canvas under the transfer's dabs: a fresh look at the start of each pass (as canvas edit reads its picture), decoded
 // once for the pass, never per dab. A chunk result or an earlier look is not trusted to carry a readable image.
 // null, with a transfer_mixing_view diagnostic naming the reason, when no view can be read: the dabs then lay the
 // reference colours, mixing as usual. A transparent document's unpainted canvas reads as alpha 0, and canvasColour
 // (transfer-colours.ts) leaves those dabs unsolved; an opaque background reads as its own colour and is solved against.
 async function canvasView(canvas,pass){
  const missing=reason=>{runtime.diagnostics?.record?.({type:'transfer_mixing_view',pass,reason});return null;};
  try{
   const seen=await runtime.callNative('observe',{}),shown=seen?.unguided_path??seen?.image_path;
   if(!shown)return missing('the canvas observation has no image');
   if(seen.region)return missing('the canvas observation is a region, not the whole canvas');
   const data=await readFile(await containedFile(runtime.study.directory,shown));
   const pixels=(runtime.decodeImage?await runtime.decodeImage(data):null)??decodeRgba(data,undefined,{ignoreColour:true});
   if(!pixels?.width)return missing('the canvas view could not be decoded');
   return {width:pixels.width,height:pixels.height,data:pixels.data,scale:pixels.width/canvas.width};
  }catch(error){return missing(String(error?.message??error));}
 }
 async function run(job,signal,built){
  allowed(runtime);
  if(job.version!==REFERENCE_GENERATOR_VERSION)throw new Error('This reference job uses a different generator version. Keep its existing artwork and start a new job.');
  if(!sameScope(job,runtime))throw new Error('The plan changed. Reference jobs must finish within their original plan.');
  const source=await reference(runtime,job.recipe.reference_id,job.reference_hash);if(source.sha256!==job.reference_hash)throw new Error('The reference changed; this job cannot be resumed.');
  const save=()=>atomic(path(job.id),job);
  // The reason goes with it: four transfers stopped after their first chunk with only "uncertain outcome", and neither the
  // painter nor the trace could say why (Istanbul, 2026-11-10).
  const uncertain=result=>{const why=typeof result?.error==='string'&&result.error ? result.error : result?.status==='partial' ? 'the pass was left partly painted'
    : !result?.revision ? 'the pass returned no canvas revision' : !result?.layer_id ? 'the pass returned no layer' : '';
   return 'This chunk has an uncertain outcome'+(why ? ' ('+String(why).slice(0,300).replace(/[.\s]+$/,'')+')' : '')+'. Inspect and recover it; do not repeat its strokes.';};
  const accept=(result,pending)=>{if(!result||result.error||result.status==='partial'||!result.revision||!result.layer_id)throw new Error(uncertain(result));job.layer_id=result.layer_id;
   // Every layer the job painted (one per pass) and the stage group they are in, for the host (a local edit's registry entry).
   job.layer_ids=[...new Set([...(job.layer_ids??[]),result.layer_id])];if(typeof result.group_id==='string')job.group_id=result.group_id;job.last_revision=result.revision;job.offset+=pending.count;job.completed+=pending.count;job.pending=null;};
  // Query the native journal before considering a dispatched-but-unacknowledged chunk.
  if(job.pending){const receipt=await runtime.callNative('operation_status',{id:job.pending.id});
   if(receipt.found){accept(receipt.result,job.pending);runtime.applyNativeRecovery?.(receipt);await save();}
  }
  // The ground goes down once, before the first dab, under a fixed operation ID: a retry replays its receipt.
  if(job.ground?.status==='pending'&&!signal?.aborted&&!runtime.cancelRequested){
   const done=(await fillRegion('reference-'+job.id+'-ground',job.ground.args,signal)).details;
   if(!done?.revision)throw new Error('The toned ground has an uncertain outcome. Inspect and recover it before transferring.');
   job.ground={status:'done',layer_id:done.layer_id??null};job.last_revision=done.revision;await save();
  }
  let current=await runtime.callNative('observe');
  let plan=built;
  if(!plan){plan=await buildPlan(job.recipe,await decode(source),job.canvas??current,job.inside,job.directional,!!job.coverCells);if(job.paint_set)plan=paintPlan(plan,job.paint_set.paints,job.paint_set.strictness).plan;}
  if(hash(JSON.stringify(plan)+'\n')!==job.plan_hash)throw new Error('The stroke plan could not be rebuilt identically. Do not replay it.');
  if(plan.version!==job.version||JSON.stringify(plan.recipe)!==JSON.stringify(job.recipe))throw new Error('The saved reference job no longer matches its stroke plan.');
  if(current.width!==plan.canvas.width||current.height!==plan.canvas.height||current.revision!==job.last_revision)throw new Error('The canvas changed since this job checkpoint. Preserve the changes and inspect before starting a new job.');
  runtime.decisionObservation=current;
  if(job.status==='complete')return response(job,current);
  // The host paints the whole job (every pass, coarse to fine to focal) in one call. Handing control
  // back every 45 s or at each pass cost a model round trip per chunk just to say "continue"
  // (15 of 51 painter calls in one traced chat). It stops for Stop, a mode change or an allowance.
  try{
   for(;;){
    if(job.status==='awaiting_review'){job.pass++;job.offset=0;job.layer_id=null;}
    if(job.pass>=plan.passes.length){job.status='complete';break;}
    const pass=plan.passes[job.pass];job.status='running';await save();
    // A mixing dab transfer: each dab's colour solved against the canvas this pass starts from (never re-read per dab).
    let solve=null,solved=null;
    // Solved against C' = lerp(C, T, s): s is the share of a dab's visible area on earlier dabs of its own pass, from the
    // generator's layout (transfer-colours.ts overlapShare). solved counts the dabs whose colour the solve changed, for
    // the transfer_mixing_solve diagnostic at the end of the pass.
    // A paint set's dabs are not solved: the solve's colours would leave the set.
    if(!job.recipe.mode&&!job.paint_set&&job.mixing&&job.mixing!=='rgb'&&job.solve!==false&&MIX_MODELS.includes(job.mixing)){
     const preset=pass.preset??job.recipe.preset,coverage=presetCoverage(preset,mixing.catalog());
     const view=coverage?await canvasView(plan.canvas,job.pass):(runtime.diagnostics?.record?.({type:'transfer_mixing_view',pass:job.pass,reason:`no measured coverage for ${preset}`}),null);
     if(view){
      // Use the nominal layout of this scale when estimating overlap. A
      // transparent pass can be absent, so identify it by step, not pass index.
      const layout=job.directional?STUDY_LAYOUTS[job.recipe.steps.indexOf(pass.step)]:null;
      const overlap=overlapShare(layout??{width:DAB_WIDTH,halfLength:DAB_HALF_LENGTH,jitter:DAB_JITTER}),solver=transferSolver(job.mixing,coverage,view,overlap);
      solved={type:'transfer_mixing_solve',pass:job.pass,coverage,overlap,dabs:0,changed:0};
      solve=strokes=>{const out=solver(strokes);solved.dabs+=out.length;out.forEach((s,i)=>{if(s.color!==strokes[i].color)solved.changed++;});return out;};
     }
    }
    while(job.offset<pass.strokes.length){
     if(signal?.aborted||runtime.cancelRequested||!isPaintingMode(runtime.mode)||runtime.executionPhase!=='agent')break;
     if(!sameScope(job,runtime))throw new Error('The plan changed during reference painting.');
     const count=Math.min(runtime.config?.reference_batch??REFERENCE_BATCH,pass.strokes.length-job.offset);
     if(!job.pending){job.pending={id:'reference-'+job.id+'-'+job.pass+'-'+job.offset,count};await save();}
     const args={name:job.recipe.name+' · '+pass.name,preset:pass.preset??job.recipe.preset,region:job.recipe.target,
       strokes:(strokes=>solve?solve(strokes):strokes)(pass.strokes.slice(job.offset,job.offset+count)),...(pass.smudge_rate?{smudge_overlay:true,smudge_rate:pass.smudge_rate}:{}),...(job.layer_id?{continue_layer_id:job.layer_id}:{}),
       // The mixing policy's pass kind (mixing-policy.ts): a dab transfer is reference_transfer, surface blends, edges are details.
       // paint_pass's mixing wrapper reads it (and never sends it to the plugin) when no model is named.
       pass_kind:referencePassKind(job.recipe.mode),
       // A dab transfer sends the model its job resolved (rgb for a job from before mixing): every chunk mixes the same way.
       ...(job.recipe.mode?{}:{mixing:job.mixing??'rgb'}),
       // Reading the paint below is the transfer's own ask, not the model's: a mixing dab transfer solves each dab against the
       // canvas it lands on, so it asks (every chunk); a transfer that does not mix, and the edges, never do. A surface
       // transfer is kind blend, which asks by its kind.
       ...(!job.recipe.mode&&job.mixing&&job.mixing!=='rgb'?{sample_below:true}:{})};
     const rate=runtime.referenceStrokeRate,eta=rate>0&&job.total>=20000?Math.ceil((job.total-job.completed)/rate/60):0;   // a long underpainting says how long is left
     runtime.emit({type:'status',phase:'painting',message:job.recipe.name+' · '+pass.name+' · '+job.completed.toLocaleString('en-US')+'/'+job.total.toLocaleString('en-US')+' strokes'+(eta?` · about ${eta} min left`:'')});
     const began=Date.now(),result=await executePass(job.pending.id,args,signal);accept(result.details,job.pending);current=result.details;await save();
     // The rate this machine paints at, for sizing the next transfer to the time left.
     if(count>=256&&Date.now()>began)runtime.referenceStrokeRate=count/((Date.now()-began)/1000);
    }
    if(solved)runtime.diagnostics?.record?.(solved);
    if(job.offset<pass.strokes.length){job.status='paused';break;}
    job.status=job.pass===plan.passes.length-1?'complete':'awaiting_review';
    if(job.status==='complete')break;
   }
   await save();return response(job,current);
  }catch(error){job.status='interrupted';await save();throw error;}
 }
 // The transfer's `mixing` parameter while a model has a measured card, else nothing.
 function mixingField(){
  const models=measuredModels(mixing.catalog());
  if(!models.length)return {};
  const offered=models.includes('rgb')?models:['rgb',...models];
  return {mixing:Type.Optional(Type.Union(offered.map(m=>Type.Literal(m)),{description:`How the transfer's dabs mix with the wet paint beneath: ${offered.join(', ')}. Only with a preset measured for that model (list_brushes); each dab's colour is chosen so the mix stays on the reference. Leave it out for the mixing policy's choice.`})),
   solve:Type.Optional(Type.Boolean({description:'With a mixing model: true (default) chooses each dab\u2019s colour so its mix with the paint beneath lands on the reference colour; false lays the reference colours as they are.'}))};
 }
 // The transfer's own paint set (task 7d): offered always; without it the transfer is as before.
 const paintSetFields={
  paints:Type.Optional(Type.Union([Type.Literal('auto'),Type.Array(Type.Union(PAINT_NAMES.map(n=>Type.Literal(n))),{minItems:1,maxItems:15,uniqueItems:true})],{description:`Use only when the user asks for a limited palette or real paints: every dab is mixed (Mixbox pigment mixing) from at most three of these tube paints. 'auto' chooses 8-12 paints for this reference (Titanium White always); or name them: ${PAINT_NAMES.join(', ')}. Leave it out to paint the reference colours.`})),
  strictness:Type.Optional(Type.Union(STRICTNESSES.map(s=>Type.Literal(s)),{description:'With paints: the largest colour difference allowed between a reference colour and its mix, measured by the tool in CIEDE2000 (exact \u2264 2, close \u2264 5, loose \u2264 10; default exact). In exact and close a colour no mix reaches is laid unmixed; in loose it shifts to the nearest mix. Take it from the user\u2019s words ("as close as possible" \u2192 exact); never choose a looser level yourself.'})),
 };
 const offered=mixingField(),transferSchema=Type.Object({...referenceSchema.properties,...offered,...paintSetFields},{additionalProperties:false});
 return [
  defineTool({name:'paint_from_reference',label:'Painting from a reference',executionMode:'sequential',parameters:transferSchema,
   description:'Underpainting only: start faithful reference-assisted reconstruction with locally sampled native brush strokes (directional strokes for automatic whole-picture studies, otherwise small dabs). One full transfer per plan, and on a fresh canvas it goes first: a reference with the canvas\u2019s proportions is transferred whole, onto the whole canvas, over a toned ground the host lays from its colours; the host sets that whole-picture underpainting\u2019s steps on the canvas (fine dabs a few canvas px apart, widened to its own budget of a few minutes), whatever steps you give. Under a time allowance the host widens the steps so the job fits; then only patches of a missing region, stretched at most 2x (a reference stretched further is sharpened 4x on this computer first, automatically, in the same call: the answer gives its new size, and its source rects are in the new pixels from then on); a patch fades out over its outer edge, so extend the target about 15% past the damage on each side that meets existing paint; off in the second half of the plan, except a focal patch of one face or hand (at most 3% of the canvas), also stretched at most 2x (sharpened first when further), so preferably from an attached close-up reference. Source/target/focal rectangles are [x,y,width,height]; aspect ratios must match. Plans coarse, fine and optional focal passes, with one editable layer per pass. Defaults: steps [6,2.5,1.2], seed 714. Paints the whole job (all passes) in one call and returns the finished canvas; use continue_reference_painting only to resume a job that was stopped or interrupted. Returns a job ID and actual canvas at a saved boundary; if it is paused, inspect and use continue_reference_painting until complete. Keep all refinement within the current planned stage. This transfers reference colors and positions; it is not independent drawing. Does not change the reference. paints: use when the user asks for a limited palette / real paints; strictness from the user\u2019s words (\u2018as close as possible\u2019 \u2192 exact); never choose a looser level yourself.',
   execute:(id,recipe,signal)=>start(id,recipe,signal)}),
  defineTool({name:'continue_reference_painting',label:'Continuing reference painting',executionMode:'sequential',parameters:Type.Object({job_id:Type.String({pattern:'^[a-f0-9]{32}$'}),...offered},{additionalProperties:false}),
   description:'Resume a saved reference job in its original stage. Reconciles a pending chunk against Krita receipts before painting, checks reference/plan identity and canvas revision, and preserves one layer per refinement pass. Paints all remaining passes (coarse, fine, focal) in one call; it returns early only if painting was stopped. Unknown/partial native outcomes require recovery and are never blindly repainted.',
   execute:async(_id,{job_id,mixing:asked,solve},signal)=>{signal?.throwIfAborted();allowed(runtime);const job=JSON.parse(await readFile(path(job_id),'utf8'));
    if(asked!==undefined&&!job.recipe.mode&&asked!==(job.mixing??'rgb'))throw new Error(`This transfer paints with ${job.mixing??'rgb'} mixing; every chunk of one transfer uses the same mixing. Continue without mixing, or start a new transfer.`);
    if(solve!==undefined&&!job.recipe.mode&&solve!==(job.solve!==false))throw new Error(`This transfer ${job.solve===false?'lays the reference colours unsolved':'solves its dab colours'}; every chunk of one transfer does the same. Continue without solve, or start a new transfer.`);
    return run(job,signal);}}),
  defineTool({name:'list_reference_paintings',label:'Finding saved reference painting jobs',executionMode:'sequential',parameters:Type.Object({},{additionalProperties:false}),description:'List saved reference jobs and their completion counts for this study. Read-only; use their IDs to resume after a restart.',
   execute:async()=>{const list=(await jobs()).map(summary);return {content:[{type:'text',text:JSON.stringify(list)}],details:{jobs:list}};}}),
  defineTool({name:'paint_reference_edges',label:'Sharpening edges from the reference',executionMode:'sequential',parameters:edgeSchema,
   description:'Edges from the reference (not for finishing: paint_accents makes a painting crisp; these paired strokes look scratchy on painterly references): paint the reference\u2019s own edges in a region as thin strokes that follow each edge, one in each side\u2019s colour, so forms, contours, highlights and reflections become crisp where the canvas is soft or mosaic-like. Source/target are [x,y,width,height] with matching aspect ratios; target the region on the canvas where that source content already sits. Choose focal regions (a figure, a vehicle, a railing, lit windows), not the whole picture. On a painted canvas the target may be at most 2x the source; past that the reference is sharpened 4x first, automatically (the answer gives its new size), and if it is still past 2x attach a closer reference of the area. Use a crisp opaque preset (Basic-6 Details, Ink-2 Fineliner). One editable layer; resumable with continue_reference_painting.',
   execute:(id,args,signal)=>start(id,{...args,mode:'edges'},signal)}),
  defineTool({name:'paint_reference_surface',label:'Blending surfaces along the forms',executionMode:'sequential',parameters:surfaceSchema,
   description:'Finishing: blend the dab or mosaic texture in smooth areas into continuous paint, then repaint the region\u2019s edges crisp, in one call. Short smudge strokes follow the reference\u2019s own form direction (sky, clouds, hair, skin, car body) at half strength and leave busy areas alone (lit windows, reflections, snow, fur: max_detail), which need paint_accents and hand strokes instead. The smudge mixes the colours already on the canvas onto its own new layer and never repaints your layers. Use a Color Smudge blender preset (k) Blender Basic). Source/target are [x,y,width,height] with matching aspect ratios; target the canvas region where that source content already sits. On a painted canvas the target may be at most 2x the source; past that the reference is sharpened 4x first, automatically (the answer gives its new size). Two editable layers (surface, edges); resumable with continue_reference_painting.',
   execute:(id,args,signal)=>start(id,{...args,mode:'surface'},signal)})
 ];
}
