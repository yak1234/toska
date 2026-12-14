// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The judge between SAM's candidate masks (choose-mask.ts), with a fake decision client: one outlined picture and one
// question a candidate, the best yes wins, anything else is no opinion. Nothing is written to disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseMask, type MaskCandidate } from '../src/choose-mask.ts';
import type { Decider } from '../src/find-it-locate.ts';

const view = { width: 32, height: 24, data: new Uint8Array(32 * 24 * 4).fill(120) };
const candidate = (index: number, score: number, w: number): MaskCandidate => ({ index, score, bounds: [0, 0, w, 10], mask: new Uint8Array(w * 10).fill(255) });
const candidates = [candidate(0, 0.95, 32), candidate(1, 0.82, 16), candidate(2, 0.6, 8)];
const answering = (noul: (number | null)[], seen: { request?: Parameters<Decider['decide']>[0] } = {}): Decider => ({
  async decide(request) {
    seen.request = request;
    return { answers: Object.fromEntries(noul.flatMap((value, n) => value === null ? [] : [['candidate_' + n, { type: 'noul', noul: value }]])), model: 'fake' };
  } });

test('each candidate is shown outlined with its own question, and the best yes is the pick', async () => {
  const seen: { request?: Parameters<Decider['decide']>[0] } = {};
  const index = await chooseMask(answering([0.2, 0.9, 0.6], seen), { part: 'The cloak.', view, candidates });
  assert.equal(index, 1);
  const { request } = seen;
  assert.equal(request?.purpose, 'choose-mask');
  assert.equal(Object.keys(request!.questions).length, 3);
  assert.equal(request!.parts.filter(p => typeof p === 'object').length, 3, 'one picture a candidate');
  assert.match(JSON.stringify(request!.questions), /The cloak/);
});

test('the pick is the candidate\'s own index, not its place among those shown', async () => {
  assert.equal(await chooseMask(answering([0.1, 0.8]), { part: 'x', view, candidates: [candidate(0, 0.9, 32), candidate(2, 0.5, 8)] }), 2);
});

test('no clear yes, no answers, a failing client, or fewer than two candidates: null', async () => {
  assert.equal(await chooseMask(answering([0.1, 0.3, 0.49]), { part: 'x', view, candidates }), null);
  assert.equal(await chooseMask(answering([null, null, null]), { part: 'x', view, candidates }), null);
  assert.equal(await chooseMask({ async decide() { return { fallback: 'not_connected' }; } }, { part: 'x', view, candidates }), null);
  assert.equal(await chooseMask({ async decide() { throw new Error('down'); } }, { part: 'x', view, candidates }), null);
  assert.equal(await chooseMask(answering([0.9]), { part: 'x', view, candidates: candidates.slice(0, 1) }), null);
});

test('a tie goes to the better-scored candidate (listed first)', async () => {
  assert.equal(await chooseMask(answering([0.8, 0.8, 0.8]), { part: 'x', view, candidates }), 0);
});

test('an abort of the caller\'s signal is thrown, any other failure is null', async () => {
  const controller = new AbortController();
  const decider: Decider = { async decide() { controller.abort(); throw new Error('aborted'); } };
  await assert.rejects(chooseMask(decider, { part: 'x', view, candidates, signal: controller.signal }));
  assert.equal(await chooseMask({ async decide() { throw new Error('down'); } }, { part: 'x', view, candidates, signal: new AbortController().signal }), null);
});
