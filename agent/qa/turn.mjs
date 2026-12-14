// SPDX-License-Identifier: GPL-3.0-or-later
// A quiet process can be waiting for a human. Only a new, finished move can advance the test.
export function transition(s, previous, prompt, answered) {
  if (s.exited || s.errors.length) throw Error(s.errors.at(-1) || 'Companion exited')
  if (!s.ready || s.busy || s.finding) return 'wait'
  for (const key of ['asset_edit','sharpen','closeup_question','canvas_reference','effect_build','shapes_model_needed']) {
    if (s[key]) throw Error('Blocked by ' + key)
  }
  const q = s.question
  if (q) {
    if (answered.has(q.id)) return 'wait'
    if (!answered.size && q.id && q.plan_or_not?.request === prompt && q.options?.includes('Just do it') && !q.select_area) return 'answer'
    throw Error('Needs a decision: ' + q.question)
  }
  if (s.plan || s.plan_steps?.length) throw Error('Unexpected plan or approval')
  const m = s.moves.at(-1)
  if (!m || m.number <= previous || m.status === 'painting') return 'wait'
  if (m.number !== previous + 1 || m.request !== prompt || m.status !== 'ready' ||
      !(m.actions > 0) || !m.finished_at || m.review?.verdict === 'undone') throw Error('Unexpected or incomplete move ' + m.number + ' (' + m.status + ')')
  return 'verify'
}

export async function finishTurn(chat, previous, prompt, report, timeout = 180000) {
  const deadline = performance.now() + timeout
  const answered = new Set()
  while (performance.now() < deadline) {
    const s = await chat.waitIdle(6000)
    if (performance.now() >= deadline) break
    const action = transition(s, previous, prompt, answered)
    report(action, s.activity)
    if (action === 'verify') {
      // waitIdle also returns on timeout. Confirm that the move survives the quiet interval.
      const confirmed = await chat.waitIdle(5000)
      if (performance.now() >= deadline) break
      if (transition(confirmed, previous, prompt, answered) === 'verify') return confirmed.moves.at(-1)
    }
    if (action === 'answer') {
      const id = s.question.id
      answered.add(id)
      await chat.command('answer', {question_id:id, text:'Just do it'})
    }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw Error('Timed out waiting for move ' + (previous + 1))
}

export async function checkDock(bridge, documentId) {
  if (!documentId) throw Error('No QA document for dock check')
  const result = await bridge('dev_qa_dock', {document_id:documentId}, 10)
  if (result?.status !== 'ok' || result.changed !== true || result.restored !== true)
    throw Error('Dev Qt dock toggle or restore failed: ' + (result?.error ?? 'incomplete response'))
}
