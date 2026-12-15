import type {DecisionMaker, DecisionPart} from './decisions/types.ts';

export type Change = {
 changed_pixels:number; significant_pixels:number; target_pixels:number; coverage:number; outside_pixels:number; bounds:number[]|null;
};
type Evidence = {change:Change; pairs:{rect:number[]; before:string; after:string}[]};
export type CompletionResult={change?:Change; status:'visible'|'insufficient'|'unknown'; probability?:number; techniqueProbability?:number};

const hasImage=(part:DecisionPart)=>typeof part==='string' ? /^data:image\/png;base64,.+/i.test(part) : !!part?.data;

/** Compare the artist's starting canvas with the cumulative result of the request. */
export async function assessCompletion({client,before,after,intent,stage,technique,signal,evidence,groundTarget,stageStart}:{
 client:DecisionMaker; before:DecisionPart; after:DecisionPart; intent?:string; stage?:string; technique?:string; signal?:AbortSignal; evidence?:Evidence; groundTarget?:DecisionPart; stageStart?:DecisionPart;
}):Promise<CompletionResult> {
 const change=intent?.trim();
 if(!change || !hasImage(before) || !hasImage(after))return {status:'unknown'};
 const phase=stage?.trim();
 const details:DecisionPart[]=[];
 const metrics=evidence ? {change:evidence.change} : {};
 if(evidence) {
  const {change:c,pairs}=evidence;
  if(!c || ![c.changed_pixels,c.significant_pixels,c.target_pixels,c.outside_pixels].every(v=>Number.isSafeInteger(v)&&v>=0)
    || !c.target_pixels || c.changed_pixels>c.target_pixels || c.significant_pixels>c.changed_pixels
    || !Number.isFinite(c.coverage) || Math.abs(c.coverage-c.changed_pixels/c.target_pixels)>.000001
    || !Array.isArray(pairs) || pairs.length>2)return {status:'unknown'};
  if(!c.changed_pixels)return {status:'insufficient',...metrics};
  if(c.outside_pixels)return {status:'unknown',...metrics};
  details.push(`Native comparison: ${c.changed_pixels} of ${c.target_pixels} target pixels changed. ${c.significant_pixels} changed by at least 8/255 in one channel. Judge visibility from the images, never by pixel count alone.`);
  for(const {rect,before,after} of pairs){
   if(!before || !after || !Array.isArray(rect) || rect.length!==4 || !rect.every(Number.isInteger))return {status:'unknown',...metrics};
   details.push(`Same 1:1 canvas detail [x,y,width,height] ${JSON.stringify(rect)} BEFORE:`,
    {type:'image',mimeType:'image/png',data:before},'AFTER:',{type:'image',mimeType:'image/png',data:after});
  }
 }

 const result=await client.decide({signal,purpose:'painting-completion',
  parts:[...(groundTarget ? ['REFERENCE for placement and values only:',groundTarget] : []),`ARTIST REQUEST: ${change}`,...(phase ? [`CURRENT STAGE: ${phase}`] : []),...(stageStart ? ['START OF STAGE for cumulative progress. Judge the current correction against BEFORE:',stageStart] : []),'BEFORE:',before,'AFTER:',after,...details],
  questions:{...(technique ? {technique:{type:'noul' as const,
    instructions:'Do the changes from BEFORE to AFTER visibly demonstrate this specific effect in the requested area? '+technique,
    criteria:{true:'The intended effect is newly visible.',false:'The effect is absent, already present before, unrelated or unclear.'}
  }} : {}),visible:{type:'noul',
   instructions:groundTarget ? 'For this underpainting only, do the major masses, light and silhouettes now read in their intended positions? Leave crisp perspective, brushwork and fine detail for later stages. Reject a blank ground or an unrelated scene.' :
     'Compared with BEFORE, is the requested change sufficiently visible in AFTER at the intended scale and current stage? Judge only the requested effect. Ignore reference similarity, safety and overall polish.',
   criteria:{
    true:'The change reads at the requested strength and extent. A subtle or local change can suffice when requested. A block-in only needs to establish the requested broad forms.',
    false:'The effect was already present and remains unchanged, is absent, or is too faint or limited for the request. Unrelated changes do not count.'
   }
  }}
 });
 if(result.fallback)return {status:'unknown',...metrics};
 const answer=result.answers?.visible;
 if(answer?.type!=='noul')return {status:'unknown',...metrics};
 const probability=answer.noul;
 if(!Number.isFinite(probability) || probability<0 || probability>1)return {status:'unknown',...metrics};
 const effect=result.answers?.technique;
 const techniqueProbability=technique && effect?.type==='noul' && Number.isFinite(effect.noul) && effect.noul>=0 && effect.noul<=1 ? effect.noul : undefined;
 return {...metrics,...(techniqueProbability!==undefined ? {techniqueProbability} : {}),status:probability>=.8 ? 'visible' : probability<=.2 ? 'insufficient' : 'unknown',probability};
}
