// Image-based checks answered by Luna Decisions. Question texts are shared with
// scripts/evaluate-visual-checks.py so the evaluation measures what ships.
import {expressiveBrushwork} from './goal-likeness.ts';
import {readFileSync} from 'node:fs';
import type {Reading} from './blank-canvas.ts';
import type {Answer, Answers, ChoiceQuestion, DecisionMaker, DecisionPart, DecisionUsage, FallbackReason, NoulQuestion, Questions, ScoreQuestion} from './decisions/types.ts';

/** One failure type a paint pass can introduce (visual-check-questions.json `pass.failures`). */
export type FailureType = {label:string; instructions:string; criteria:NoulQuestion['criteria']; reference_only?:boolean; blockin_exempt?:boolean; severe?:boolean; kind?:'technical'|'artistic'};
/** The shape of visual-check-questions.json. */
export type VisualCheckQuestions = {
 seam:{threshold:number; instructions:string; criteria:NoulQuestion['criteria']; calibration?:string};
 version:number;
 pass:{threshold:number; severe_threshold:number; failures:Record<string,FailureType>;
  location:{instructions:string; cells:Record<string,string>};
  established:{instructions:string; criteria:NoulQuestion['criteria']; threshold:number}};
 progress:{max_checks:number; instructions:string; scale:string[]};
 layer_need:{instructions:string; needs:Record<string,string>};
 move:{identity_loss:FailureType; texture_over_forms:FailureType; feature:FailureType; any_feature:FailureType; reference_flaw:FailureType};
 new_ground:{instructions:string; tiles_note:string; readings:Record<string,string>;
  same_finish:{threshold:number; instructions:string; tiles_instructions:string; criteria:NoulQuestion['criteria']; calibration?:string}};
};
export const QUESTIONS=JSON.parse(readFileSync(new URL('./visual-check-questions.json',import.meta.url),'utf8')) as VisualCheckQuestions;
const noul=({instructions,criteria}:{instructions:string; criteria:NoulQuestion['criteria']}):NoulQuestion=>({type:'noul',instructions,criteria});
const choice=(instructions:string,criteria:Record<string,string>):ChoiceQuestion=>({type:'choice',instructions,criteria});
const probability=(value:Answer|undefined):number|null=>value?.type==='noul' && Number.isFinite(value.noul) && value.noul>=0 && value.noul<=1 ? value.noul:null;

/** Failure probabilities by type, and how established BEFORE looked (null: not asked or malformed). */
export type ArtifactAnswers = {probabilities:Record<string,number>; established:number|null};
export type Finding = {type:string; label:string; probability:number; severe:boolean};
export type LocatedFinding = {type:string; label:string; probability:number; location:string|null};
export type CheckFallback = {fallback:FallbackReason|'no_checks'; elapsed_ms:number};
export type PassCheckResult = CheckFallback | {findings:LocatedFinding[]; probabilities:Record<string,number>; established:number;
 usage:Pick<DecisionUsage,'cost'|'input_tokens'>; location_fallback?:FallbackReason|null; elapsed_ms:number; fallback?:undefined};
export type ProgressCheckResult = CheckFallback | {scores:Record<string,number>; mean:number; usage:DecisionUsage; elapsed_ms:number; fallback?:undefined};

// Which failure types to ask about. Hard join and duplicated band come from stitched reference
// chunks: on ordinary passes 0 of 6 hand-checked flags were real (they fired on unchanged content).
export const failureTypes=({reference=false}={}):string[]=>Object.keys(QUESTIONS.pass.failures).filter(id=>reference || !QUESTIONS.pass.failures[id].reference_only);
// One BEFORE/AFTER request: a yes/no per failure type, plus "is BEFORE an established painting?".
// Flat shapes are the point of a block-in, where flat block, ellipses and hard graphic were false alarms.
// Of the stage wordings tried on labelled pairs only "finished or nearly finished" separated them:
// established paintings 0.95-1, block-ins 0.2-0.87 (one flat graphic picture 0.94).
export function artifactQuestions({reference=false,prefix=''}={}):Questions {
 const questions:Questions=Object.fromEntries(failureTypes({reference}).map(id=>[prefix+id,noul(QUESTIONS.pass.failures[id])]));
 questions[prefix+'established']=noul(QUESTIONS.pass.established);
 return questions;
}
/** {probabilities, established} from the answers, or null when an answer is malformed. */
export function artifactAnswers(answers:Answers|null|undefined,{reference=false,prefix=''}={}):{probabilities:Record<string,number>; established:number}|null {
 const probabilities:Record<string,number>={};
 for(const id of failureTypes({reference})) {
  const p=probability(answers?.[prefix+id]);
  if(p===null)return null;
  probabilities[id]=p;
 }
 const established=probability(answers?.[prefix+'established']);
 return established===null ? null : {probabilities,established};
}
/** Failures at or above the threshold, ignoring block-in-exempt types before the painting is established.
 *  Severe: sure enough (severe_threshold) of a severe type on an established painting to undo the pass. */
