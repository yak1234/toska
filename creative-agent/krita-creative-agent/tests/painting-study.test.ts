// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import { requestsStudy } from '../src/painting-study.ts';

test('only an explicit study instruction opts into five passes', () => {
  for (const text of ['Paint this in five stages, not in one move.', 'Multi-stage painting', 'Please use a 5-stage painting plan.', 'Paint in five stages with expressive brushwork.'])
    assert.equal(requestsStudy(text), true, text);
  for (const text of ['Paint in five stages, skip lighting.', 'Paint the sky in five stages.', 'Paint it in one move.', 'Paint this without five stages.', 'Paint five stages of a butterfly in one pass.', 'Is five-stage painting useful?', 'Do not use multi-stage painting.', 'Paint in five stages for the sky only.', 'Paint this in five stages without an underpainting.'])
    assert.equal(requestsStudy(text), false, text);
});
