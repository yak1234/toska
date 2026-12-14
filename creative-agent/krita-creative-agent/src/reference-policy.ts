// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// One answer to "what is this reference for, and must the painting reconstruct it?" (openspec creative-direction D3, D4).
// Before this module the same goal test ("a general or composition reference, not an asset or a part") was copied into
// reference-first.ts, goal-likeness.ts, goal-sharpen.ts and mass-map.ts, and every goal was a reconstruction target.
//
// Roles (brief §7) say what a reference is for; several may apply. A reference saved with only a `purpose` gets roles by
// a fixed table. The picture references (exact target, composition, starting image) are the ones placed over the whole
// canvas, measured and mass-mapped: the same set as the old goal test for every purpose that existed before, so a chat
// without a creative direction is unchanged (legacy snapshots, tests/creative-direction-legacy.test.mjs).
//
// Whether the painting reconstructs the reference (reference first, the folder's prescribed transfer route, the element-
// step refusals, reference_reconstruct routing) is `reconstructionDefault`: always as before for a chat without a
// direction; with one, only for a reference the artist marked exact target, or when the direction itself is faithful
// (palette, brushwork and detail all at least Closely preserve), as Faithful reconstruction is.
import { type Bands, type Direction, bandsOf, atLeast, rank, effective, type Target } from './creative-direction.ts';

export const ROLES = ['exact_target', 'composition', 'starting_image', 'character', 'pose', 'architecture', 'material', 'palette', 'lighting',
  'brushwork', 'inspiration', 'asset'] as const;
export type Role = typeof ROLES[number];
export const ROLE_LABELS: Readonly<Record<Role, string>> = {
  exact_target: 'Exact target', composition: 'Composition', starting_image: 'Starting image', character: 'Character', pose: 'Pose',
  architecture: 'Architecture', material: 'Material', palette: 'Palette', lighting: 'Lighting', brushwork: 'Brushwork', inspiration: 'Inspiration', asset: 'Asset',
};
/** The purposes the panel's chooser offers: the five older ones (their meaning unchanged) and one per new role. */
export const PURPOSES = ['general', 'composition', 'likeness', 'palette', 'material', 'exact_target', 'starting_image', 'pose', 'architecture', 'lighting', 'brushwork', 'inspiration'] as const;
export type Purpose = typeof PURPOSES[number];
const PICTURE: readonly Role[] = ['exact_target', 'composition', 'starting_image'];

export type PolicyReference = { id?: string; role?: string; purpose?: string; part_kind?: string; source?: string; roles?: readonly string[] };

/** A reference's roles: its own when it records valid ones, else by its purpose (D4). `legacy`: the chat has no creative
 * direction, where a general or composition reference keeps meaning "reconstruct this". */
export function rolesOf(reference: PolicyReference, { legacy = true }: { legacy?: boolean } = {}): Role[] {
  const own = (reference.roles ?? []).filter((r): r is Role => (ROLES as readonly string[]).includes(r));
  if (own.length) return [...new Set(own)];
  if (reference.role === 'asset') return ['asset'];
  // A project folder's goal image (saved with the composition purpose) is the picture the folder plan reconstructs.
  if (reference.source === 'folder' && reference.role === 'reference' && (reference.purpose ?? 'composition') === 'composition') return ['composition', 'exact_target'];
  const purpose = reference.purpose ?? 'general';
  switch (purpose) {
    case 'general': return ['exact_target'];                    // D4: today it is reconstructed, in every chat
    case 'composition': return legacy ? ['composition', 'exact_target'] : ['composition'];
    case 'likeness': return ['character'];
    case 'palette': case 'material': case 'exact_target': case 'starting_image': case 'pose': case 'architecture': case 'lighting':
    case 'brushwork': case 'inspiration': return [purpose];
    default: return [];
  }
}

/** A whole picture to place over the canvas, measure and mass-map: an attached reference (not an asset, a construction map
 * or a cut-out part) whose roles include exact target, composition or starting image. For the older purposes this is the
 * old goal test exactly (general and composition). */
