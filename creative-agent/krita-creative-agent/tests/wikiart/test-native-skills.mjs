import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
const {listSkills,expandSkillCommand}=await import('../../src/skills.mjs')
const {paintingTools}=await import('../../src/tools.mjs')
const {Value}=await import('typebox/value')
const catalogue=new Map(paintingTools({}).map(t=>[t.name,t.parameters]))

const dir=join(import.meta.dirname,'skills')
const cases=[
  ['precision-selection','Isolate the sky but leave the moon untouched','select',a=>{
    assert.equal(a.steps[1].mode,'subtract')
    assert.equal(a.steps[1].feature,'Moon')
  }],
  ['layer-compositing','Shade the fold without affecting the backdrop','fill_region',a=>{
    assert.equal(a.blend_mode,'multiply')
    assert.ok(a.clip_to && a.selection && a.opacity<0.5 && !a.layer_id)
  }],
  ['non-destructive-editing','Lift paper from ink in Agent mode','apply_filter',a=>{
    assert.equal(a.mode,'copy')
    assert.equal(a.filter,'colortoalpha')
    assert.ok(a.selection && a.target)
  }],
  ['edge-refinement','Repair the sky seam without crossing the roof','smart_patch',a=>{
    assert.ok(a.selection && !a.layer_id)
  }]
]
for(const [name,task,tool,check] of cases) test(name+' — '+task,()=>{
  const skill=listSkills(dir).find(s=>s.name===name)
  assert.ok(skill,'Missing from Pi menu: '+name)
  assert.match(skill.description,/^Use when /)
  const prompt=expandSkillCommand('/skill:'+name+' '+task,dir)
  assert.ok(prompt.endsWith('</skill>\n\n'+task))
  const body=prompt.split('</skill>')[0]
  assert.ok(body.split(/\s+/).length<=300)
  const examples=[...body.matchAll(/```json\n([\s\S]*?)\n```/g)].map(m=>JSON.parse(m[1]))
  assert.ok(examples.length,'Expected a native example')
  for(const call of examples) {
    assert.ok(catalogue.has(call.tool),call.tool)
    assert.ok(Value.Check(catalogue.get(call.tool),call.arguments),JSON.stringify(call))
  }
  check(examples.find(c=>c.tool===tool).arguments)
})
