// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Where a painting call's marks come from (creative-direction D13): a transfer of reference or generated pixels, a brush
// made from the reference's material, a brush made without one, strokes the painter authored, or a filter. Reports show
// it per move; nothing gates on a share. Derived from the tool and its arguments only.

export const PROVENANCES = ['transfer', 'reference_derived_brush', 'authored', 'generated_brush', 'filter'] as const;
export type Provenance = typeof PROVENANCES[number];

const TRANSFER = new Set(['paint_from_reference', 'continue_reference_painting', 'paint_reference_edges', 'paint_reference_surface',
  'paint_finish', 'refine_to_goal', 'paint_accents', 'repaint_from_asset', 'paint_with_asset']);
const FILTER = new Set(['apply_filter', 'adjust_layer', 'apply_effect', 'paint_effect', 'relight_region', 'krita_action']);
const AUTHORED = new Set(['paint_pass', 'paint_contours', 'painting_toolbox', 'fill_region', 'bucket_fill', 'krita_gradient', 'enclose_and_fill',
  'smart_patch', 'colorize_flats', 'paint_snow', 'texture_architecture', 'letter', 'create_layer']);
const BRUSH = new Set(['make_brush', 'paint_recipe', 'repaint_surface', 'stamp_material']);

type Args = Record<string, unknown> | null | undefined;
const fromReference = (args: Args) => !!args && (typeof args.reference_id === 'string' || (typeof args.reference === 'object' && args.reference !== null) || typeof args.crop === 'object' && args.crop !== null);

/** The provenances of one tool call, in the order first met; a paint_batch gives its actions'. Empty for a call that paints nothing. */
export function provenanceOf(tool: string, args?: Args): Provenance[] {
  if (tool === 'paint_batch') {
    const actions = Array.isArray(args?.actions) ? args.actions as { tool?: unknown; args?: Args }[] : [];
    return [...new Set(actions.flatMap(a => typeof a?.tool === 'string' ? provenanceOf(a.tool, a.args ?? null) : []))];
  }
  if (TRANSFER.has(tool)) return ['transfer'];
  if (FILTER.has(tool)) return ['filter'];
  if (BRUSH.has(tool)) return [fromReference(args) ? 'reference_derived_brush' : tool === 'make_brush' ? 'generated_brush' : 'authored'];
  if (AUTHORED.has(tool)) return ['authored'];
  return [];
}

/** Counts per provenance, for a report line ("authored 6, transfer 2"). */
export function provenanceLine(counts: Partial<Record<Provenance, number>> | null | undefined): string {
  return PROVENANCES.filter(p => (counts?.[p] ?? 0) > 0).map(p => `${p.replace(/_/g, ' ')} ${counts![p]}`).join(', ');
}
