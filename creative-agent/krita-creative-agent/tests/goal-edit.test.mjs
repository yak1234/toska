// Use as the new goal (goal-edit.ts): the canvas reference's change pasted into the goal picture through the goal's
// placement, softened at its edge, and the goal swapped (and back) as Sharpen swaps it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { blendIntoGoal, adoptEditedGoal, originalGoal, goalView } from '../src/goal-edit.ts';

const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255];
const flat = (width, height, colour) => { const data = new Uint8Array(width * height * 4); for (let i = 0; i < width * height; i++) data.set(colour, i * 4); return { width, height, data }; };
const pixel = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
const area = (bounds, value = 255) => ({ bounds, plane: { width: bounds[2], height: bounds[3], data: new Uint8Array(bounds[2] * bounds[3]).fill(value) } });

test('only the goal pixels that land inside the area take the reference; the rest of the goal is untouched', () => {
  // A goal 8 x 8 over a canvas 4 x 4: each canvas pixel is 2 x 2 goal pixels.
  const goal = flat(8, 8, RED), out = blendIntoGoal(goal, flat(4, 4, BLUE), area([2, 2, 1, 1]), [4, 4], { source: [0, 0, 8, 8], target: [0, 0, 4, 4] }, 0);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++)
    assert.deepEqual(pixel(out, x, y), x >= 4 && x < 6 && y >= 4 && y < 6 ? BLUE : RED, `${x},${y}`);
  assert.deepEqual(pixel(goal, 4, 4), RED, 'the goal itself is not changed');
  assert.deepEqual([out.width, out.height], [8, 8], 'the same size: its placement stays valid');
});

test('through the placement: a goal placed on part of the canvas, an area off the goal changes nothing', () => {
  // A goal 4 x 8 placed on the canvas's right half [2, 0, 2, 4]: a goal pixel is half a canvas pixel.
  const placement = { source: [0, 0, 4, 8], target: [2, 0, 2, 4] };
  const off = blendIntoGoal(flat(4, 8, RED), flat(4, 4, BLUE), area([0, 0, 1, 4]), [4, 4], placement, 0);
  assert.ok([...Array(32).keys()].every(i => pixel(off, i % 4, Math.floor(i / 4)).join() === RED.join()), 'the left of the canvas is not on the goal');
  const on = blendIntoGoal(flat(4, 8, RED), flat(4, 4, BLUE), area([3, 0, 1, 4]), [4, 4], placement, 0);
  for (let x = 0; x < 4; x++) assert.deepEqual(pixel(on, x, 3), x >= 2 ? BLUE : RED, `column ${x}`);
});

test('the whole reference (the artist, 2026-10-25: "it went back to the original goal painting again then added fog"): every goal pixel on the canvas becomes the canvas with the change; the part cropped off the canvas keeps the goal', () => {
  // A goal 4 x 8 whose top half is placed on the whole 4 x 4 canvas: its bottom half is cropped off.
  const out = blendIntoGoal(flat(4, 8, RED), flat(4, 4, BLUE), null, [4, 4], { source: [0, 0, 4, 4], target: [0, 0, 4, 4] });
  for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) assert.deepEqual(pixel(out, x, y), y < 4 ? BLUE : RED, `${x},${y}`);
});

test('the edge is softened so the pasted change does not show a seam', () => {
  const out = blendIntoGoal(flat(8, 8, RED), flat(8, 8, BLUE), area([3, 3, 2, 2]), [8, 8], { source: [0, 0, 8, 8], target: [0, 0, 8, 8] }, 1);
  const [r, , b] = pixel(out, 3, 3);
  assert.ok(r > 0 && r < 255 && b > 0 && b < 255, 'a mix at the edge: ' + pixel(out, 3, 3));
  assert.deepEqual(pixel(out, 0, 0), RED, 'far from the area: the goal');
});

