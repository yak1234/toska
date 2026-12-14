import test from 'node:test';
import assert from 'node:assert/strict';
import { skillBody, skillsEvent } from '../src/skills.mjs';

for (const stage of ['edges', 'brushwork', 'lighting', 'finish']) {
  const name = 'study-' + stage;
  test(name + ' loads within the stage prompt budget and stays out of the artist menu', () => {
    const body = skillBody(name);
    assert.ok(body.length && body.split(/\s+/).length < 180);
    assert.ok(!skillsEvent().skills.some(skill => skill.name === name));
  });
}
