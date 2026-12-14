// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Geometry locks checked against the element registry (creative-direction 4.2): a position or scale constraint on an
// element is broken when a later operation registers that element somewhere else or at another size. Pure functions.
import { normalizeElementName } from './element-registry.ts';

type Box = readonly [number, number, number, number];     // left, top, width, height
type Lock = { kind: string; target: { id: string; name?: string }; description: string };

// Tolerances: the centre may move by 5% of the larger side of the earlier box; the area may change by 15%.
export const MOVE_TOLERANCE = 0.05, SCALE_TOLERANCE = 0.15;

/** The locks of these constraints that the element `name` moving from `before` to `after` breaks, as reasons. */
export function geometryViolations(constraints: readonly Lock[] | undefined, name: string, before: Box | null | undefined, after: Box | null | undefined): string[] {
  if (!before || !after) return [];
  const key = normalizeElementName(name);
  const locks = (constraints ?? []).filter(c => ['position', 'scale'].includes(c.kind)
    && [c.target.id, c.target.name ?? ''].some(n => n && normalizeElementName(n) === key));
  const reasons: string[] = [];
  for (const lock of locks) {
    if (lock.kind === 'position') {
      const dx = (after[0] + after[2] / 2) - (before[0] + before[2] / 2), dy = (after[1] + after[3] / 2) - (before[1] + before[3] / 2);
      if (Math.hypot(dx, dy) > MOVE_TOLERANCE * Math.max(before[2], before[3])) reasons.push(`${name} moved (${Math.round(dx)}, ${Math.round(dy)} px), but its position is locked: ${lock.description}`);
    } else {
      const ratio = (after[2] * after[3]) / Math.max(1, before[2] * before[3]);
      if (Math.abs(ratio - 1) > SCALE_TOLERANCE) reasons.push(`${name} changed size (×${ratio.toFixed(2)} area), but its scale is locked: ${lock.description}`);
    }
  }
  return reasons;
}
