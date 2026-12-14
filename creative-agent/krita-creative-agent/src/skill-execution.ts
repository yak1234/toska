// SPDX-License-Identifier: GPL-3.0-or-later
// Attribution is evidence of a matching operation, never a claim about the painter's reasoning.
export const stageSkills = ['reference-transfer','study-edges','study-brushwork','study-lighting','study-finish'];
const techniques:Record<string,string[]> = {
 'reference-transfer':['paint_from_reference','continue_reference_painting','paint_reference_edges','paint_reference_surface'],
 'study-edges':['paint_finish','refine_to_goal'], 'study-brushwork':['repaint_surface','paint_recipe'],
 'study-lighting':['relight_region','paint_accents','paint_recipe'], 'study-finish':['paint_accents','paint_recipe','refine_to_goal'],
 'texture-and-brushwork':['repaint_surface','paint_recipe'], 'lighting-and-shadow':['relight_region','fill_region'],
 'repaint-area':['repaint_surface','paint_recipe','paint_pass'], 'paint-sky':['paint_recipe'],
 'repeat-motif':['stamp_material'], 'guided-trace':['draw_guide']
};
const unique=(names:string[])=>[...new Set(names)];
export function beginSkills(recommended:string[],injected:string[]) {
 return {recommended:unique(recommended),injected:unique(injected),opened:[] as string[],applied:[] as string[],
   evidence:[] as {skill:string,tool:string}[],visually_verified:[] as string[]};
}
type Skills=ReturnType<typeof beginSkills>;
type ReadEvent={isError?:boolean;result?:{details?:{path?:string};content?:{type:string;text?:string}[]}};
export function openedSkill(s:Skills,event:ReadEvent) {
 const name=event.result?.details?.path?.match(/(?:^|[\\/])([a-z0-9-]+)[\\/]SKILL\.md$/)?.[1];
 if(name && !event.isError && event.result?.content?.some(p=>p.type==='text' && p.text?.trim()) && !s.opened.includes(name))
   s.opened.push(name);
}
export function appliedTool(s:Skills,tool:string) {
 for(const skill of unique([...s.injected,...s.opened])) {
   if(!Object.hasOwn(techniques,skill) || !techniques[skill].includes(tool)) continue;
   if(!s.applied.includes(skill)) s.applied.push(skill);
   if(!s.evidence.some(e=>e.skill===skill && e.tool===tool)) s.evidence.push({skill,tool});
 }
}
const effects:Record<string,string>={
 'reference-transfer':'A coherent ground establishes the major shapes and values.',
 'study-edges':'Edge hardness varies with depth and silhouettes are clearer.',
 'study-brushwork':'Strokes vary in direction and scale by material.',
 'study-lighting':'Light and shadow separate planes and convey depth.',
 'study-finish':'Targeted accents resolve detail without disturbing quiet areas.',
 'texture-and-brushwork':'Directional marks describe the material and preserve the local color.',
 'lighting-and-shadow':'The intended light or shadow plane is adjusted without flattening local structure.',
 'repaint-area':'The requested passage is repainted with a coherent transition to its surroundings.',
 'paint-sky':'Cloud or atmospheric marks describe the requested sky.',
 'repeat-motif':'Repeated instances of the requested motif are visible.'
};
export function techniqueFor(s:Skills) {
 return s.applied.length===1 ? effects[s.applied[0]] : undefined;
}
// A move-wide visual verdict cannot establish which of multiple skills worked.
export function finishSkills(s:Skills,status:string,blocked:boolean,techniqueProbability?:number) {
 return {...s,visually_verified:status==='visible' && !blocked && (techniqueProbability ?? 0)>=.8 && techniqueFor(s) ? [...s.applied] : []};
}
const dots=/\b(?:pointillis(?:m|t|tic)|stippl(?:e|ing|ed)|dots)\b/i;
export function dotGuidance(request:string) {
 if(!dots.test(request) || !surfaceDefault(request))return '';
 return 'For dotted surfaces, share one stroke budget across all colors. Unless the artist specifies density, start with roughly one dot per square of twice the brush diameter on the painted area (area / (2 × diameter)²). Use length [1,1] and a round tip. Inspect the first pass at full view and close up before adding dots only where needed. Preserve local values and silhouettes.';
}
export function surfaceDefault(request:string) {
 request=request.replace(/without (?:a )?plan(?: or external image generation)?/gi,'');
 if(/\b(?:only by hand|hand[- ](?:painted|drawn)|manual(?:ly)?|without|avoid|do not|don['’]t|no recipes?|tiny|small|fine detail)\b/i.test(request))return false;
 return /\b(?:broad(?:er)?|large|whole|entire|quarter|background|foreground|across|expanse|surface)\b/i.test(request)
    && (dots.test(request) || /\b(?:brushwork|strokes?|texture|bristles|ripples|(?:cross[- ]?)?hatch(?:ing| marks?)|grain)\b/i.test(request));
}
type Call={tool:string;args?:{actions?:{tool:string}[]}};
export function recipeCapInput(call:Call,approvedBrushwork:boolean) {
 if(!approvedBrushwork)return call;
 if(call.tool==='paint_recipe'||call.tool==='repaint_surface')return null;
 if(call.tool!=='paint_batch'||!Array.isArray(call.args?.actions))return call;
 return {...call,args:{...call.args,actions:call.args.actions.filter(a=>a.tool!=='paint_recipe')}};
}
