import assert from 'node:assert/strict'
import {test} from 'node:test'
import {join} from 'node:path'
const {listSkills,expandSkillCommand}=await import('../../src/skills.mjs')
const {paintingTools}=await import('../../src/tools.mjs')
const {Value}=await import('typebox/value')

const dir=join(import.meta.dirname,'skills')
const tools=paintingTools({})
for(const [name,action,prompt] of [
  ['color-grading','fill_region','Quiet just the red accent and keep its value.'],
  ['lighting-and-shadow','fill_region','Strengthen the existing highlight without losing texture.'],
  ['texture-and-brushwork','paint_recipe','Add fine strokes inside one midtone shape.']
]) test(name+' loads in Pi and offers a valid local edit example',()=>{
  const match=listSkills(dir).find(s=>s.name===name)
  assert.ok(match,'missing from companion menu: '+name)
  assert.match(match.description,/^Use when .+/)
  const expanded=expandSkillCommand('/skill:'+name+' '+prompt,dir)
  assert.ok(expanded.endsWith('</skill>\n\n'+prompt))
  const body=expanded.split('\n\n').slice(1).join('\n\n').split('</skill>')[0]
  assert.ok(body.trim().split(/\s+/).length<=300)
  const example=body.match(/```json\n([\s\S]+?)\n```/)
  assert.ok(example,'missing executable example')
  const args=JSON.parse(example[1])
  const schema=tools.find(t=>t.name===action).parameters
  assert.ok(Value.Check(schema,args),JSON.stringify([...Value.Errors(schema,args)]))
  assert.ok(args.name && !args.layer_id,'use a new named layer')
  if(action==='fill_region') assert.ok(args.area?.length && args.color && args.opacity>0 && args.opacity<1)
  else assert.ok(args.inside_shape && args.stroke_count<=12)
})