export function artifactFindings({probabilities={},established=null}:Partial<ArtifactAnswers>={},threshold=QUESTIONS.pass.threshold):Finding[] {
 const {failures,severe_threshold}=QUESTIONS.pass;
 const known=established!==null, settled=known && established>=QUESTIONS.pass.established.threshold;
 return Object.entries(probabilities).filter(([id,p])=>p>=threshold && !(known && !settled && failures[id].blockin_exempt))
  .map(([id,p])=>({type:id,label:failures[id].label,probability:p,severe:!!failures[id].severe && p>=severe_threshold && settled}));
}

/** The artist's requested change as a leading part, or none: trimmed, capped at 300 characters, blank means no intent. */
export const MAX_INTENT=300;
// preamble (creative-direction D8): with a creative direction, what the artist set (summary, stage, open and protected
// elements) leads the request; chats without one send exactly what they did.
export const MAX_PREAMBLE=600;
const intentParts=(intent?:string,preamble?:string):DecisionPart[]=>{
 const text=typeof intent==='string' ? intent.trim().slice(0,MAX_INTENT).trim() : '';
 const lead=typeof preamble==='string' ? preamble.trim().slice(0,MAX_PREAMBLE).trim() : '';
 return [...(lead ? ['INTENT (the artist\u2019s creative direction; a change it allows is intended, not damage): '+lead] : []),
  ...(text ? ['ARTIST REQUESTED CHANGE (intentional \u2014 do not flag as accidental damage or removal): '+text] : [])];
};

// Did this pass introduce a recorded failure type? One request for all types,
// a second only to locate what was flagged, so a clean pass costs one call.
export async function passCheck({client,before,after,signal,threshold=QUESTIONS.pass.threshold,reference=false,intent,preamble}:
 {client:DecisionMaker; before:DecisionPart; after:DecisionPart; signal?:AbortSignal; threshold?:number; reference?:boolean; intent?:string; preamble?:string}):Promise<PassCheckResult> {
 const failures=QUESTIONS.pass.failures;
 const first=await client.decide({signal,purpose:'detect-pass-failures',questions:artifactQuestions({reference}),
  parts:[...intentParts(intent,preamble),'BEFORE (canvas before this paint pass):',before,'AFTER (canvas after this paint pass):',after]});
 if(first.fallback)return {fallback:first.fallback,elapsed_ms:first.elapsed_ms};
 const answered=artifactAnswers(first.answers,{reference});
 if(!answered)return {fallback:'service_or_response_error',elapsed_ms:first.elapsed_ms};
 const {probabilities,established}=answered;
 const flagged=artifactFindings(answered,threshold).map(f=>f.type);
 const usage={cost:first.usage.cost,input_tokens:first.usage.input_tokens};
 if(!flagged.length)return {findings:[],probabilities,established,usage,elapsed_ms:first.elapsed_ms};
 const second=await locate({client,after,signal,purpose:'locate-pass-failures',labels:Object.fromEntries(flagged.map(id=>[id,failures[id].label])),usage});
 return {findings:flagged.map(id=>({type:id,label:failures[id].label,probability:probabilities[id],location:second.locations[id] ?? null})),
  probabilities,established,usage,location_fallback:second.fallback,elapsed_ms:first.elapsed_ms+second.elapsed_ms};
}
// The ninth of AFTER where each flagged label is most visible (null when not answered), adding the request's cost to usage.
async function locate({client,after,signal,purpose,labels,usage}:{client:DecisionMaker; after:DecisionPart; signal?:AbortSignal; purpose:string;
 labels:Record<string,string>; usage:Pick<DecisionUsage,'cost'|'input_tokens'>}):Promise<{locations:Record<string,string|null>; fallback:FallbackReason|null; elapsed_ms:number}> {
 const {instructions,cells}=QUESTIONS.pass.location;
 const result=await client.decide({signal,purpose,parts:['AFTER (canvas after this paint pass):',after],
  questions:Object.fromEntries(Object.entries(labels).map(([id,label])=>[id,choice(instructions.replace('{label}',label),cells)]))});
 usage.cost+=result.usage?.cost ?? 0; usage.input_tokens+=result.usage?.input_tokens ?? 0;
 const location=(id:string)=>{const a=result.answers?.[id];return !result.fallback && a?.type==='choice' && Object.hasOwn(cells,a.choice) ? a.choice:null;};
 return {locations:Object.fromEntries(Object.keys(labels).map(id=>[id,location(id)])),fallback:result.fallback ?? null,elapsed_ms:result.elapsed_ms};
}

