// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Experiments (creative-direction D9): a bounded, reversible try at an objective, annotated on the move. While it runs,
// technical checks and protection act as normal; artistic findings and goal-likeness undo wait for its checkpoint. The
// checkpoint (forced when the budget is spent) compares before and now against its criteria and recommends keep, refine
// or revert; reverting rejects its passes through the pass history. Pure functions: the studio owns the state.
import type { Questions, Answers } from './decisions/types.ts';

export type Budget = { calls: number; seconds: number };
export type ExperimentPass = { id: string; title?: string; layer_id?: string };
export type Verdict = 'keep' | 'refine' | 'revert';
export type Experiment = {
  objective: string; criteria: string[]; expected: string; area: string | null; budget: Budget;
  started_at: number; calls: number; move: number | null;
  checkpoint: { image_path: string | null; known_pass_ids: string[] };
  passes: ExperimentPass[];
  status: 'running' | 'due' | 'decided' | 'kept' | 'reverted';
  refined: number;                         // how many times a checkpoint extended it (once at most)
  recommendation?: Verdict; better?: number | null;
};
export type ExperimentArgs = { objective: string; criteria: string[]; expected?: string; area?: string; budget_calls?: number; budget_seconds?: number };

export const DEFAULT_BUDGET: Budget = { calls: 5, seconds: 300 };
export const MAX_BUDGET: Budget = { calls: 12, seconds: 1200 };
const KEEP = 0.7, REVERT = 0.35;           // Luna's "better against the criteria"; between them one refinement is allowed

const clip = (value: unknown, max: number) => String(value ?? '').trim().slice(0, max);

/** A new experiment from the painter's arguments, or an error message. */
export function startExperiment(args: ExperimentArgs, { now, move, image_path, known_pass_ids }:
  { now: number; move: number | null; image_path: string | null; known_pass_ids: readonly string[] }): Experiment | string {
  const objective = clip(args.objective, 300);
  const criteria = (Array.isArray(args.criteria) ? args.criteria : []).map(c => clip(c, 300)).filter(Boolean).slice(0, 4);
  if (!objective) return 'Give the experiment an objective.';
  if (!criteria.length) return 'Give 1 to 4 criteria: what the canvas shows when the experiment worked.';
  const whole = (v: unknown, fallback: number, max: number) => Number.isInteger(v) && (v as number) > 0 ? Math.min(v as number, max) : fallback;
  return { objective, criteria, expected: clip(args.expected, 300), area: clip(args.area, 200) || null,
    budget: { calls: whole(args.budget_calls, DEFAULT_BUDGET.calls, MAX_BUDGET.calls), seconds: whole(args.budget_seconds, DEFAULT_BUDGET.seconds, MAX_BUDGET.seconds) },
    started_at: now, calls: 0, move, checkpoint: { image_path, known_pass_ids: [...known_pass_ids] }, passes: [], status: 'running', refined: 0 };
}

/** Whether the budget is spent: calls made, or time since it started. */
export function budgetSpent(experiment: Experiment, now: number): boolean {
  return experiment.calls >= experiment.budget.calls || now - experiment.started_at >= experiment.budget.seconds * 1000;
}

/** One painting call made inside the experiment; it becomes due when the budget is spent. */
export function countCall(experiment: Experiment, now: number): Experiment {
  const next = { ...experiment, calls: experiment.calls + 1 };
  return budgetSpent(next, now) && next.status === 'running' ? { ...next, status: 'due' } : next;
}

/** Passes painted since the checkpoint, added once each. */
export function addPasses(experiment: Experiment, passes: readonly ExperimentPass[]): Experiment {
  const seen = new Set([...experiment.checkpoint.known_pass_ids, ...experiment.passes.map(p => p.id)]);
  const fresh = passes.filter(p => p?.id && !seen.has(p.id) && !!seen.add(p.id)).map(({ id, title, layer_id }) => ({ id, ...(title ? { title } : {}), ...(layer_id ? { layer_id } : {}) }));
  return fresh.length ? { ...experiment, passes: [...experiment.passes, ...fresh] } : experiment;
}

/** Whether a review finding of this kind waits for the checkpoint: artistic ones while the experiment runs. */
export function deferred(experiment: Experiment | null | undefined, kind: 'technical' | 'artistic'): boolean {
  return !!experiment && (experiment.status === 'running' || experiment.status === 'due') && kind === 'artistic';
}

/** The checkpoint question: is NOW better than BEFORE at the criteria? */
export function checkpointQuestions(experiment: Experiment): Questions {
  return { better: { type: 'noul', instructions: `An experiment tried: ${experiment.objective}. Does NOW meet these criteria better than BEFORE, without harming the rest of the painting? ${experiment.criteria.map((c, i) => `(${i + 1}) ${c}`).join(' ')}`,
    criteria: { true: 'NOW meets the criteria better and the painting is not harmed.', false: 'NOW is no better at the criteria, or the painting is harmed.' } } };
}

/** The probability that NOW is better (null: no answer), and the recommendation it gives. A refinement only once. */
export function checkpointVerdict(experiment: Experiment, answers: Answers | null | undefined): { better: number | null; recommendation: Verdict } {
  const a = answers?.better;
  const better = a?.type === 'noul' && Number.isFinite(a.noul) && a.noul >= 0 && a.noul <= 1 ? a.noul : null;
  if (better === null) return { better, recommendation: 'keep' };     // no answer: the canvas stays as painted, nothing is undone blind
  if (better >= KEEP) return { better, recommendation: 'keep' };
  if (better < REVERT || experiment.refined >= 1) return { better, recommendation: 'revert' };
  return { better, recommendation: 'refine' };
}

/** A refinement: a fresh half budget from now, same objective and checkpoint. */
export function refine(experiment: Experiment, now: number): Experiment {
  return { ...experiment, status: 'running', refined: experiment.refined + 1, started_at: now, calls: 0,
    budget: { calls: Math.max(1, Math.ceil(experiment.budget.calls / 2)), seconds: Math.max(30, Math.ceil(experiment.budget.seconds / 2)) } };
}

/** How many experiments with this objective were reverted: two count as a stall (D9). */
export function failedObjective(history: readonly Pick<Experiment, 'objective' | 'status'>[] | undefined, objective: string): number {
  const key = objective.trim().toLowerCase();
  return (history ?? []).filter(e => e.status === 'reverted' && e.objective.trim().toLowerCase() === key).length;
}
