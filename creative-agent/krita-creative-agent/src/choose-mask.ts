// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Which of the shapes model's candidate masks is the named part (task 2 of unified asset painting). SAM 2.1 gives three
// masks for one box (the whole figure, its clothing, a piece) and its own score only says how sure it is of the outline,
// not which one is "the cloak". The decision model is shown each candidate outlined on the painting (as area-check.ts
// shows one area) and asked whether it is the part; the best yes wins, and none above SURE is no opinion (null), so the
// caller keeps the best-scored candidate. Throws only when the caller's signal is aborted; a model that does not
// answer, or errors, is no opinion. No .mjs imports.
import { encodeRgb } from './shapes/png.ts';
import { reduceRgba } from './bounded-image.ts';
import { outlinedPicture, CHECK_PIXELS, SURE } from './area-check.ts';
import type { Decider, Rgba } from './find-it-locate.ts';

export type MaskCandidate = { index: number; score: number; bounds: [number, number, number, number]; mask: Uint8Array };

/** The `index` of the candidate that is the part, or null (no model answer, none a clear yes, fewer than two candidates). */
export async function chooseMask(decider: Decider, { part, view, candidates, signal }:
  { part: string; view: Rgba; candidates: MaskCandidate[]; signal?: AbortSignal }): Promise<number | null> {
  if (candidates.length < 2) return null;
  const name = part.trim().replace(/[.?!]+$/, ''), shown = reduceRgba(view, CHECK_PIXELS);
  const parts: unknown[] = [`Candidate outlines of one thing in a painting, each drawn in magenta on its own copy of the painting (everything outside it darkened). The thing wanted is "${name}".`];
  const questions: Record<string, unknown> = {};
  for (const [n, candidate] of candidates.entries()) {
    const png = encodeRgb(outlinedPicture(shown, [view.width, view.height], { bounds: candidate.bounds, data: candidate.mask }));
    parts.push(`CANDIDATE ${n + 1}:`, { data: png.toString('base64'), mimeType: 'image/png' });
    questions['candidate_' + n] = { type: 'noul', instructions: `Is the region inside the magenta outline of CANDIDATE ${n + 1} exactly ${name}, all of it and nothing else?` };
  }
  let result: Awaited<ReturnType<Decider['decide']>>;
  try { result = await decider.decide({ purpose: 'choose-mask', signal, parts, questions }); }
  catch (error) { if (signal?.aborted) throw error; return null; }
  if (!result?.answers) return null;
  let best: { index: number; noul: number } | null = null;
  for (const [n, candidate] of candidates.entries()) {
    const given = result.answers['candidate_' + n];
    if (given?.type !== 'noul' || typeof given.noul !== 'number' || !Number.isFinite(given.noul)) continue;
    if (given.noul >= SURE && (!best || given.noul > best.noul)) best = { index: candidate.index, noul: given.noul };   // a tie keeps the better-scored
  }
  return best?.index ?? null;
}
