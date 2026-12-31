// SPDX-License-Identifier: GPL-3.0-or-later
// A question keeps two immutable pictures and their recipes in the chat. Only its answer may attach or paint one.
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertAiImageAllowed, assetBackend, requestAssetImage } from './assets.mjs';
import { containedFile, imageInfo } from './files.mjs';
import { encodeRgba } from './shapes/png.ts';
import { reduceRgba } from './bounded-image.ts';
import { localDepth } from './depth/index.ts';
import { comparison, layoutPair, picture, frame } from './native-layout.mjs';

const REFINE = 'Refine with Codex';
const hash = data=>createHash('sha256').update(data).digest('hex');
const roles = ref=>ref.roles?.length ? ref.roles : [ref.purpose ?? 'general'];
const explicitGoal = ref=>ref.role==='reference' && roles(ref).some(role=>['composition','exact_target','starting_image'].includes(role));
const eligible = runtime=>runtime.study.references.filter(ref=>!ref.part_kind && ref.source!=='composition' &&
  roles(ref).some(role=>!['fitted','palette','style','brushwork','inspiration','lighting'].includes(role)) &&
  (ref.source==='folder' ? !runtime.folderStudy.excluded(ref.folder_name) : ref.role==='reference' || !ref.source || ref.source.mode==='generate'));
// Only substitute an adaptation when both the transfer and the source lineage are known.
function foundation(runtime) {
  const move=runtime.goal.moves?.findLast(m=>m.status==='kept' && m.underpainting?.closed);
  const ref=move?.foundation_source_id && runtime.study.references.find(r=>r.id===move.foundation_source_id);
  return ref?.source?.mode==='edit' && ref.source.edited_from ? ref : null;
}
function assets(runtime) {
  const refs=eligible(runtime), ground=foundation(runtime);
  if (!ground || refs.some(explicitGoal)) return refs;
  return [ground,...refs.filter(r=>r.id!==ground.id && r.id!==ground.source.edited_from)];
}

const continuation = /^(?:now|continue|go ahead|do it|proceed|start|paint it)[.!]*$/i;
function directions(runtime,old,reply) {
  if (old) return [old.request,reply].join('\n').slice(-16000);
  if (!continuation.test(reply)) return reply.slice(-16000);
  const prior=(runtime.goal.messages ?? []).filter(m=>m.role==='user').map(m=>m.text.trim()).slice(-6);
  if (prior.at(-1)===reply) prior.pop();
  const start=prior.findLastIndex(t=>/^(?:cancel|discard|start over|new painting)[.!]*$/i.test(t));
  const lines=prior.slice(start+1).filter(t=>t && !continuation.test(t) && !/^(?:Kept\. Continue my request|Paint step \d+ of the plan)/.test(t));
  return lines.length ? lines.join('\n').slice(-16000) : reply;
}
const read = async (runtime,path)=>readFile(await containedFile(runtime.study.directory,path));
async function pixels(runtime,data) {
  const image = await runtime.decodeImage(data);
  if (!image) throw new Error('Toska could not read one of the images. Try attaching it as a PNG.');
  return image;
}
function mayRefine(runtime) {
  if (assetBackend(runtime)!=='codex') return false;
  try { assertAiImageAllowed(runtime.goal); return true; } catch { return false; }
}

async function identity(runtime,kind) {
  const canvas = runtime.decisionObservation;
  const context = canvas && await runtime.bridge.call('context',{document_id:canvas.document_id},runtime.study.id);
  const refs = kind==='composition' ? assets(runtime) : [];
  const sources = [];
  for (const ref of refs) sources.push([ref.id,hash(await read(runtime,ref.path))]);
  return hash(JSON.stringify([runtime.study.id,runtime.goal.revision,canvas?.document_id,canvas?.revision,context?.revision,
    context?.active_document_id,runtime.study.canvas,runtime.goal.paint_only_here,sources]));
}

