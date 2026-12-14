// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Which visual-check findings undo a painting call (creative-direction D8). Each failure type is technical (a join,
// a duplicated band, a pasted flat block or ellipse, a protected or named feature covered) or artistic (mechanical
// stripes, a hard graphic look, texture over forms, an unnamed focal feature covered). A pasted rectangle or oval is a
// tool's damage, not a style: it stays technical under every direction (implementation note in design D8). Technical findings undo as
// before. Artistic ones undo only when the aspect that governs them is held (Closely preserve or Strict: Faithful
// reconstruction's brushwork is 90, and its flat blocks must still undo), or in a chat without a creative direction;
// otherwise they go to the painter and the panel as advice. No threshold changes here.
import { QUESTIONS } from './visual-checks.ts';
import { atLeast, type Aspect, type Bands } from './creative-direction.ts';

export type CheckKind = 'technical' | 'artistic';
type Typed = { type: string; feature?: string };

const KIND: Record<string, CheckKind> = {
  ...Object.fromEntries(Object.entries(QUESTIONS.pass.failures).map(([id, f]) => [id, (f as { kind?: CheckKind }).kind ?? 'technical'])),
  texture_over_forms: (QUESTIONS.move.texture_over_forms as { kind?: CheckKind }).kind ?? 'artistic',
  reference_flaw: 'artistic',
};
// The aspect an artistic finding is about: all of them are about how the paint is laid, except an unnamed feature covered.
const GOVERNS: Record<string, Aspect> = { stripes: 'brushwork', hard_graphic: 'brushwork',
  texture_over_forms: 'brushwork', covered_feature: 'detail' };

/** A finding's kind: a covered feature is technical when it is named (a protected or proposed area), else artistic. */
export function kindOf(finding: Typed): CheckKind {
  if (finding.type === 'covered_feature') return finding.feature ? 'technical' : 'artistic';
  return KIND[finding.type] ?? 'technical';
}

/** Whether a finding may undo the call under these bands (null: no creative direction, everything undoes as before). */
export function undoable(finding: Typed, bands: Bands | null | undefined): boolean {
  if (!bands || kindOf(finding) === 'technical') return true;
  if (finding.type === 'reference_flaw') return bands.detail !== 'strict';     // D16: a copied flaw is damage, unless detail is Strict
  const aspect = GOVERNS[finding.type];
  return !aspect || atLeast(bands[aspect], 'preserve');
}

/** The advice line for artistic findings kept under the direction. */
export function adviceNote(labels: string[], bands: Bands): string {
  return `Luna found ${labels.join(' and ')}; it is kept as advice: the creative direction leaves brushwork ${bands.brushwork} and detail ${bands.detail}, so only technical damage is undone. Judge whether it serves the painting; repaint it if it does not.`;
}