test('the goal is swapped as Sharpen swaps it: same id and placement, the picture remembered, and back to the original', () => {
  const goal = { id: 'g1', path: '/chat/goal.png', width: 8, height: 8, mimeType: 'image/png', mass_map: { x: 1 } };
  adoptEditedGoal(goal, '/chat/goal-edits/r1.png', 'r1', '2026-10-25T18:00:00.000Z');
  assert.equal(goal.id, 'g1'); assert.equal(goal.path, '/chat/goal-edits/r1.png'); assert.equal(goal.mimeType, 'image/png');
  assert.equal(goal.mass_map, undefined, 'made again from the new picture');
  assert.deepEqual(goal.edits, [{ from: { path: '/chat/goal.png', width: 8, height: 8, mimeType: 'image/png' }, canvas_reference: 'r1', at: '2026-10-25T18:00:00.000Z' }]);
  adoptEditedGoal(goal, '/chat/goal-edits/r2.png', 'r2', '2026-10-25T18:05:00.000Z');
  assert.equal(goal.edits.length, 2);
  assert.equal(originalGoal(goal), true);
  assert.equal(goal.path, '/chat/goal.png', 'the picture the chat started from, not the edit before the last');
  assert.equal(goal.edits, undefined);
  assert.equal(originalGoal(goal), false, 'never edited: nothing to go back to');
  adoptEditedGoal(goal, '/chat/goal-edits/r3.png', 'r3', '2026-10-25T18:10:00.000Z');
  Object.assign(goal, { path: '/chat/goal-sharpen/x4.png', width: 32, height: 32 });   // sharpened since
  originalGoal(goal);
  assert.deepEqual([goal.path, goal.width, goal.height], ['/chat/goal.png', 8, 8], 'its size too');
});

test('a sharpened goal: the edit gets its own small view for the painter and Find it; the sharpening record stays for transfers', () => {
  const sharpened = { from: { path: '/chat/goal.png', width: 8, height: 8, sha256: 'a'.repeat(64) }, model: 'm', revision: 'r', scale: 4, full: '/chat/x4.png', at: 't' };
  const goal = { id: 'g1', path: '/chat/goal-sharpen/x.reference.png', width: 32, height: 32, mimeType: 'image/png', sharpened };
  assert.equal(goalView(goal), '/chat/goal.png', 'before an edit: the picture it was, as now');
  adoptEditedGoal(goal, '/chat/goal-edits/r1.png', 'r1', 't1', '/chat/goal-edits/r1.view.png');
  assert.equal(goalView(goal), '/chat/goal-edits/r1.view.png', 'the painter sees the edit');
  assert.equal(goal.sharpened, sharpened, 'transfers made before sharpening still map through it');
  assert.equal(goalView({ path: '/p.png' }), '/p.png');
  // Sharpened after the edit, then /original-goal: back to exactly what it was, sharpening record and view included.
  goal.sharpened = { ...sharpened, from: { ...sharpened.from, path: '/chat/goal-edits/r1.png' } };
  originalGoal(goal);
  assert.equal(goal.sharpened, sharpened); assert.equal(goal.view_path, undefined); assert.equal(goal.path, '/chat/goal-sharpen/x.reference.png');
  const plain = { id: 'g2', path: '/chat/p.png', width: 8, height: 8 };
  adoptEditedGoal(plain, '/chat/goal-edits/r2.png', 'r2', 't2');
  plain.sharpened = sharpened;                                  // Always sharpened the edited picture
  originalGoal(plain);
  assert.equal(plain.sharpened, undefined, 'never sharpened before the edit: not sharpened after going back');
});