async function recommend(runtime,pair,images,signal) {
  const instructions = 'Choose the stronger preview for the artist’s request. Check legibility, hierarchy, subject placement, light and coherence. Choose neither if both look like pasted cutouts, obscure a subject, or fail the request.';
  try {
    if (runtime.lunaMode()!=='guide') {
      if (!Number.isInteger(runtime.executionSettings?.auto_approve)) return null;
      const reader=await runtime.folderStudyHost().reader();
      if (!reader) return null;
      const labels=images.length===3 ? ['Current region','A','B'] : ['A','B'];
      const result=await reader({signal,images:images.map((image,i)=>({label:labels[i],picture:picture(image)})),
        prompt:[pair.request,instructions,'Answer only A, B, NEITHER or UNSURE.'].join('\n')});
      const choice=result.text.trim().toUpperCase();
      return ['A','B'].includes(choice) ? 'Use '+choice :
        choice==='NEITHER' && pair.kind==='composition' && !pair.edited && mayRefine(runtime) ? REFINE : null;
    }
    const before = pair.kind==='lighting' ? ['Current region',picture(images[0])] : [];
    const parts = [pair.request,...before,'A',picture(images.at(-2)),'B',picture(images.at(-1))];
    const result = await (await runtime.luna()).decide({purpose:'preview-pair',parts,signal,questions:{
      candidate:{type:'choice',instructions,
        criteria:{a:'Preview A best fulfills the request.',b:'Preview B best fulfills the request.',neither:'Both require revision.'}}
    }});
    const answer = result.answers?.candidate;
    if (answer?.type!=='choice' || !(answer.confidence>=.7)) return null;
    if (['a','b'].includes(answer.choice)) return 'Use '+answer.choice.toUpperCase();
    if (answer.choice==='neither' && pair.kind==='composition' && !pair.edited && mayRefine(runtime)) return REFINE;
  } catch { signal.throwIfAborted(); }
  return null;
}

async function save(runtime,bytes) {
  const path = join(runtime.study.directory,'preview-'+randomUUID()+'.png');
  await writeFile(path,bytes,{flag:'wx'});
  return {path,sha256:hash(bytes)};
}
async function checked(runtime,option) {
  const data = await read(runtime,option.path);
  if (hash(data)!==option.sha256) throw new Error('The preview changed. Request a fresh pair.');
  return data;
}

async function offer(runtime,pair,options,before,signal) {
  const images = [...(before?[before]:[]), ...options.map(o=>o.image)];
  pair.options = [];
  for (const {image,...recipe} of options) pair.options.push({...recipe,...await save(runtime,encodeRgba(image))});
  const sheet = await save(runtime,comparison(images));
  const recommended = await recommend(runtime,pair,images,signal);
  signal.throwIfAborted();
  const labels = ['Use A','Use B'];
  if (pair.kind==='composition' && !pair.edited && mayRefine(runtime)) labels.push(REFINE);
  labels.push('Discard');
  const question = before ? 'Current lighting, A, B from left to right. Which lighting should I apply?' :
    (pair.edited ? 'A is the native layout. B is the Codex edit.' : 'A is on the left. B is on the right.')+
    ' Choose a composition or describe a change. I’ll show the plan before painting.'+
    (pair.depthStatus==='adjusted' ? ' Depth Anything adjusted floor contact. Check the feet before approval.' :
      pair.depthStatus==='unavailable' ? ' The local depth check was unavailable. These are the original placements.' : '')+
    (pair.fallback ? ' I used local placements because the visual planner was unavailable.' : '');
  runtime.goal.status = 'needs_input';
  runtime.goal.question = {id:randomUUID(),question,options:labels,image_path:sheet.path,asked_in:'agent',preview_pair:pair,recommended};
  runtime.diagnostics?.record({type:'preview_pair',kind:pair.kind,recommended,edited:!!pair.edited,local_fallback:!!pair.fallback});
  await runtime.persist(); runtime.publish();
  runtime.emit({type:'question',...runtime.goal.question});
  runtime.setActivity('awaiting_user','Choose a preview or describe a change.');
}

async function compose(runtime,pair,signal,previous) {
  const refs = assets(runtime), sources = [];
  // Keep a single bounded working set even for a large folder. The planner sees only reduced copies.
  for (const ref of refs) {
    signal.throwIfAborted();
    const input = await pixels(runtime,await read(runtime,ref.path));
    sources.push({name:ref.name,image:reduceRgba(input,Math.min(2400000,Math.floor(18000000/refs.length)))});
  }
  const canvas = runtime.decisionObservation ?? runtime.study.canvas;
  const {width:w,height:h} = canvas?.width && canvas?.height ? canvas : sources[0].image;
  const scale = 1536/Math.max(w,h);
  const width=Math.max(1,Math.round(w*scale)), height=Math.max(1,Math.round(h*scale));
  const reader = await runtime.folderStudyHost().reader();
  const dataDir=runtime.config?.data_dir ?? runtime.config?.output;
  const estimateDepth=runtime.executionSettings?.depth_placement && dataDir ?
    (image,stop)=>localDepth(dataDir,image,stop,message=>runtime.setActivity('planning',message)) : undefined;
  const {options,fallback,depthStatus} = await layoutPair({sources,estimateDepth,request:pair.request,width,height,reader,signal,previous,fixedGround:refs[0]===foundation(runtime)});
  await offer(runtime,{...pair,fallback,depthStatus,source_ids:refs.map(r=>r.id)},options,null,signal);
}

