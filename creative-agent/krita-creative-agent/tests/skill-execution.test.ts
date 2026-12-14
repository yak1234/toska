// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {beginSkills, openedSkill, appliedTool, finishSkills, surfaceDefault, recipeCapInput} from '../src/skill-execution.ts';

test('recommendation and host injection do not imply an explicit read or paint',()=>{
 const s=beginSkills(['study-brushwork','precision-selection'],['study-brushwork']);
 assert.deepEqual(s.opened,[]);
 appliedTool(s,'paint_pass');
 assert.deepEqual(s.applied,[]);
 appliedTool(s,'paint_recipe');
 assert.deepEqual(s.applied,['study-brushwork']);
 assert.deepEqual(s.opened,[]);
 assert.deepEqual(finishSkills(s,'insufficient',false).visually_verified,[]);
 assert.deepEqual(finishSkills(s,'visible',true).visually_verified,[]);
 assert.deepEqual(finishSkills(s,'visible',false).visually_verified,[]);
 assert.deepEqual(finishSkills(s,'visible',false,.15).visually_verified,[]);
 assert.deepEqual(finishSkills(s,'visible',false,.96).visually_verified,['study-brushwork']);
 assert.deepEqual(finishSkills(s,'visible',true,.96).visually_verified,[]);
});

test('read evidence must precede the matching operation and failed reads are excluded',()=>{
 const s=beginSkills(['texture-and-brushwork'],[]);
 appliedTool(s,'paint_recipe');
 openedSkill(s,{isError:true,result:{details:{path:'/skills/texture-and-brushwork/SKILL.md'}}});
 assert.deepEqual(s.opened,[]);
 openedSkill(s,{result:{details:{path:'/skills/texture-and-brushwork/SKILL.md'},content:[{type:'text',text:'Instructions'}]}});
 assert.deepEqual(s.opened,['texture-and-brushwork']);
 assert.deepEqual(s.applied,[]);
 appliedTool(s,'paint_recipe');
 assert.deepEqual(s.applied,['texture-and-brushwork']);
 assert.deepEqual(finishSkills(s,'unknown',false).visually_verified,[]);
});

test('prefer recipes on broad surfaces while preserving explicit methods and detail work',()=>{
 assert.equal(surfaceDefault('Repaint the lower right quarter with broader strokes. Paint now without a plan or external image generation.'),true);
 assert.equal(surfaceDefault('Repaint the lower right quarter with broader, more visible strokes.'),true);
 for(const request of ['Paint a tiny glint','Use hand-painted strokes only across the whole canvas','Do not use recipes for broad brushwork','Tint the sky','Adjust the small highlight in the whole painting'])
   assert.equal(surfaceDefault(request),false,request);
});

test('only generated strokes in approved brushwork leave the typed stroke budget',()=>{
 const recipe={tool:'paint_recipe'}, pass={tool:'paint_pass'};
 const batch={tool:'paint_batch',args:{actions:[recipe,pass]}};
 assert.equal(recipeCapInput(recipe,true),null);
 assert.equal(recipeCapInput(recipe,false),recipe);
 assert.deepEqual(recipeCapInput(batch,true)?.args?.actions,[pass]);
 assert.deepEqual(batch.args.actions,[recipe,pass]);
});

test('reference refinement tools are recognized even when a fresh transfer is unavailable',()=>{
 const s=beginSkills(['reference-transfer'],['reference-transfer']);
 appliedTool(s,'paint_reference_edges');
 appliedTool(s,'paint_reference_surface');
 assert.deepEqual(s.applied,['reference-transfer']);
 assert.equal(s.evidence.length,2);
});

test('broad dot work and carved hatches get recipes without overriding detail or method constraints',()=>{
 for(const s of ['Reinterpret the entire painting as a pointillist painting.', 'Stipple the whole background', 'Use carved hatch marks across the canvas', 'Cover the background with contrasting dots'])
   assert.equal(surfaceDefault(s),true,s);
 for(const s of ['Paint dots in the tiny highlight','Place two dots on the nose','Use manual stippling across the background','Keep the entire subject recognizable in a watercolor'])
   assert.equal(surfaceDefault(s),false,s);
});
