// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// The reviewer's priorities under a creative direction (creative-direction D10): mandatory items first (locked
// requirements, constraints, the artist's latest explicit asks), then advisory dimensions with weights derived from the
// bands. Weights only order and emphasise the advisory part of the report: they never turn a failed mandatory item into a
// pass and never decide pass or fail. Reference fidelity is asked only for aspects at Adapt or above.
import { ASPECTS, ASPECT_LABELS, PRESETS, atLeast, bandsOf, type Direction, type Values, type Aspect } from './creative-direction.ts';

export const DIMENSIONS = ['artistic_intent', 'composition_geometry', 'brushwork_quality', 'visual_cohesion', 'creative_contribution', 'reference_fidelity'] as const;
export type Dimension = typeof DIMENSIONS[number];
type Weights = Record<Dimension, number>;

// Anchors: Creative studio is the brief's starting distribution; the two ends lean to fidelity and to contribution.
const FREE: Weights = { artistic_intent: 30, composition_geometry: 10, brushwork_quality: 20, visual_cohesion: 20, creative_contribution: 20, reference_fidelity: 0 };
const STUDIO: Weights = { artistic_intent: 30, composition_geometry: 20, brushwork_quality: 15, visual_cohesion: 15, creative_contribution: 15, reference_fidelity: 5 };
const FAITHFUL: Weights = { artistic_intent: 25, composition_geometry: 20, brushwork_quality: 10, visual_cohesion: 10, creative_contribution: 0, reference_fidelity: 35 };
const mean = (values: Values) => ASPECTS.reduce((sum, a) => sum + values[a], 0) / ASPECTS.length;
const anchor = (id: string) => mean(PRESETS.find(p => p.id === id)!.values);

/** Advisory weights (percent, summing to 100) for these values: interpolated between the anchors by the mean value. */
export function reviewWeights(values: Values): Weights {
  const m = mean(values), free = anchor('free'), studio = anchor('creative_studio'), faithful = anchor('faithful');
  const [from, to, t] = m <= studio ? [FREE, STUDIO, (m - free) / (studio - free)] : [STUDIO, FAITHFUL, (m - studio) / (faithful - studio)];
  const k = Math.min(1, Math.max(0, t));
  const raw = DIMENSIONS.map(d => from[d] + (to[d] - from[d]) * k);
  const rounded = raw.map(Math.round), drift = 100 - rounded.reduce((a, b) => a + b, 0);
  rounded[0] += drift;                                     // keep the sum at 100 on the first dimension
  return Object.fromEntries(DIMENSIONS.map((d, i) => [d, rounded[i]])) as Weights;
}

/** The aspects whose reference fidelity the reviewer may ask about: Adapt or above. */
export function fidelityAspects(values: Values): Aspect[] {
  const bands = bandsOf(values);
  return ASPECTS.filter(a => atLeast(bands[a], 'adapt'));
}

/** The review's creative-direction section, or undefined in a chat without one. */
export function reviewDirection(direction: Direction | null | undefined, { requirements = [], asks = [] }: { requirements?: readonly string[]; asks?: readonly string[] } = {}) {
  if (!direction) return undefined;
  const weights = reviewWeights(direction.values);
  return {
    mandatory: [...requirements, ...direction.constraints.map(c => `${c.description} (${c.enforcement})`), ...asks.slice(-3)].slice(0, 30),
    advisory_weights: weights,
    reference_fidelity_for: fidelityAspects(direction.values).map(a => ASPECT_LABELS[a].toLowerCase()),
    rule: 'Judge every mandatory item first: one that fails makes the review incomplete, whatever the advisory picture. Then report the advisory dimensions in order of weight, emphasising the heavier ones; weights never decide pass or fail. Ask reference fidelity only for the aspects listed in reference_fidelity_for; for the rest a difference from the reference is the artist’s choice, not a fault. Do not reward deviation for its own sake.',
  };
}
