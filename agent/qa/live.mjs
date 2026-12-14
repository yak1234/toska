// SPDX-License-Identifier: GPL-3.0-or-later
import { TestCompanion, httpBridge } from '../../creative-agent/krita-creative-agent/src/test-companion.ts'
import { checkDock, finishTurn, transition } from './turn.mjs'
import { readFileSync, mkdirSync, copyFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { randomInt } from 'node:crypto'
import { execFileSync } from 'node:child_process'

process.umask(0o077)
const out = resolve(process.argv[2])
const profile = join(homedir(), 'Library/Application Support/ToskaDev')
const config = JSON.parse(readFileSync(join(profile, 'creative-agent-config.json')))
if (config.bridge_url !== 'http://127.0.0.1:5680' || config.data_dir !== join(profile,'creative-agent/data') ||
    config.project_root !== join(profile,'paintings')) throw Error('Unexpected Dev profile')
const bridge = httpBridge(config.bridge_url)
const health = await bridge('health')
if (health.settings_folder !== 'ToskaDev' || health.bridge_port !== 5680) throw Error('Wrong bridge')
const stamp = new Date().toISOString().slice(0,16).replace(/[-:T]/g, '')
const folder = join(config.project_root,'benchmark-runs',stamp+'-tool-choice','qa-'+randomInt(100000000))
const chat = new TestCompanion({...config, project_root:out},folder,{bridge})
const actions = [
  'Paint one solid bright blue circle about 80 pixels across, centred at (380, 100) on this 512 x 384 test canvas. Use a new paint layer. Leave the rest unchanged. Do this now in one move without a plan or AI images.',
  'Add one solid bright green circle about 80 pixels across at (380, 284) in the lower right. Leave the blue circle and everything else untouched. Do this now in one move without a plan or AI images.'
]
let last
function report(action, message) {
  const line = action + ' ' + (message || '')
  if (line !== last) console.log(new Date().toISOString(), line)
  last = line
}
const name='Toska QA.png'
const baseline = await bridge('creative',{operation:'context',params:{}})
if (baseline.error || !Array.isArray(baseline.documents)) throw Error('Cannot verify initial Dev documents')
const ids = ctx => ctx.documents.map(d=>d.document_id).sort().join(',')
mkdirSync(folder,{recursive:true})
try {
  report('start', name + ' in ' + folder)
  await chat.start({painting:name, name:'Toska QA', provider:'openai-codex',model:'gpt-6-astra',luna:'off',prompt:actions[0]})
  for (const [index, prompt] of actions.entries()) {
    if (index) {
      if (transition(chat.state(), index-1, actions[index-1], new Set()) !== 'verify')
        throw Error('Previous move no longer ready')
      chat.prompt(prompt)
    }
    const move = await finishTurn(chat,index,prompt,report)
    const ctx = await bridge('creative',{operation:'context',params:{}})
    const docs = ctx.documents.filter(d=>d.filename?.startsWith(folder+sep) && d.filename.endsWith('.kra'))
    if (docs.length !== 1 || !existsSync(docs[0].filename)) throw Error('Missing saved test painting')
    if (index === 0 && process.argv[4] === '--native-dock') {
      await checkDock(bridge, docs[0].document_id)
      report('verified', 'Live Qt dock toggled and restored')
    }
    const step = String(index+1)
    copyFileSync(docs[0].filename,join(out,step+'.kra'))
    writeFileSync(join(out,step+'.json'),JSON.stringify(move,null,2))
    execFileSync(process.argv[3],[join(import.meta.dirname,'canvas.py'),out,step],{stdio:'inherit'})
    report('verified', step)
  }
} finally {
  report('cleanup',(await chat.end()).krita)
  const after = await bridge('creative',{operation:'context',params:{}})
  if (ids(after)!==ids(baseline)) throw Error('Unexpected documents after cleanup')
}