/** A finding of a move check: an artifact, texture over forms, or a covered focal feature (by name when the area is named). */
export type MoveFinding = LocatedFinding & {feature?:string};
export type MoveCheckResult = CheckFallback | {findings:MoveFinding[]; usage:Pick<DecisionUsage,'cost'|'input_tokens'>; elapsed_ms:number; fallback?:undefined};
/** Named features asked about per batch; more would lengthen every request. */
export const MAX_FEATURES=4;
// Did one painting batch of an Agent move make the painting worse? The pass artifacts, plus a broad texture over
// forms BEFORE showed, plus each named focal feature (protected areas, kept or proposed) still as visible as BEFORE.
// A feature BEFORE did not show is never "lost": the question compares with BEFORE.
// facts (blank-canvas.ts factsText): what was measured empty before the batch, told first when part of it is new ground.
// reference: with a creative direction whose detail is not Strict, the REFERENCE is sent and "copied a reference flaw" is
// asked too (creative-direction D16); off until measured on injected cases (tasks 3.2c).
export async function moveCheck({client,before,after,features,signal,facts,intent,preamble,reference}:
 {client:DecisionMaker; before:DecisionPart; after:DecisionPart; features:string[]; signal?:AbortSignal; facts?:string; intent?:string; preamble?:string; reference?:DecisionPart}):Promise<MoveCheckResult> {
 const move=QUESTIONS.move;
 const expressive=!!expressiveBrushwork(intent ?? '');
 const names=[...new Set(features.map(f=>String(f).trim().slice(0,60)).filter(Boolean))].slice(0,MAX_FEATURES);
 const fill=(t:string,feature:string)=>t.replaceAll('{feature}',feature);
 const featureQuestion=(feature:string):NoulQuestion=>noul({instructions:fill(move.feature.instructions,feature),
  criteria:Object.fromEntries(Object.entries(move.feature.criteria ?? {}).map(([k,v])=>[k,fill(v,feature)])) as NoulQuestion['criteria']});
 const questions:Questions={...artifactQuestions(),texture_over_forms:noul(move.texture_over_forms),
  ...(expressive ? {identity_loss:noul(move.identity_loss)} : {}),
  ...(names.length ? Object.fromEntries(names.map((name,i)=>['feature_'+i,featureQuestion(name)])) : {any_feature:noul(move.any_feature)}),
  ...(reference ? {reference_flaw:noul(move.reference_flaw)} : {})};
 const first=await client.decide({signal,purpose:'detect-move-failures',questions,
  parts:[...intentParts(intent,preamble),
   ...(expressive ? ['A requested difference in brushwork from the source alone is not damage. Check for independent damage, lost identity and covered protections.'] : []),
   ...(facts ? [facts] : []),'BEFORE (canvas before this painting batch):',before,'AFTER (canvas after this painting batch):',after,...(reference ? ['REFERENCE (what the painting follows; its flaws are not to be copied):',reference] : [])]});
 if(first.fallback)return {fallback:first.fallback,elapsed_ms:first.elapsed_ms};
 const answered=artifactAnswers(first.answers);
 const texture=probability(first.answers?.texture_over_forms);
 const featureIds=names.length ? names.map((_,i)=>'feature_'+i) : ['any_feature'];
 const featureP=featureIds.map(id=>probability(first.answers?.[id]));
 if(!answered || texture===null || featureP.some(p=>p===null))return {fallback:'service_or_response_error',elapsed_ms:first.elapsed_ms};
 const threshold=QUESTIONS.pass.threshold, settled=answered.established>=QUESTIONS.pass.established.threshold;
 const flagged:{id:string; finding:Omit<MoveFinding,'location'>}[]=artifactFindings(answered,threshold).map(({type,label,probability})=>({id:type,finding:{type,label,probability}}));
 if(texture>=threshold && settled)flagged.push({id:'texture_over_forms',finding:{type:'texture_over_forms',label:move.texture_over_forms.label,probability:texture}});
 const identity=expressive ? probability(first.answers?.identity_loss) : null;
 if(identity!==null && identity>=threshold)flagged.push({id:'identity_loss',finding:{type:'identity_loss',label:move.identity_loss.label,probability:identity}});
 const flaw=reference ? probability(first.answers?.reference_flaw) : null;
 if(flaw!==null && flaw>=threshold)flagged.push({id:'reference_flaw',finding:{type:'reference_flaw',label:move.reference_flaw.label,probability:flaw}});
 featureIds.forEach((id,i)=>{const p=featureP[i] as number; if(p>=threshold)flagged.push({id,finding:{type:'covered_feature',
  ...(names.length ? {feature:names[i],label:fill(move.feature.label,names[i])} : {label:move.any_feature.label}),probability:p}});});
 const usage={cost:first.usage.cost,input_tokens:first.usage.input_tokens};
 if(!flagged.length)return {findings:[],usage,elapsed_ms:first.elapsed_ms};
 const second=await locate({client,after,signal,purpose:'locate-move-failures',labels:Object.fromEntries(flagged.map(f=>[f.id,f.finding.label])),usage});
 return {findings:flagged.map(f=>({...f.finding,location:second.locations[f.id] ?? null})),usage,elapsed_ms:first.elapsed_ms+second.elapsed_ms};
}

