import test from 'node:test';
import assert from 'node:assert/strict';
import {assessCompletion} from '../src/painting-completion.ts';
import type {Answer, DecisionMaker, DecisionRequest, DecisionResult} from '../src/decisions/types.ts';

const inputs={
 before:{type:'image',data:'YmVmb3Jl',mimeType:'image/png'},
 after:{type:'image',data:'YWZ0ZXI=',mimeType:'image/png'},
 intent:'Add a faint reflection on the water'
} as const;
const answered=(visible:Answer|undefined)=>({
 answers:{visible},model:'test',elapsed_ms:1,usage:{cost:0,input_tokens:12,output_tokens:1}
});
function decision(result:DecisionResult) {
 const requests:DecisionRequest[]=[];
 const client:DecisionMaker={async decide(request){requests.push(request);return result;}};
 return {client,requests};
}

test('one visibility decision compares the requested change in chronological order at the given stage',async()=>{
 const {client,requests}=decision(answered({type:'noul',noul:.94}));
 const signal=new AbortController().signal;
 const result=await assessCompletion({...inputs,client,signal,stage:'block-in'});
 assert.deepEqual(result,{status:'visible',probability:.94});
 assert.equal(requests.length,1);
 const [request]=requests;
 assert.equal(request.purpose,'painting-completion');
 assert.equal(request.signal,signal);
 assert.deepEqual(Object.keys(request.questions),['visible']);
 assert.equal(request.questions.visible.type,'noul');
 const parts=request.parts!;
 assert.deepEqual(parts.filter(p=>typeof p==='object'),[inputs.before,inputs.after]);
 assert.ok(parts.some(p=>typeof p==='string' && p.includes(inputs.intent)));
 assert.ok(parts.some(p=>typeof p==='string' && p.includes('block-in')));
});

test('only confident answers settle visibility, even without a stage',async()=>{
 for(const [p,status] of [[0,'insufficient'],[.2,'insufficient'],[.21,'unknown'],[.79,'unknown'],[.8,'visible'],[1,'visible']] as const) {
  const {client}=decision(answered({type:'noul',noul:p}));
  assert.deepEqual(await assessCompletion({...inputs,client}),{status,probability:p});
 }
});

test('missing, refused, malformed and unavailable answers carry no probability',async()=>{
 for(const result of [answered(undefined),answered({type:'refusal'}),{fallback:'timeout',elapsed_ms:20} as const,
  ...[-1,1.01,NaN,Infinity,'0.98'].map(noul=>answered({type:'noul',noul} as Answer))]) {
  const {client}=decision(result);
  assert.deepEqual(await assessCompletion({...inputs,client}),{status:'unknown'});
 }
});

test('an absent request or missing image skips the decision',async()=>{
 const {client,requests}=decision(answered({type:'noul',noul:1}));
 for(const missing of [{intent:'  '},{intent:undefined},{before:null},{after:undefined},{after:{data:''}}]) {
  assert.deepEqual(await assessCompletion({...inputs,...missing,client}),{status:'unknown'});
 }
 assert.equal(requests.length,0);
});

test('a visible move alone cannot verify a technique',async()=>{
 for(const p of [.12,.96]) {
  const {client,requests}=decision({ ...answered({type:'noul',noul:.95}),
    answers:{visible:{type:'noul' as const,noul:.95},technique:{type:'noul' as const,noul:p}} });
  const result=await assessCompletion({...inputs,client,technique:'Distinct directional strokes'});
  assert.equal(result.techniqueProbability,p);
  assert.equal(requests.length,1);
  assert.match(requests[0].questions.technique.instructions,/Distinct directional strokes/);
 }
});

test('one request includes whole context, actual change and paired 1:1 crops without logging image bytes',async()=>{
 const {client,requests}=decision(answered({type:'noul',noul:.94}));
 const change={changed_pixels:1,significant_pixels:1,target_pixels:9,coverage:1/9,outside_pixels:0,bounds:[3,4,1,1]};
 const pair={rect:[0,0,50,50],before:'b2xk',after:'bmV3'};
 const result=await assessCompletion({...inputs,client,evidence:{change,pairs:[pair]}});
 assert.deepEqual(result,{status:'visible',probability:.94,change});
 const parts=requests[0].parts!;
 assert.deepEqual(parts.filter(x=>typeof x==='object').map(x=>(x as {data:string}).data),[inputs.before.data,inputs.after.data,pair.before,pair.after]);
 assert.match(parts.join(' '),/1 of 9/);
});

test('zero target change never earns credit, including changes outside the selection',async()=>{
 const {client,requests}=decision(answered({type:'noul',noul:.99}));
 const change={changed_pixels:0,significant_pixels:0,target_pixels:100,coverage:0,outside_pixels:22,bounds:null};
 const result=await assessCompletion({...inputs,client,evidence:{change,pairs:[]}});
 assert.deepEqual(result,{status:'insufficient',change});
 assert.equal(requests.length,0);
});

test('ground review includes its target and limits the decision to broad placement',async()=>{
 const {client,requests}=decision(answered({type:'noul',noul:.95}));
 const target={...inputs.before,data:'Z29hbA=='};
 await assessCompletion({...inputs,client,stage:'Underpainting',groundTarget:target});
 assert.deepEqual(requests[0].parts?.filter(p=>typeof p==='object'),[target,inputs.before,inputs.after]);
 assert.match(requests[0].questions.visible.instructions,/major masses/);
});
