// SPDX-License-Identifier: GPL-3.0-or-later
import { folderPlanSteps } from './plan-stages.ts';

/** Opt in explicitly. Spatial scope alone never asks for this template. */
export function requestsStudy(text: string): boolean {
  const said = text.trim().toLowerCase().replaceAll('’', "'").replace(/\bnot (?:in )?(?:a )?(?:single|one) (?:move|pass)\b/g, '');
  if (/\b(?:one|single)[ -](?:move|pass)|\b(?:only|except|selection|mask|skip|omit|exclude|without|no|don't|not)\b/.test(said)) return false;
  const command = /^(?:please )?(?:(?:paint|make|create|start|plan|use|do) )?(?:(?:this|the|a|an|it) )?(?:(?:whole |entire )?(?:painting|image|reference|picture|canvas|scene) )?(?:in )?(?:five|5|multi)[ -]stages?\b/;
  const match = command.exec(said);
  if (!match) return false;
  const rest = said.slice(match[0].length).trim();
  return !rest || /^(?:[.,!]|(?:study|painting|plan|with|using|and|from)\b)/.test(rest);
}

export function studySteps() {
  const [ground] = folderPlanSteps(['underpainting'], []);
  return [ground, ...[
    ['Shapes and edges', 'Vary edge hardness with depth. Clarify overlapping silhouettes and preserve the composition.'],
    ['Material brushwork', 'Vary brush scale and direction for each material. Break up repetitive marks without losing forms.'],
    ['Lighting and atmosphere', 'Unify light, shadows and atmospheric depth while respecting the requested palette.'],
    ['Final review', 'Compare the full canvas with the artist’s intent and inspect important small details at native scale. Resolve the weakest passage.'],
  ].map(([title, done_when]) => ({title, done_when, scope:'whole composition', kind:'whole' as const}))];
}

/** Only whole-image requests. Edits to a specific area keep the ordinary move route. */
export function requestsReferencePainting(text:string):boolean {
  return /^(?:please )?(?:paint|(?:make|create) a painting (?:of|from)) (?:from )?(?:(?:this|that|the|my|our) )?(?:whole |entire |attached |supplied )?(?:reference(?: image)?|image|picture|scene|this|it)(?: from scratch)?[.!]*$/i.test(text.trim());
}
