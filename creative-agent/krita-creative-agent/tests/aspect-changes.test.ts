// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Which aspects of the creative direction an artist's message opens or returns to the reference (message-reading.ts
// aspectChanges, creative-direction D6): the offline phrases on the brief's follow-up prompts, and Luna's per-aspect
// answers when they are sure. Pure functions: nothing is written to disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { aspectChanges, type Reading } from '../src/message-reading.ts';
import { ASPECTS, type Aspect } from '../src/creative-direction.ts';

const changes = (text: string, reading: Reading | null = null) =>
  Object.fromEntries(aspectChanges({ reading, text }).map(c => [c.aspect, c.direction]));
const reading = (patch: Partial<Reading>): Reading => ({ element: null, one_part: null, negation: null, hand_painting: null, reference: null,
  stages: null, plan: null, aspects: null, elapsed_ms: 0, cost: 0, input_tokens: 0, ...patch });
const aspects = (values: Partial<Record<Aspect, number>>) =>
  Object.fromEntries(ASPECTS.map(a => [a, values[a] ?? 0])) as Record<Aspect, number | null>;

test('the brief\'s follow-up prompts open the aspect they change, and leave ordinary edits alone', () => {
  assert.deepEqual(changes('Make the snow heavier and the light colder.'), { lighting: 'open' });
  assert.deepEqual(changes('Paint the crowd more loosely, like quick sketches.'), { brushwork: 'open' });
  assert.deepEqual(changes('Keep the protagonist exactly where she is, but repaint her more expressively.'), { brushwork: 'open' });
  assert.deepEqual(changes('Change the palette to warm evening colours.'), { palette: 'open' });
  assert.deepEqual(changes('Ignore the reference for the sky and make it stormy.'), { environment: 'open' });
  assert.deepEqual(changes('Do your own thing with the background.'), { environment: 'open' });
  // Moving or removing one object is an edit the departure reader handles, not a change to a whole aspect.
  assert.deepEqual(changes('Move the couple on the left closer to the centre.'), {});
  assert.deepEqual(changes('Remove the car on the right.'), {});
  for (const plain of ['Paint the sky.', 'Paint the background later.', 'Now the lighting on the faces.', 'Paint the moon.'])
    assert.deepEqual(changes(plain), {}, plain);
});

test('a message pointing back to the reference returns the aspects it names, or all of them', () => {
  assert.deepEqual(changes('Go back to the reference for the terminal roof.'), { environment: 'close' });
  assert.deepEqual(changes('Go back to the reference palette.'), { palette: 'close' });
  assert.deepEqual(changes('Stay closer to the photo.'), Object.fromEntries(ASPECTS.map(a => [a, 'close'])));
});

test('Luna\'s sure per-aspect answers open aspects; a sure return closes; a fallback reading is ignored', () => {
  const sure = reading({ aspects: aspects({ palette: 0.9, lighting: 0.6 }) });
  assert.deepEqual(changes('Rends la scène plus chaude.', sure), { palette: 'open' });
  assert.deepEqual(changes('Comme sur la photo, s\'il te plaît.', reading({ reference: { choice: 'return', confidence: 0.95 } })),
    Object.fromEntries(ASPECTS.map(a => [a, 'close'])));
  assert.deepEqual(changes('Rends la scène plus chaude.', { ...sure, fallback: 'error' } as Reading), {});
});

test('an expressive brushwork request leaves the identity and layout the artist wants kept alone', () => {
  assert.deepEqual(changes('Use expressive brushwork, preserve her face and composition.'), { brushwork: 'open' });
  assert.deepEqual(changes('Keep the face recognizable but repaint her more expressively.'), { brushwork: 'open' });
});

test('an independent change to the palette can accompany expressive strokes', () => {
  assert.deepEqual(changes('Change the palette and use expressive strokes, preserve the face.'), { palette: 'open', brushwork: 'open' });
});