export function isPictureReference(reference: PolicyReference): boolean {
  if ((reference.role ?? 'reference') !== 'reference' || reference.part_kind) return false;
  return rolesOf(reference, { legacy: false }).some(r => PICTURE.includes(r));      // general and composition: a picture either way
}

export type PolicyStudy = { references?: readonly PolicyReference[]; creative_direction?: Direction | null };

/** The direction's faithful case: palette, brushwork and detail all at least Closely preserve (Faithful reconstruction). */
export function faithfulDirection(bands: Bands): boolean {
  return atLeast(bands.palette, 'preserve') && atLeast(bands.brushwork, 'preserve') && atLeast(bands.detail, 'preserve');
}

/** Whether the painting's default is to reconstruct its picture reference (reference first, transfer routes, refusals). */
export function reconstructionDefault(study: PolicyStudy | null | undefined): boolean {
  const references = (study?.references ?? []).filter(isPictureReference);
  if (!references.length) return false;
  const direction = study?.creative_direction;
  if (!direction) return true;                                     // legacy: every goal is reconstructed, as before
  // Chosen by the artist (a role or the exact-target purpose): always reconstructed.
  if (references.some(r => (r.roles ?? []).includes('exact_target') || r.purpose === 'exact_target')) return true;
  const bands = bandsOf(direction.values);
  if (faithfulDirection(bands)) return true;
  // A plain reference (general purpose) is an exact target by default (D4), so the transfer lays its composition and
  // colours: that holds while the direction keeps the composition and at least adapts the palette (Faithful with a spin),
  // and yields when it frees either (Creative studio, Free interpretation).
  return references.some(r => rolesOf(r, { legacy: false }).includes('exact_target')) && atLeast(bands.composition, 'preserve') && atLeast(bands.palette, 'adapt');
}

/** What goal likeness compares for a move (D3). `full`: as today. `lightness`: L* only (palette free). `masses`: a coarser
 * L* grid (lighting free: masses count, light patterns do not). `measure`: never undoes (composition free). Legacy: full. */
export type LikenessChannels = { mode: 'full' | 'lightness' | 'masses' | 'measure'; reason?: string };
export function likenessChannels(bands: Bands | null | undefined): LikenessChannels {
  if (!bands) return { mode: 'full' };
  if (rank(bands.composition) <= 1) return { mode: 'measure', reason: 'composition is free' };
  if (rank(bands.lighting) <= 1) return { mode: 'masses', reason: 'lighting is free' };
  if (rank(bands.palette) <= 1) return { mode: 'lightness', reason: 'palette is free' };
  return { mode: 'full' };
}
/** The goal-brushwork and architecture-texture comparisons run only while brushwork or detail follows the reference. */
export function brushworkCompared(bands: Bands | null | undefined): boolean { return !bands || atLeast(bands.brushwork, 'adapt'); }
export function textureCompared(bands: Bands | null | undefined): boolean { return !bands || atLeast(bands.detail, 'adapt'); }

/** The bands a move works under: the element's (overrides inherited) when the move names one, else the global ones;
 * null for a chat without a direction. */
export function moveBands(direction: Direction | null | undefined, target?: Pick<Target, 'id'> & { kind?: Target['kind']; parents?: string[] } | null): Bands | null {
  return direction ? effective(direction, target ?? undefined) : null;
}

// Reference flaws are damage, not content (D16): every band but Strict detail leaves them out.
export const FLAW_GUIDANCE = 'REFERENCE FLAWS: the reference is a guide, not a thing to copy blemish by blemish. Leave out its flaws: compression blocks and banding, sensor noise, watermarks and text laid over it, AI-image glitches (melted or extra fingers, garbled lettering, smeared or repeated background), lens flaws (colour fringes, heavy vignetting) and blown-out or crushed areas. Paint what the scene would look like without them.';
export function flawGuidance(bands: Bands | null | undefined): string | null {
  if (!bands) return null;                                         // legacy: unchanged prompts
  return bands.detail === 'strict' ? null : FLAW_GUIDANCE;
}
