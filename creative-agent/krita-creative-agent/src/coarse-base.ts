// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The coarse base of a local crop (unified asset painting, 2026-12-09): the Hybrid Crisp pass paints a local AI edit as a
// quick coarse base from its picture, then a local fine Finish and accents bring the detail. The base only has to cover the
// crop, so its budget follows the crop's area at COARSE_BASE_STROKES_PER_MP (one stroke per 200 canvas px², about 14 px
// between dabs), never under COARSE_BASE_MIN (a small part still gets an even ground) nor over COARSE_BASE_MAX (a large
// part stays fast: the Finish refines it): 3 MP and less the floor, 5 MP and more the ceiling.
// Strict TypeScript so local-asset-edit.ts can use it; reference-tool.mjs re-exports it.
export const COARSE_BASE_MIN = 15000;
export const COARSE_BASE_MAX = 25000;
export const COARSE_BASE_STROKES_PER_MP = 5000;
export const coarseBaseBudget = ([, , w, h]: readonly number[]): number =>
  Math.min(COARSE_BASE_MAX, Math.max(COARSE_BASE_MIN, Math.round(Math.max(0, w ?? 0) * Math.max(0, h ?? 0) / 1e6 * COARSE_BASE_STROKES_PER_MP)));
