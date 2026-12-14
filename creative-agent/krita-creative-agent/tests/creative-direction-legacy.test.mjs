// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Legacy snapshots (openspec creative-direction design §4.1, task 1.6): a chat with no creative direction must give the
// same answers after the change as before it. Recorded before any phase 2 change, from the code as it was then: which
// references count as the goal, the reference-first texts, the likeness exemptions and departure phrases, the goal
// mapping, mass maps, element-step refusals, routing state and the folder move instructions. The expected values live in
// fixtures/creative-direction-legacy.json; UPDATE_LEGACY_SNAPSHOT=1 rewrites it (only ever before phase 2, never to make a
// later change pass). Nothing else is written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasGoalReference, fillNudge, massGuidance, referenceFirstContext } from '../src/reference-first.ts';
import { exemption, departureRequested, returnToReference, goalMapping } from '../src/goal-likeness.ts';
import { pictureGoal, folderGoal } from '../src/goal-sharpen.ts';
import { wantsMassMap, massContext } from '../src/mass-map.ts';
import { elementStepRefusal } from '../src/element-step-rules.ts';
import { routingState } from '../src/routing.mjs';
import { StudioRuntime } from '../src/studio.mjs';

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'creative-direction-legacy.json');

const REFERENCES = [];
for (const role of [undefined, 'reference', 'asset', 'goal', 'underpainting', 'element'])
  for (const purpose of [undefined, 'general', 'composition', 'likeness', 'palette', 'material', 'fitted'])
    for (const part_kind of [undefined, 'part'])
      REFERENCES.push({ id: `r-${role ?? '_'}-${purpose ?? '_'}-${part_kind ?? '_'}`, path: '/x.png', width: 800, height: 600, ...(role ? { role } : {}), ...(purpose ? { purpose } : {}), ...(part_kind ? { part_kind } : {}) });

// The brief's seven follow-up prompts (§20), plus the phrases the departure reader knows.
const MESSAGES = [
  'Make the snow heavier and the light colder.', 'Move the couple on the left closer to the centre.', 'Paint the crowd more loosely, like quick sketches.',
  'Keep the protagonist exactly where she is, but repaint her more expressively.', 'Change the palette to warm evening colours.',
  'Remove the car on the right.', 'Go back to the reference for the terminal roof.',
  'Ignore the reference for the sky and make it stormy.', 'Do your own thing with the background.', 'Stay closer to the photo.', 'Paint the moon.',
];

const TOOLS = [['paint_batch', {}], ['paint_accents', {}], ['paint_finish', {}], ['paint_from_reference', {}], ['set_layer', { opacity: 0.5 }],
  ['apply_effect', {}], ['fill_region', {}], ['paint_reference_surface', {}], ['refine_to_goal', {}]];

function folderStub({ layout = false, area = null } = {}) {
  const steps = [
    { title: 'Underpainting', scope: 'whole', done_when: 'All blocked in.' },
    { title: 'Finish the underpainting', scope: 'whole' }, { title: 'Refine to the goal', scope: 'whole' },
    { title: 'Accents', scope: 'whole' }, { title: 'Refine: sky and moon', scope: 'whole' },
    { title: 'Add: a red kite', scope: 'whole', tool: 'paint_batch' }, { title: 'Snow over everything', scope: 'whole', done_when: 'Snow covers the roofs.' },
    { title: 'Guides for the towers', scope: 'whole', done_when: 'Guides drawn.' }, { title: 'The tower', scope: 'tower.png' },
  ];
  return {
    goal: { brief: { steps }, paint_only_here: area, single_plan: { request: 'add a kite' } },
    study: { folder: { root: '/f' }, references: [{ id: 'goal', source: 'folder', role: 'reference', path: '/f/goal.png' }, { id: 'tower', folder_name: 'tower.png', path: '/f/tower.png', role: 'element' }] },
    singleGoal() { return null; }, touchUpStep() { return null; }, layoutFolder() { return layout; },
    folderGuessOf({ guess }) { return guess; }, wholeFinished() { return false; }, folderStudy: { excluded() { return false; } },
    creativeStudy: StudioRuntime.prototype.creativeStudy,
  };
}
function folderMoves(options) {
  const stub = folderStub(options), out = {};
  for (let step = 0; step < stub.goal.brief.steps.length; step++) {
    try { out[step] = StudioRuntime.prototype.folderMoveInstructions.call(stub, { step }); }
    catch (error) { out[step] = 'ERROR: ' + error.message; }
  }
  return out;
}

async function current() {
  const skill = name => `<skill name="${name}">…</skill>`;
  return {
    goal_reference: Object.fromEntries(REFERENCES.map(r => [r.id, hasGoalReference([r])])),
    picture_goal: Object.fromEntries(REFERENCES.map(r => [r.id, pictureGoal([r], { width: 800, height: 600 })?.id ?? null])),
    folder_goal: Object.fromEntries(REFERENCES.map(r => [r.id, folderGoal([{ ...r, source: 'folder' }])?.id ?? null])),
    mass_map: Object.fromEntries(REFERENCES.map(r => [r.id, wantsMassMap(r, { width: 800, height: 600 })])),
    mass_context: massContext(REFERENCES.slice(0, 20).map((r, i) => ({ ...r, mass_map: { version: 2, sha256: 'x', summary: `masses ${i}`, masses: 3, colours: [] } }))),
    goal_mapping: Object.fromEntries(REFERENCES.map(r => [r.id, goalMapping({ references: [r], transfers: [], canvas: { width: 800, height: 600 } })])),
    reference_first: {
      nudge: [fillNudge(true), fillNudge(false)], mass: [massGuidance(true), massGuidance(false)],
      context: [referenceFirstContext('', skill), referenceFirstContext('', skill, { transfer: false }), referenceFirstContext('', skill, { full: false })],
    },
    messages: Object.fromEntries(MESSAGES.map(m => [m, { departure: departureRequested(m), back: returnToReference(m) }])),
    exemptions: Object.fromEntries(TOOLS.flatMap(([tool, args]) => [[tool, exemption(tool, args)], [tool + '+departure', exemption(tool, args, { departure: 'ignore the reference' })]])),
    element_steps: Object.fromEntries([['fill_region', {}], ['paint_batch', { strokes: [{ start: [1, 1] }] }], ['colour_split', {}], ['paint_from_reference', { target: [0, 0, 10, 10] }],
      ['make_material', {}], ['select', { steps: [{ colour: '#fff' }] }]].map(([tool, args]) =>
      [tool, elementStepRefusal({ tool, args }, { part: 'The tower', area: true, request: 'paint the tower' })])),
    routing: routingState({ mode: 'agent', study: { id: 's', references: REFERENCES.slice(0, 6) }, goal: { user_updates: MESSAGES.slice(0, 4), locked_requirements: ['A'],
      brief: { steps: [{ title: 'T', scope: 'whole', done_when: 'D' }] }, current_step: 0 }, decisionObservation: { document_id: 'd', revision: 'r', width: 10, height: 10, layers: [] } }, 'paint it'),
    folder_moves: folderMoves(), folder_moves_layout: folderMoves({ layout: true }),
  };
}

test('a chat without creative direction gives the same answers as before the change', async () => {
  const now = JSON.parse(JSON.stringify(await current()));
  if (process.env.UPDATE_LEGACY_SNAPSHOT === '1') { await writeFile(FIXTURE, JSON.stringify(now, null, 1) + '\n'); return; }
  const recorded = JSON.parse(await readFile(FIXTURE, 'utf8'));
  for (const key of Object.keys(recorded)) assert.deepEqual(now[key], recorded[key], key);
});
