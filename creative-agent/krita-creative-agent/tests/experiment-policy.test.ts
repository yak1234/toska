// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Experiments (experiment-policy.ts, creative-direction D9): budget, passes, deferral, checkpoint verdict, refinement
// and the repeated-failure stall. Pure functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startExperiment, countCall, addPasses, deferred, checkpointVerdict, refine, failedObjective, budgetSpent, type Experiment } from '../src/experiment-policy.ts';

const start = (extra = {}) => startExperiment({ objective: 'Recolour the sky to dusk', criteria: ['The sky reads as warm dusk'], budget_calls: 3, ...extra },
  { now: 0, move: 2, image_path: 'before.png', known_pass_ids: ['p0'] }) as Experiment;

test('an experiment needs an objective and criteria; budgets are capped', () => {
  assert.match(startExperiment({ objective: '', criteria: ['x'] }, { now: 0, move: null, image_path: null, known_pass_ids: [] }) as string, /objective/);
  assert.match(startExperiment({ objective: 'x', criteria: [] }, { now: 0, move: null, image_path: null, known_pass_ids: [] }) as string, /criteria/);
  const e = start({ budget_calls: 99, budget_seconds: 99999 });
  assert.deepEqual(e.budget, { calls: 12, seconds: 1200 });
  assert.equal(start({ budget_calls: undefined }).budget.calls, 5);
});

test('calls count toward the budget, time too, and passes since the checkpoint are collected once', () => {
  let e = start();
  e = countCall(e, 1000); e = countCall(e, 2000);
  assert.equal(e.status, 'running');
  e = countCall(e, 3000);
  assert.equal(e.status, 'due');
  assert.ok(budgetSpent(start(), 301_000), 'five minutes by default');
  e = addPasses(e, [{ id: 'p0' }, { id: 'p1', title: 'Sky' }, { id: 'p1' }, { id: 'p2' }]);
  assert.deepEqual(e.passes.map(p => p.id), ['p1', 'p2']);
});

test('artistic findings wait while it runs; technical ones never do', () => {
  const e = start();
  assert.ok(deferred(e, 'artistic')); assert.ok(!deferred(e, 'technical'));
  assert.ok(!deferred({ ...e, status: 'kept' }, 'artistic')); assert.ok(!deferred(null, 'artistic'));
});

test('the checkpoint keeps a clear gain, reverts a loss, refines once in between, and keeps when unanswered', () => {
  const e = start(), noul = (n: number) => ({ better: { type: 'noul' as const, noul: n } });
  assert.equal(checkpointVerdict(e, noul(0.9)).recommendation, 'keep');
  assert.equal(checkpointVerdict(e, noul(0.1)).recommendation, 'revert');
  assert.equal(checkpointVerdict(e, noul(0.5)).recommendation, 'refine');
  const again = refine(e, 5000);
  assert.equal(again.refined, 1); assert.equal(again.status, 'running'); assert.deepEqual(again.budget, { calls: 2, seconds: 150 });
  assert.equal(checkpointVerdict(again, noul(0.5)).recommendation, 'revert', 'a second unclear checkpoint reverts');
  assert.deepEqual(checkpointVerdict(e, null), { better: null, recommendation: 'keep' });
});

test('two reverted experiments with the same objective are a stall', () => {
  const history = [{ objective: 'Recolour the sky to dusk', status: 'reverted' as const }, { objective: 'recolour the sky to dusk ', status: 'reverted' as const }, { objective: 'Other', status: 'reverted' as const }];
  assert.equal(failedObjective(history, 'Recolour the sky to dusk'), 2);
  assert.equal(failedObjective(undefined, 'x'), 0);
});