/** What new ground reads as, and (beside existing paint) how sure Luna is that it has the painting's finish; or why
 * Luna did not answer. same_finish is null when there was no painting to compare with or that answer was malformed. */
export type NewGroundResult = CheckFallback | {reading:Reading; confidence:number; probabilities:Record<string,number>; same_finish:number|null;
 usage:Pick<DecisionUsage,'cost'|'input_tokens'>; elapsed_ms:number; fallback?:undefined};
const READINGS=Object.keys(QUESTIONS.new_ground.readings) as Reading[];
// What does the paint a batch laid on empty canvas read as (openspec blank-canvas-review, goal 4)? One request, on a crop
// of the new ground alone: the finished part of the canvas must not answer for it, and "is it new compared with BEFORE"
// is not asked, because on empty canvas everything is (a perfect copy scored flat block 1.0, Istanbul 2026-11-10).
// painting: the canvas before the batch, when part of it was painted. Then a second question in the same request asks
// whether the new ground has that painting's finish: a hatched graphic rebuild read as a "picture" (0.86) beside an oil
// painting, and this is what told it from a faithful copy (0 against 0.91).
// tiles (openspec full-detail-review-crops): parts of the new ground, and of the painting the batch did not touch, at
// actual pixels; `scale` is the crop's (1 when it is not reduced). The view shows a 12000 px canvas at 0.131, where a copy
// and a blur look alike: with tiles Luna reads what it is from the whole crop and its finish from the 1:1 parts. The
// calibrated wording is unchanged without tiles of the new ground; painting tiles go only with them and with `painting`.
export async function newGroundCheck({client,crop,facts,painting,signal,tiles,scale}:
 {client:DecisionMaker; crop:DecisionPart; facts?:string; painting?:DecisionPart; signal?:AbortSignal;
  tiles?:{fresh:DecisionPart[]; painting:DecisionPart[]}; scale?:number}):Promise<NewGroundResult> {
 const {instructions,readings,same_finish,tiles_note}=QUESTIONS.new_ground;
 // The parts at actual pixels are sent only as a pair, new ground beside painting, and only the finish question reads
 // them. Alone they misled both questions (live, Istanbul, 2026-11-10: the artist's own finished picture, moved, read
 // "picture" 0.58 and same finish 0.21 with two 1:1 parts of it and no part of the painting at that scale; 0.86 and 0.84
 // without): a 6000 px painting is soft at actual pixels, which only says something beside the painting at that scale.
 const pair=!!painting && !!tiles?.fresh.length && !!tiles?.painting.length;
 const fresh=pair ? tiles!.fresh : [], beside=pair ? tiles!.painting : [];
 const reduced=fresh.length && typeof scale==='number' && scale>0 && scale<1 ? `; the whole of it, shown at ${Math.max(1,Math.round(scale*100))}% of its size` : '';
 const result=await client.decide({signal,purpose:'read-new-ground',
  questions:{new_ground:choice(pair ? instructions+' '+tiles_note : instructions,readings),
   ...(painting ? {same_finish:noul(beside.length ? {...same_finish,instructions:same_finish.tiles_instructions} : same_finish)} : {})},
  parts:[...(facts ? [facts] : []),...(painting ? ['PAINTING (the canvas before this painting batch; its empty part had no paint):',painting] : []),
   `NEW GROUND (the part of the canvas that was empty before this painting batch, as it is now${reduced}):`,crop,
   ...fresh.flatMap((tile,i)=>[`NEW GROUND at 1:1 (part ${i+1} of ${fresh.length} of NEW GROUND at actual pixels):`,tile]),
   ...beside.flatMap((tile,i)=>[`PAINTING at 1:1 (part ${i+1} of ${beside.length} of the painted part of PAINTING at actual pixels):`,tile])]});
 if(result.fallback)return {fallback:result.fallback,elapsed_ms:result.elapsed_ms};
 const answer=result.answers?.new_ground;
 if(answer?.type!=='choice' || !READINGS.includes(answer.choice as Reading))return {fallback:'service_or_response_error',elapsed_ms:result.elapsed_ms};
 const probabilities=Object.fromEntries(READINGS.map(id=>[id,Number(answer.probabilities?.[id]) || 0]));
 const confidence=Number.isFinite(answer.confidence) ? answer.confidence as number : probabilities[answer.choice] ?? 0;
 return {reading:answer.choice as Reading,confidence,probabilities,same_finish:painting ? probability(result.answers?.same_finish) : null,
  usage:{cost:result.usage.cost,input_tokens:result.usage.input_tokens},elapsed_ms:result.elapsed_ms};
}

