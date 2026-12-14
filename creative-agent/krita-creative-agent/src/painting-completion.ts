import type {DecisionMaker, DecisionPart} from './decisions/types.ts';

export type CompletionResult={status:'visible'|'insufficient'|'unknown'; probability?:number; techniqueProbability?:number};

const hasImage=(part:DecisionPart)=>typeof part==='string' ? /^data:image\/png;base64,.+/i.test(part) : !!part?.data;

/** Compare the artist's starting canvas with the cumulative result of the request. */
export async function assessCompletion({client,before,after,intent,stage,technique,signal}:{
 client:DecisionMaker; before:DecisionPart; after:DecisionPart; intent?:string; stage?:string; technique?:string; signal?:AbortSignal;
}):Promise<CompletionResult> {
 const change=intent?.trim();
 if(!change || !hasImage(before) || !hasImage(after))return {status:'unknown'};
 const phase=stage?.trim();
 const result=await client.decide({signal,purpose:'painting-completion',
  parts:[`ARTIST REQUEST: ${change}`,...(phase ? [`CURRENT STAGE: ${phase}`] : []),'BEFORE:',before,'AFTER:',after],
  questions:{...(technique ? {technique:{type:'noul' as const,
    instructions:'Do the changes from BEFORE to AFTER visibly demonstrate this specific effect in the requested area? '+technique,
    criteria:{true:'The intended effect is newly visible.',false:'The effect is absent, already present before, unrelated or unclear.'}
  }} : {}),visible:{type:'noul',
   instructions:'Compared with BEFORE, is the requested change sufficiently visible in AFTER at the intended scale and current stage? Judge only the requested effect. Ignore reference similarity, safety and overall polish.',
   criteria:{
    true:'The change reads at the requested strength and extent. A subtle or local change can suffice when requested. A block-in only needs to establish the requested broad forms.',
    false:'The effect was already present and remains unchanged, is absent, or is too faint or limited for the request. Unrelated changes do not count.'
   }
  }}
 });
 if(result.fallback)return {status:'unknown'};
 const answer=result.answers?.visible;
 if(answer?.type!=='noul')return {status:'unknown'};
 const probability=answer.noul;
 if(!Number.isFinite(probability) || probability<0 || probability>1)return {status:'unknown'};
 const effect=result.answers?.technique;
 const techniqueProbability=technique && effect?.type==='noul' && Number.isFinite(effect.noul) && effect.noul>=0 && effect.noul<=1 ? effect.noul : undefined;
 return {...(techniqueProbability!==undefined ? {techniqueProbability} : {}),status:probability>=.8 ? 'visible' : probability<=.2 ? 'insufficient' : 'unknown',probability};
}
