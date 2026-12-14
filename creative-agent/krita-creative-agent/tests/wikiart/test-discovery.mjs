import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {recommend, stage, names} from './discovery.mjs'
import {execFileSync} from 'node:child_process'
const jobs=JSON.parse(execFileSync('python3',['-B','-c',`
import json
from assignments import generate, STYLES
works = [dict(id=f"sample-{style}-{i}",style=style,path=f"art/images/{style}-{i}.jpg")
         for style in STYLES for i in range(5)]
print(json.dumps(generate(works)))
`],{cwd:import.meta.dirname,encoding:'utf8'}))
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'fixture-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  mkdirSync(join(root,'src'))
  mkdirSync(join(root,'skills'))
  writeFileSync(join(root,'src/main.mjs'),'// test')
  writeFileSync(join(root,'build-info.json'),'{"build_id":"fixture"}')
  return root
}
test('routes from painting instructions alone, without labels, and abstains on unrelated messages',()=>{
  for(const j of jobs){
    const skills=recommend(j.prompt)
    assert.ok(skills.length>=1 && skills.length<=3,j.prompt)
    assert.equal(new Set(skills).size,skills.length)
    if(j.kind==='style') assert.ok(skills.includes('texture-and-brushwork'))
    if(j.kind==='region'||j.kind==='preserve') assert.ok(skills.includes('precision-selection'))
    if(j.kind==='composition') assert.ok(skills.includes('composition-planning'))
  }
  assert.deepEqual(recommend('What time is it?'),[])
  for(const [text,name] of [['The last pass damaged her face. Recover it.','painting-recovery'],['Compare the result to the original intent','visual-critique'],['Place these objects on separate layers','layer-compositing'],['Keep the edit reversible','non-destructive-editing'],['Cool down the palette','color-grading'],['Blend the hard seam','edge-refinement'],['Brighten the highlights','lighting-and-shadow']]) assert.ok(recommend(text).includes(name),text)
})
test('staged copy keeps originals intact and promotes only matching skills',t=>{
  const original=fixture(t)
  const dest=mkdtempSync(join(tmpdir(),'skill-test-'))
  const prompt=jobs[0].prompt
  try{
    const cfg={companion:join(original,'src/main.mjs'),build_id:JSON.parse(readFileSync(join(original,'build-info.json'))).build_id}
    assert.throws(()=>stage({...cfg,build_id:'wrong'},dest,prompt))
    const staged=stage(cfg,dest,prompt)
    assert.equal(names.length,10)
    assert.ok(readFileSync(cfg.companion).equals(readFileSync(staged.companion)))
    for(const n of names){
      assert.equal(existsSync(join(original,'skills',n)),false)
      const body=readFileSync(join(dest,'companion/skills',n,'SKILL.md'),'utf8')
      assert.equal(body.includes('Recommended for this request'),recommend(prompt).includes(n))
    }
  }finally{rmSync(dest,{recursive:true,force:true})}
})

test('Pi sees all ten extra skills and surfaces recommendations in its prompt only for the experimental arm', async t=>{
  const pi=await import(join(import.meta.dirname,'../../node_modules/@earendil-works/pi-coding-agent/dist/core/skills.js'))
  const original=fixture(t)
  const dir=mkdtempSync(join(tmpdir(),'pi-skill-test-'))
  function list(root){return pi.loadSkillsFromDir({dir:join(root,'skills'),source:'test'}).skills}
  try{
    const staged=stage({companion:join(original,'src/main.mjs'),build_id:JSON.parse(readFileSync(join(original,'build-info.json'))).build_id},dir,jobs[1].prompt)
    const base=list(original), experiment=list(join(dir,'companion'))
    assert.equal(experiment.length-base.length,10)
    assert.equal(pi.formatSkillsForPrompt(base).includes('Recommended for this request'),false)
    const rendered=pi.formatSkillsForPrompt(experiment)
    for(const n of names)assert.ok(rendered.includes('<name>'+n+'</name>'),n)
    assert.equal(rendered.match(/Recommended for this request/g).length,staged.selected.length)
  }finally{rmSync(dir,{recursive:true,force:true})}
})