// How much did each repeatedly failed review check improve? Scores 0..3 on the
// shared scale; a score separates partial fixes that a yes/no answer misses.
export async function progressCheck({client,previous,current,checks,signal}:
 {client:DecisionMaker; previous:DecisionPart; current:DecisionPart; checks:{id:string; text:unknown}[]; signal?:AbortSignal}):Promise<ProgressCheckResult> {
 const {max_checks,instructions,scale}=QUESTIONS.progress;
 const selected=checks.slice(0,max_checks);
 if(!selected.length)return {fallback:'no_checks',elapsed_ms:0};
 const result=await client.decide({signal,purpose:'score-review-progress',parts:['PREVIOUS (canvas at the previous review):',previous,'CURRENT (canvas now):',current],
  questions:Object.fromEntries(selected.map((check,i)=>[`check_${i}`,{type:'score',instructions:instructions.replace('{check}',String(check.text).slice(0,600)),criteria:scale} satisfies ScoreQuestion]))});
 if(result.fallback)return {fallback:result.fallback,elapsed_ms:result.elapsed_ms};
 const scores:Record<string,number>={};
 for(const [i,check] of selected.entries()) {
  const value=result.answers[`check_${i}`];
  if(value?.type!=='score' || !Number.isFinite(value.score) || value.score<0 || value.score>scale.length-1)return {fallback:'service_or_response_error',elapsed_ms:result.elapsed_ms};
  scores[check.id]=value.score;
 }
 const values=Object.values(scores);
 return {scores,mean:values.reduce((sum,v)=>sum+v,0)/values.length,usage:result.usage,elapsed_ms:result.elapsed_ms};
}

// Is each candidate a seam baked into the painting (seams.py found a faint straight join)? One close-up per request,
// its line across the middle, all at once: about 550 tokens each. A failed request is null, never a guess.
export async function seamCheck({client,crops,signal}:{client:DecisionMaker; crops:{image:DecisionPart; axis:'h'|'v'}[]; signal?:AbortSignal}):Promise<(number|null)[]> {
 const {instructions,criteria}=QUESTIONS.seam;
 return Promise.all(crops.map(async ({image,axis})=>{
  const where=axis==='h' ? 'the horizontal line across the middle of the image' : 'the vertical line down the middle of the image';
  const result=await client.decide({signal,purpose:'confirm-seam',parts:['CLOSE-UP of part of a painting:',image],
   questions:{seam:noul({instructions:instructions.replace('{where}',where),criteria})}});
  return result.fallback ? null : probability(result.answers?.seam);
 }));
}
