import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const source = readFileSync(new URL('../../src/tools.mjs',import.meta.url),'utf8')
const contour = readFileSync(new URL('../../src/contour-tool.mjs',import.meta.url),'utf8')
const native = new Set(Array.from((source+contour).matchAll(/(?:tool\(|name: ?)'([a-z_]+)'/g), m=>m[1]))
for (const [name, trigger, required] of [
  ['composition-planning', /composition|layout/i, ['observe_canvas','paint_batch','paint_contours']],
  ['visual-critique', /critique|feedback/i, ['observe_canvas','sample_canvas_colors']],
  ['painting-recovery', /fail|undo|undid|partial/i, ['observe_canvas','paint_pass','select']]
]) {
  test(name+' is discoverable and references available native tools',()=>{
    const file = new URL('skills/'+name+'/SKILL.md',import.meta.url)
    assert.ok(existsSync(file), 'Missing '+name)
    const doc=readFileSync(file,'utf8')
    const header=doc.match(/^---\nname: ([a-z-]+)\ndescription: Use when ([^\n]{1,490})\n---\n/)
    assert.ok(header)
    assert.equal(header[1],name)
    assert.match(header[2],trigger)
    assert.ok(doc.trim().split(/\s+/).length<=300)
    const tools=Array.from(doc.matchAll(/`([a-z_]+)`/g), m=>m[1])
    for(const tool of required) assert.ok(tools.includes(tool), 'Missing '+tool)
    for(const tool of tools) assert.ok(native.has(tool), 'Unknown tool '+tool)
    if(name==='visual-critique') assert.ok(tools.every(t=>required.includes(t)), 'Keep critique read-only')
  })
}
