// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { paintingTools } from '../src/tools.mjs';
import { gestureRecipe, gestureStrokes, type GestureRecipe, type GestureContext } from '../src/gesture-strokes.ts';

const canvas = { width: 900, height: 600 };
const recipe: GestureRecipe = { region: [0, 0, 900, 600], size: [12, 12], length: [96, 96], opacity: [.8, .8],
  stroke_count: 24, palette: ['#ff0000', '#0000ff'], direction: 'horizontal', irregularity: .3, seed: 7 };
const paint = (context: GestureContext, overrides: Partial<GestureRecipe> = {}) => gestureStrokes({ ...recipe, ...overrides }, canvas, context);

test('native pen arrays match every point, including the start, and advance with the hand', () => {
  const schema = paintingTools({}).find(t => t.name === 'paint_pass')!.parameters;
  const context = { material: { kind: 'hair', dry_brush: 1, depletion: 1, broken_color: 1, wet_pickup: 1 } };
  const strokes = paint(context, { angle: 179, flow: .01 });
  assert.deepEqual(strokes, paint(context, { angle: 179, flow: .01 }));
  assert.ok(Value.Check(schema, { name: 'Test', preset: 'b) Basic-1', strokes }));
  for (const stroke of strokes) {
    for (const channel of ['pressure', 'speed', 'rotation', 'tilt', 'time_ms'] as const) {
      assert.equal(stroke[channel]?.length, stroke.segments.length + 1, channel);
      assert.ok(new Set(stroke[channel]!.map(v => String(v))).size > 1, channel);
    }
    const times = stroke.time_ms!;
    assert.equal(times[0], 0);
    assert.ok(times.slice(1).every((t, i) => t > times[i]!));
    assert.ok(stroke.rotation!.slice(1).every((r, i) => Math.abs(r - stroke.rotation![i]!) < 90), 'no full turn near ±180°');
  }
});

test('material changes the hand without moving the marks, and plain gestures retain even pressure defaults', () => {
  const same = { pressure: 'even' } as const;
  const plain = paint({}, same), hair = paint({ material: { kind: 'hair' } }, same), skin = paint({ material: { kind: 'skin' } }, same);
  assert.equal(gestureRecipe(recipe, {}), false);
  assert.equal(gestureRecipe(recipe, { material: {} }), true);
  assert.ok(plain.every(s => !s.pressure && !s.tilt && !s.speed && !s.rotation && !s.time_ms));
  assert.deepEqual(hair.map(s => s.segments), plain.map(s => s.segments));
  assert.ok(hair[0]!.speed![2]! > skin[0]!.speed![2]!);
  assert.notDeepEqual(hair[0]!.tilt, skin[0]!.tilt);
});

test('depletion thins a loaded stroke with distance and dry bristles skip and catch', () => {
  const same = { pressure: 'even' } as const;
  const full = paint({ material: {} }, same)[0]!;
  const spent = paint({ material: { depletion: 1 } }, same)[0]!;
  const dry = paint({ material: { dry_brush: 1 } }, same)[0]!;
  assert.ok(spent.pressure!.at(-1)! < spent.pressure![0]!);
  assert.ok(spent.flow < full.flow && dry.flow < full.flow);
  assert.ok(dry.pressure!.slice(1, -1).some((p, i) => p < dry.pressure![i]! && p < dry.pressure![i + 2]!));
});

test('wet pickup reads the canvas independently of the goal, falling back cleanly outside coverage', () => {
  const form = { colour_from: 'form' } as const;
  const goal: GestureContext = { colour: () => [225, 10, 10], material: { wet_pickup: 1 } };
  const outside = paint(goal, form);
  assert.deepEqual(paint({ ...goal, canvasColour: () => null }, form), outside);
  const blue = paint({ ...goal, canvasColour: () => [0, 0, 255] }, form);
  assert.ok(blue.every((s, i) => parseInt(s.color.slice(-2), 16) > parseInt(outside[i]!.color.slice(-2), 16)));
  assert.ok(paint({ ...goal, canvasColour: () => [25, 15, 220] }).every(s => s.color === '#0000ff'));
});

test('broken colour varies adjacent palette notes and shifts form colours without changing geometry', () => {
  const broken: GestureContext = { material: { broken_color: 1 }, colour: () => [120, 120, 120] };
  const strokes = paint(broken);
  assert.ok(strokes.every((s, i) => recipe.palette.includes(s.color) && s.color !== strokes[i - 1]?.color));
  const form = { colour_from: 'form' } as const;
  const smooth = paint({ ...broken, material: {} }, form);
  const varied = paint(broken, form);
  assert.deepEqual(varied.map(s => s.start), smooth.map(s => s.start));
  assert.notDeepEqual(varied.map(s => s.color), smooth.map(s => s.color));
});
