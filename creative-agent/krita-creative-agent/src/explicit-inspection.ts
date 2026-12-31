// SPDX-License-Identifier: GPL-3.0-or-later
// Read-only inspection in Ask and Agent. Each turn owns its iterator and retains no image bytes.
import { Type } from 'typebox';
import { VIEW_SIDE_TODAY } from './view-size.ts';

export const inspectionInstructions = [
  'Use inspect_canvas for this whole-picture review. Start with {}.',
  'For each batch return its batch ID and your assessment through inspect_canvas until it reports completion or a gap.',
  'Compare related forms at actual size and revisit the overview. Account for perspective, lighting, intentional softness and creative choices.',
  'Give locations in document pixels. Describe visible evidence, uncertainty and remaining gaps. Do not paint during inspection.'
].join(' ');

export const agentInspectionInstructions =
  'Compare related forms at actual size. Look for missing detail, preserve deliberate differences and ignore reference artifacts. ' +
  'Use inspect_canvas with {} and acknowledge each batch with its ID and observations. Report gaps. Resume only the work the artist requested.';

export function inspectionOnly(text:string) {
  return explicitInspection(text) && (
    /\b(?:do not|don['’]t|never) (?:paint|edit|change|modify)\b/i.test(text) ||
    !/\b(?:paint|repaint|edit|change|fix|add|apply|improve|correct|refine|polish|finish|remove|replace|adjust|complete|draw|redo|touch up)\b/i.test(text)
  );
}

export function skipInspection(text:string) {
  return /\b(?:skip|avoid|without|no|never|do not|don['’]t)\s+(?:(?:the|a|any|native|full|canvas|final)\s+)*(?:inspect(?:ion|ing)?|review(?:ing)?|check(?:ing)?|scan(?:ning)?|sweep)\b/i.test(text);
}

export function explicitInspection(text: string) {
  const request = /\b(?:inspect|review|check|scan|examine)\s+(?:every pixel|(?:(?:my|this|the|our)\s+)?(?:(?:whole|entire|full|current|attached)\s+)?(?:painting|canvas|artwork|picture|image))\b|\bfull native sweep\b/i;
  return text.split(/[.!?;\n]/).some(clause => {
    const at = clause.search(request);
    return at >= 0 && !/\b(?:no|never|avoid|skip|don['’]t|not|without)\b/i.test(clause.slice(0,at))
      && !/\b(?:only|just|except|selection|selected|overview only|quickly|thumbnail|at a glance|crop|region)\b/i.test(clause)
      && !/\b(?:painting|canvas|artwork|picture|image)['’]s\b/i.test(clause);
  });
}

export const inspectionSchema = Type.Object({
  batch:Type.Optional(Type.String()),
  assessment:Type.Optional(Type.String({minLength:1,maxLength:1600}))
},{additionalProperties:false});

type Rect = readonly [number,number,number,number];
type Snapshot = {document_id:string; revision:string; width:number; height:number};
type Image = {type:'image'; data:string; mimeType:string};
type View = {core:Rect; crop:Rect; overview:boolean};
type Host = {
  current:()=>boolean;
  peek:(region?:Rect)=>Promise<Snapshot & {region?:Rect; guides_note?:string; image_path:string}>;
  load:(path:string, side:number)=>Promise<{image:Image; width:number; height:number}>;
};

// Split evenly so the final slice is never a sliver. Credit disjoint cores,
// with extra context either side of internal seams.
function axis(length:number, side:number) {
  const margin = Math.floor(side/32);
  const count = length <= side ? 1 : Math.ceil(length/(side-2*margin));
  const span = Math.floor(length/count), extra = length%count;
  return {count, at(i:number) {
    const start = i*span + Math.min(i,extra), size = span + Number(i<extra);
    const from = Math.max(0,start-margin);
    return {start,size,from,read:Math.min(length,start+size+margin)-from};
  }};
}

export function inspectionPlan(width:number,height:number,viewSide:number) {
  if (![width,height,viewSide].every(n=>Number.isSafeInteger(n) && n>0 && n<=0x7fffffff))
    throw new RangeError('Invalid canvas or view dimensions');
  // peek uses a temporary plugin session without the configured view_side.
  const side = Math.min(viewSide,VIEW_SIDE_TODAY);
  const cols = axis(width,side), rows = axis(height,side);
  const total = Math.max(width,height)<=side ? 1 : 1+cols.count*rows.count;
  const whole:Rect = [0,0,width,height];
  return {side,total,at(index:number):View {
    if (!index) return {overview:true,core:whole,crop:whole};
    const x=cols.at((index-1)%cols.count), y=rows.at(Math.floor((index-1)/cols.count));
    return {overview:false,core:[x.start,y.start,x.size,y.size],crop:[x.from,y.from,x.read,y.read]};
  }};
}

const text = (text:string) => ({type:'text' as const,text});
export class CanvasInspection {
  private plan: ReturnType<typeof inspectionPlan>;
  private snapshot: Snapshot;
  private delivered = 0;
  private assessed = 0;
  private reason = '';
  private busy = false;
  constructor(canvas:Snapshot,side:number) {
    const {document_id,revision,width,height}=canvas;
    this.snapshot={document_id,revision,width,height};
    this.plan=inspectionPlan(width,height,side);
  }

  matches(canvas:Snapshot) {
    const {document_id,revision,width,height}=this.snapshot;
    return canvas?.document_id===document_id && canvas.revision===revision && canvas.width===width && canvas.height===height;
  }

  invalidate() {
    this.assessed=0;
    this.reason='document changed';
  }

  report() {
    const pending=this.plan.total-this.assessed;
    return {assessed:this.assessed,total:this.plan.total,pending,
      ...(pending ? {next:this.plan.at(this.assessed).core,reason:this.reason || 'review unfinished'} : {})};
  }

  async next(host:Host,args:{batch?:string; assessment?:string},signal?:AbortSignal) {
    const reply=(message:string,images:(Image|ReturnType<typeof text>)[]=[])=>{
      const details=this.report();
      return {content:[text(message+' '+JSON.stringify(details)),...images],details};
    };
    const stop=(reason:string)=>{
      this.reason=reason;
      if (reason==='document changed') this.assessed=0;
      return reply('Inspection incomplete. Report the coverage gap and stop inspecting.');
    };
    const batch=()=> 'view-'+Math.ceil(this.delivered/4);
    if (this.busy) return reply('Wait for the pending inspection.');
    if (this.reason || this.assessed===this.plan.total) return reply('Review ended. Use the recorded coverage.');
    if (this.delivered && (args.batch!==batch() || !args.assessment?.trim()))
      return reply('Assess batch '+batch()+' first. Include its ID and visual observations.');
    this.busy=true;
    try {
      if (signal?.aborted) return stop('cancelled');
      if (!host.current()) return stop('document changed');
      if (this.delivered) {
        // Acknowledgement comes on a later model turn, possibly after an edit.
        const check=await host.peek([0,0,1,1]);
        if (!this.matches(check) || !host.current()) return stop('document changed');
        if (signal?.aborted) return stop('cancelled');
        this.assessed=this.delivered;
      }
      if (this.assessed===this.plan.total) return reply('All views assessed. Summarize findings in context of the whole composition.');
      const images:(Image|ReturnType<typeof text>)[]=[];
      const end=Math.min(this.plan.total,this.assessed+4);
      for (let i=this.assessed;i<end;i++) {
        const v=this.plan.at(i);
        const p=await host.peek(v.overview ? undefined : v.crop);
        if (!this.matches(p) || !host.current()) return stop('document changed');
        if (signal?.aborted) return stop('cancelled');
        if (p.guides_note || !p.image_path || (v.overview ? p.region!=null : JSON.stringify(p.region)!==JSON.stringify(v.crop)))
          return stop('projection unavailable');
        const loaded=await host.load(p.image_path,this.plan.side);
        if (!host.current()) return stop('document changed');
        if (signal?.aborted) return stop('cancelled');
        if (Math.max(loaded.width,loaded.height)>this.plan.side ||
            ((!v.overview || this.plan.total===1) && (loaded.width!==v.crop[2] || loaded.height!==v.crop[3])))
          return stop('unexpected image dimensions');
        images.push(text(JSON.stringify({...v,pixels:[loaded.width,loaded.height]})),loaded.image);
      }
      this.delivered=end;
      return reply('Batch '+batch()+'. Assess these views before continuing.',images);
    } catch {
      return stop(signal?.aborted ? 'cancelled' : 'view unavailable');
    } finally { this.busy=false; }
  }
}