async function refine(runtime,pair,signal) {
  if (!mayRefine(runtime) || pair.edited) throw new Error('Codex editing needs an available AI image in this chat.');
  const first = await checked(runtime,pair.options[0]), original = await pixels(runtime,first);
  const inputs = [{data:first,mimeType:'image/png'}];
  // The layout is the editable target. Supply details separately so covered edges can be recovered.
  for (const ref of assets(runtime).slice(0,4)) {
    signal.throwIfAborted();
    const thumbnail=picture(await pixels(runtime,await read(runtime,ref.path)),640);
    inputs.push({data:Buffer.from(thumbnail.data,'base64'),mimeType:thumbnail.mimeType});
  }
  const prompt = 'Edit the FIRST image. Any later images are source details only. Unify this layout into one coherent painting. Keep every subject and its placement, reconcile edges, perspective and light. Artist: '+pair.request;
  assertAiImageAllowed(runtime.goal);
  const result = await requestAssetImage(runtime,{mode:'edit',prompt,inputs,aspect:original.width+':'+original.height,fetchImpl:runtime.imageFetch,signal});
  runtime.goal.ai_images_used = (runtime.goal.ai_images_used ?? 0)+1;
  await runtime.persist();
  signal.throwIfAborted();
  const image = frame(await pixels(runtime,result.data),original.width,original.height);
  await offer(runtime,{...pair,edited:true,fallback:false},[{image:original,layout:pair.options[0].layout,appearances:pair.options[0].appearances},{image,backend:'codex'}],null,signal);
}

async function lighting(runtime,pair,signal) {
  const canvas = runtime.decisionObservation;
  if (!runtime.study.bound || !canvas?.revision || canvas.document_id!==runtime.study.target_document_id)
    throw new Error('Open the painting in this chat before comparing its lighting.');
  const box = runtime.goal.paint_only_here?.bounds ?? [0,0,canvas.width,canvas.height];
  const direction = /\b(darken|darker|dim|shadow|night)\b/i.test(pair.request) ? -1 : 1;
  const explicit = Number(pair.request.match(/^\/relight\s+(-?\d*\.?\d+)/i)?.[1]);
  const strength = explicit ? Math.max(-1,Math.min(1,explicit)) : direction*.42;
  const options=[];
  let before;
  for (const amount of [strength/2,strength]) {
    signal.throwIfAborted();
    const params={name:'Lighting study',box,amount,feather:.25};
    // The cropped view is not an observation. In particular it must never replace the last full-canvas snapshot.
    const view=await runtime.bridge.call('relight_preview',{...params,expected_revision:canvas.revision},runtime.study.id);
    if (view.revision!==canvas.revision) throw new Error('The painting changed while preparing lighting.');
    before ??= await pixels(runtime,await read(runtime,view.before_path));
    options.push({image:await pixels(runtime,await read(runtime,view.image_path)),params});
  }
  await offer(runtime,{...pair,revision:canvas.revision,document_id:canvas.document_id},options,before,signal);
}

export async function commitPreview(runtime,approval) {
  const {revision,document_id,params,choice}=approval;
  const canvas=runtime.decisionObservation;
  if (canvas?.revision!==revision || canvas.document_id!==document_id)
    throw new Error('The canvas changed. Request two fresh lighting previews.');
  const result=await runtime.callNative('relight',params,randomUUID());
  runtime.decisionObservation=result;
  Object.assign(runtime.currentMove,{title:'Lighting '+choice,finished:true,request_done:true,actions:1,calls:1,
    canvas:result.image_path,preserve_layers:true,preview_choice:choice});
}

