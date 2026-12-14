// Benchmark-only. Discover by intent, independently of the gold criteria, task kind and filename.
import {constants,cpSync,readFileSync,existsSync,mkdirSync,writeFileSync,realpathSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {createHash} from 'node:crypto'
const rules=[
  ['painting-recovery',/\b(undo|recover|repair|damaged|wrong pass|restore|revert|retry)\b/i],
  ['precision-selection',/\b(only|quarter|central third|region|mask|select|selection|outside|everything else|local|isolate)\b/i],
  ['composition-planning',/\b(framing|compose|layout from|arrange|from scratch|blank canvas|block in|spatial|recompose)\b/i],
  ['edge-refinement',/\b(seams?|soften|feather|shared edge|boundary|halo|blend the transition)\b/i],
  ['texture-and-brushwork',/\b(texture|brushwork|strokes|woodcut|watercolor|pointillist|stained-glass|charcoal|visible strokes|reinterpret)\b/i],
  ['color-grading',/\b(saturated|saturation|vivid|palette|tint|warmer|cooler|warm gold|color grade|colour grade|white balance)\b/i],
  ['lighting-and-shadow',/\b(shadows?|lights?|lighting|highlights?|dark|midtones|brighten|dodge|shade|value)\b/i],
  ['layer-compositing',/\b(layers?|overlay|composite|compositing|blend mode|glaze|foreground and background)\b/i],
  ['non-destructive-editing',/\b(reversible|editable|non.?destructive|keep the original|preserve the original|adjustment local)\b/i],
  ['visual-critique',/\b(compare|critique|judge|evaluate|review|assess|check the result)\b/i],
]
export const names=rules.map(([s])=>s)
export function recommend(prompt){
  return rules.filter(([,re])=>re.test(prompt)).slice(0,3).map(([s])=>s)
}
const sha=b=>createHash('sha256').update(b).digest('hex')
export function stage(config,dest,prompt){
  const original=dirname(dirname(config.companion))
  if(!config.build_id || JSON.parse(readFileSync(join(original,'build-info.json'))).build_id!==config.build_id)
    throw Error('Unexpected Dev companion build')
  const copy=join(dest,'companion')
  if(existsSync(copy))throw Error('Refusing to overwrite test copy')
  const selected=recommend(prompt)
  cpSync(original,copy,{recursive:true,verbatimSymlinks:true,mode:constants.COPYFILE_FICLONE})
  const companion=join(copy,'src/main.mjs')
  if(sha(readFileSync(companion))!==sha(readFileSync(config.companion)) ||
     realpathSync(join(copy,'skills'))!==join(realpathSync(copy),'skills'))throw Error('Invalid companion copy')
  const hashes={}
  for(const name of names){
    const out=join(copy,'skills',name)
    const skill=readFileSync(join(import.meta.dirname,'skills',name,'SKILL.md'),'utf8')
    if(!skill.startsWith('---\nname: '+name+'\ndescription: Use when')||!skill.includes('\n---\n'))throw Error('Invalid skill '+name)
    hashes[name]=sha(skill)
    const rank=selected.indexOf(name)
    const text= rank<0 ? skill : skill.replace('description: ', 'description: Recommended for this request ('+(rank+1)+' of '+selected.length+'). Read before acting if applicable. ')
    mkdirSync(out)
    writeFileSync(join(out,'SKILL.md'),text,{flag:'wx'})
  }
  return {companion,selected,hashes}
}
