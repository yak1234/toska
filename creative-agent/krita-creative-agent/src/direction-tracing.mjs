// Snapshot only policy fields. Never serialize a study, history, lock description or reference path.
import { ASPECTS, allPresets, effectiveValues, matchesPreset } from './creative-direction.ts';
import { undoable } from './check-policy.ts';
import { likenessChannels, reconstructionDefault, rolesOf, moveBands } from './reference-policy.ts';

function targetOf(move) {
  const id = move?.element ?? move?.direction_target;
  return id ? {id:String(id)} : null;
}

export function activeBands(study, goal, move) {
  const bands = moveBands(study?.creative_direction, targetOf(move));
  if (bands) for (const aspect of goal?.open_aspects ?? [])
    if (['adapt','preserve','strict'].includes(bands[aspect])) bands[aspect] = 'reinterpret';
  return bands;
}

export function directionSnapshot(study, goal, move, settings, lunaMode, presets) {
  const d = study?.creative_direction;
  const bands = activeBands(study,goal,move);
  const channels = likenessChannels(bands).mode;
  const reasons = [];
  if (settings?.reference_first === false) reasons.push('reference_colours_off');
  if (['running','due'].includes(goal?.experiment?.status)) reasons.push('experiment');
  if (move?.departure_unclassified && !move.departure) reasons.push('unclassified');
  if (channels === 'measure') reasons.push('free_composition');
  return {
    preset:d?.preset ?? null, revision:d?.revision ?? null, custom:d ? !matchesPreset(d,presets ? allPresets(presets) : undefined) : null,
    values:d ? {...d.values} : null, target_values:d ? effectiveValues(d,targetOf(move)) : null,
    bands, artistic_undo_eligible:Object.fromEntries(['stripes','hard_graphic','texture_over_forms','covered_feature'].map(type=>[type,undoable({type},bands)])),
    open_aspects:ASPECTS.filter(a=>goal?.open_aspects?.includes(a)),
    reference_roles:(study?.references ?? []).slice(0,32).map(r=>rolesOf(r,{legacy:!d})),
    reconstruction_default:reconstructionDefault(study), reference_first:settings?.reference_first !== false,
    likeness_channels:channels, likeness_policy:reasons.length ? 'measure' : 'protect_if_applicable',
    measure_reasons:reasons, departure:!!move?.departure, luna_mode:lunaMode,
    move:move?.number ?? null, goal_revision:goal?.revision ?? null,
  };
}