// Local-crop compositing (unified asset painting, review focus 5): an AI edit of one crop of the canvas is pasted into the
// goal where that crop sits; the goal outside the feathered crop stays byte for byte, and /original-goal goes back exactly.
test('a local crop: the reference covers only the crop; inside the area and the crop the goal takes it, outside the crop nothing changes, and the original comes back exactly', () => {
  const W = 400, H = 400, placement = { source: [0, 0, W, H], target: [0, 0, W, H] };
  const goal = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  for (let i = 0; i < W * H; i++) goal.data.set([i % 251, (i * 7) % 253, (i * 13) % 255, 255], i * 4);
  const before = Uint8Array.from(goal.data);
  // The edit is a 50 x 50 picture of the crop [100, 100, 200, 200]: each of its pixels covers 4 x 4 canvas pixels.
  // Its left 10 columns are green, the rest blue: through the crop, canvas columns 100-139 are green.
  const GREEN = [0, 255, 0, 255], crop = [100, 100, 200, 200], edit = flat(50, 50, BLUE);
  for (let j = 0; j < 50; j++) for (let i = 0; i < 10; i++) edit.data.set(GREEN, (j * 50 + i) * 4);
  const sharp = blendIntoGoal(goal, edit, area([100, 150, 200, 100]), [W, H], placement, 0, crop);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inArea = x >= 100 && x < 300 && y >= 150 && y < 250;
    if (!inArea) assert.deepEqual(pixel(sharp, x, y), [...before.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)], `${x},${y} outside the area`);
    else if (x < 136) assert.deepEqual(pixel(sharp, x, y), GREEN, `${x},${y}: the crop's left columns`);
    else if (x >= 144) assert.deepEqual(pixel(sharp, x, y), BLUE, `${x},${y}: the rest of the crop`);
  }
  // Feathered, and an area reaching past the crop: nothing outside the crop changes, even under the soft edge.
  const soft = blendIntoGoal(goal, edit, area([90, 90, 220, 220]), [W, H], placement, 12, crop);
  let changedInside = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4, same = soft.data.slice(o, o + 4).every((v, c) => v === before[o + c]);
    const inCrop = x >= 100 && x < 300 && y >= 100 && y < 300;
    if (!inCrop) assert.ok(same, `${x},${y} outside the crop is byte-identical`);
    else if (!same) changedInside++;
  }
  assert.ok(changedInside > 30000, 'the crop took the edit');
  assert.deepEqual(pixel(soft, 200, 200), BLUE, 'the middle of the crop is the edit');
  assert.deepEqual([...goal.data], [...before], 'the goal itself is not changed');
  // Without a crop the reference still covers the whole canvas, as before.
  const whole = blendIntoGoal(goal, flat(4, 4, BLUE), area([0, 0, 4, 4]), [W, H], placement, 0);
  assert.deepEqual(pixel(whole, 1, 1), BLUE);
  // Adopted as the goal, then /original-goal: the goal record goes back to exactly what it was.
  const record = { id: 'g1', path: '/chat/goal.png', width: W, height: H, mimeType: 'image/png' };
  const snapshot = structuredClone(record);
  adoptEditedGoal(record, '/chat/goal-edits/local-1.png', 'local-1', '2026-12-09T10:00:00.000Z');
  assert.notDeepEqual(record, snapshot);
  assert.equal(originalGoal(record), true);
  assert.deepEqual(record, snapshot, 'restored exactly as it was before the edit');
});

// Review finding (task 5, round 1): an area reaching the crop's edge left a hard step there (the soft edge was cut by the
// crop). With a crop the area is kept a feather inside it, so the change fades out before the crop's border.
test('a local crop: the soft edge fades out inside the crop, no hard step at its border', () => {
  const W = 400, H = 400, feather = 12, crop = [100, 100, 200, 200];
  const out = blendIntoGoal(flat(W, H, RED), flat(50, 50, BLUE), area([60, 60, 280, 280]), [W, H], { source: [0, 0, W, H], target: [0, 0, W, H] }, feather, crop);
  const gradient = Math.ceil(255 / (2 * feather + 1)) + 1;
  for (let i = 100; i < 300; i += 7) {
    // Across each border of the crop: inside pixel, outside pixel; and along the inward run, steps no larger than the gradient.
    for (const [ix, iy, ox, oy] of [[100, i, 99, i], [299, i, 300, i], [i, 100, i, 99], [i, 299, i, 300]]) {
      assert.deepEqual(pixel(out, ox, oy), RED, `${ox},${oy} outside`);
      assert.ok(pixel(out, ix, iy)[2] <= gradient, `${ix},${iy} at the border: blue ${pixel(out, ix, iy)[2]}`);
    }
    for (let x = 100; x < 140; x++) assert.ok(Math.abs(pixel(out, x + 1, 200)[2] - pixel(out, x, 200)[2]) <= gradient, `step at ${x}`);
  }
  assert.deepEqual(pixel(out, 200, 200), BLUE, 'the middle of the crop is the edit');
});