async function select(runtime,pair,index,images) {
  const option=pair.options[index], choice=index===0?'A':'B';
  const data=await checked(runtime,option);
  runtime.diagnostics?.record({type:'preview_selected',kind:pair.kind,choice,backend:option.backend ?? 'native'});
  if (pair.kind==='lighting') {
    await runtime.runMove(pair.request,images,{display_text:pair.request},{params:option.params,choice,revision:pair.revision,document_id:pair.document_id});
    return;
  }
  const id='reference-'+randomUUID(), path=join(runtime.study.directory,id+'.png');
  await writeFile(path,data,{flag:'wx'});
  runtime.study.references.unshift({id,path,source_path:path,name:'Composition '+choice,source:'composition',purpose:'composition',role:'reference',notes:pair.request,...imageInfo(data)});
  runtime.goal.composition={reference_id:id,source_ids:pair.source_ids,choice,request:pair.request,layout:option.layout,appearances:option.appearances,backend:option.backend ?? 'native'};
  await runtime.proposeStudy(pair.request);
  await runtime.persist(); runtime.publish(); runtime.startMassMaps();
  runtime.setActivity('idle','Composition selected. Review the five stages, then choose Start painting.');
}

async function askAgain(runtime,answered,message) {
  const question = {...answered,id:randomUUID(),recommended:null,question:message};
  if (!mayRefine(runtime)) question.options=answered.options.filter(label=>label!==REFINE);
  runtime.goal.question=question;
  runtime.goal.status='needs_input';
  await runtime.persist(); runtime.publish();
  runtime.emit({type:'question',...question});
  runtime.setActivity('awaiting_user',message);
}

export async function previewTurn(runtime,{text,command,answered,moveKind,images}) {
  const old = answered?.preview_pair;
  let reply = text.trim();
  const refs = assets(runtime);
  const composition = refs.length>=2 && !runtime.goal.composition && !runtime.goal.brief && !runtime.folderIndex?.goal &&
    !refs.some(explicitGoal) &&
    (runtime.study.folder || (foundation(runtime) && continuation.test(reply)) || /\b(compose|combine|arrange|merge|paint|composition|blend)\b/i.test(reply));
  const relight = /^\/relight\b/i.test(reply) ||
    runtime.study.bound && /\b(?:preview|compare|dramatic|change|uncertain|different|new)\b.{0,25}\blighting\b|\brelight\b/i.test(reply);
  // A button left over from an invalidated question is never a fresh painting request.
  if (!old && !answered && /^(Use A|Use B|Refine with Codex)$/.test(reply)) {
    runtime.setActivity('idle','This preview has expired. Ask for a new pair.');
    return true;
  }
  if (!old && (answered || moveKind || command.move_kind || command.start_plan || !(composition || relight))) return false;
  const kind=old?.kind ?? (relight?'lighting':'composition');
  const signal=runtime.lunaSignal();
  const key=await identity(runtime,kind);
  if (old) {
    if (/^(discard|cancel)$/i.test(reply) || key!==old.key) {
      runtime.goal.status=old.previousStatus;
      await runtime.persist(); runtime.publish();
      runtime.setActivity('idle',key!==old.key?'The canvas or assets changed. Request a new preview.':'Previews discarded.');
      return true;
    }
    if (/^you decide[.!]*$/i.test(reply)) reply=answered.recommended ?? '';
    if (!reply) {
      await askAgain(runtime,answered,'I couldn’t choose confidently. Please select A or B.');
      return true;
    }
    if (/^(use )?[ab]$/i.test(reply)) { await select(runtime,old,/a$/i.test(reply)?0:1,images); return true; }
    if (reply===REFINE && old.kind==='composition' && answered.options.includes(REFINE)) {
      try { await refine(runtime,old,signal); }
      catch (error) {
        signal.throwIfAborted();
        await askAgain(runtime,answered,'Codex could not refine the layout. '+runtime.redact(error.message)+' The native previews are still available.');
      }
      return true;
    }
  }
  const request = kind==='composition' ? directions(runtime,old,reply) : [old?.request,reply].filter(Boolean).join('\n').slice(-2000);
  const pair={key,kind,request,previousStatus:old?.previousStatus ?? runtime.goal.status};
  runtime.setActivity('planning','Preparing two '+kind+' previews…');
  if (kind==='composition') await compose(runtime,pair,signal,old?.options.map(o=>o.appearances ? {layout:o.layout,appearances:o.appearances} : o.layout));
  else await lighting(runtime,pair,signal);
  return true;
}
