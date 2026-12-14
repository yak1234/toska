// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test'
import assert from 'node:assert/strict'
import { transition, finishTurn } from './turn.mjs'

const prompt = 'Add blue'
const move = {number:2, request:prompt, status:'ready', actions:1, finished_at:'now'}
const ok = {ready:true, moves:[move], errors:[]}
const question = {id:'q', plan_or_not:{request:prompt}, options:['Just do it']}
const decide = patch => transition({...ok,...patch},1,prompt,new Set())

test('only the requested finished move advances', () => {
  assert.equal(decide({}), 'verify')
  for (const patch of [{busy:true},{finding:'arm'},{ready:false},{moves:[]},{moves:[{...move,number:1}]}])
    assert.equal(decide(patch),'wait')
  for (const patch of [{request:'old'}, {actions:0}, {status:'empty'}, {number:3}, {review:{verdict:'undone'}}])
    assert.throws(()=>decide({moves:[{...move,...patch}]}))
})
test('errors and unresolved cards take precedence over a painted move', () => {
  for (const key of ['plan','sharpen','closeup_question','asset_edit','canvas_reference','effect_build','shapes_model_needed','exited'])
    assert.throws(()=>decide({[key]:true}))
  assert.throws(()=>decide({errors:['timeout']}))
  assert.throws(()=>decide({question:{...question,select_area:{}}}))
  assert.throws(()=>decide({question:{...question,plan_or_not:{request:'another turn'}}}))
})
test('answer exactly one matching plan question, even when the card repeats', async () => {
  const states = [{...ok,question},{...ok,question},ok,ok]
  const calls = []
  const chat = {waitIdle:async()=>states.shift(),command:async(...args)=>calls.push(args)}
  assert.equal(await finishTurn(chat,1,prompt,()=>{}),move)
  assert.deepEqual(calls,[['answer',{question_id:'q',text:'Just do it'}]])
})
test('expired wait fails without submitting a prompt', async () => {
  await assert.rejects(finishTurn({},1,prompt,()=>{},0),/Timed out/)
})

test('a late selection prevents the next prompt', async () => {
  const states = [ok,{...ok,question:{id:'pick',select_area:{},question:'Is this the crowd?'}}]
  await assert.rejects(finishTurn({waitIdle:async()=>states.shift()},1,prompt,()=>{}),/Needs a decision/)
})

test('the real dock must change and restore for the exact QA document', async () => {
  const {checkDock} = await import('./turn.mjs')
  await checkDock(async (action, params) => {
    assert.equal(action, 'dev_qa_dock')
    assert.deepEqual(params, {document_id:'my-qa-id'})
    return {status:'ok',changed:true,restored:true}
  }, 'my-qa-id')
  for (const reply of [{status:'ok',changed:true}, {status:'ok',restored:true}, {error:'refused'}])
    await assert.rejects(checkDock(async () => reply, 'my-qa-id'), /dock/)
})
