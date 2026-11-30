// SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
// SPDX-License-Identifier: GPL-3.0-or-later
// Smoke test of the two small local models on this machine, end to end through the companion's own services: downloads
// what is missing (pinned by size and SHA-256), then sharpens a small picture with Real-ESRGAN (upscale/) and finds a
// shape with SAM 2.1 (shapes/), each in its worker process, as the companion does. Made for CI runners on each OS
// (.github/workflows/ci.yml, job "Small models"): it shows that ONNX Runtime loads, which provider ran, and the timings.
// Synthetic pictures only (a bright disk on a dark gradient), so nothing is fetched besides the models.
//   node scripts/models-smoke.ts [--data DIR] [--only upscale|shapes]
// DIR holds the downloads (default ./.models-smoke); a CI cache keeps it between runs. Exits non-zero on any failure.
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { downloadModel, modelDirectory, SHAPES_MODEL } from '../src/shapes/model.ts';
import { shapeService } from '../src/shapes/index.ts';
import { UPSCALE_MODEL } from '../src/upscale/model.ts';
import { upscaleService } from '../src/upscale/index.ts';

function option(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
}
const data = resolve(option('--data') ?? '.models-smoke'), only = option('--only');
const platform = `${process.platform}-${process.arch}, node ${process.version}`;

/** A dark vertical gradient with a bright disk centred at (cx, cy), radius r. */
function picture(width: number, height: number, cx: number, cy: number, r: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, inside = (x - cx) ** 2 + (y - cy) ** 2 <= r * r, shade = 20 + Math.round(40 * y / height);
    rgba.set(inside ? [235, 200, 90, 255] : [shade, shade + 10, shade + 30, 255], i);
  }
  return rgba;
}

async function fetchModel(spec: typeof SHAPES_MODEL): Promise<string> {
  const directory = modelDirectory(data, spec), started = performance.now();
  let last = 0;
  await downloadModel({ directory, spec, onProgress: (done, total) => {
    const pct = Math.floor(100 * done / total);
    if (pct >= last + 25) { last = pct; console.log(`  ${spec.name}: ${pct}%`); }
  } });
  console.log(`  ${spec.name} ready in ${directory} (${Math.round(performance.now() - started)} ms)`);
  return directory;
}

async function upscale(scratch: string) {
  console.log('Real-ESRGAN x4plus');
  const dir = await fetchModel(UPSCALE_MODEL);
  const width = 200, height = 150, rgba = picture(width, height, 100, 75, 40);
  const outputs = { full: join(scratch, 'full.png'), reference: join(scratch, 'reference.png'), compare: join(scratch, 'compare.png') };
  const reply = await upscaleService({ modelDir: async () => dir }).upscale({ rgba, width, height, outputs, max_pixels: 4_000_000 });
  console.log(`  provider ${reply.provider}: ${reply.tiles} tiles in ${reply.ms} ms (load ${reply.load_ms} ms, ${reply.ms_per_tile} ms a tile), peak ${reply.peak_mb} MB`);
  if (reply.full.width !== width * 4 || reply.full.height !== height * 4) throw new Error(`4x picture is ${reply.full.width}x${reply.full.height}`);
  // The reference copy is the 4x picture itself when it fits (reply.reference.path), so it is checked where it was written.
  for (const file of [outputs.full, outputs.compare, reply.reference.path]) if (!(await stat(file)).size) throw new Error(`${file} is empty`);
}

async function shapes(scratch: string) {
  console.log('SAM 2.1 (shapes)');
  const dir = await fetchModel(SHAPES_MODEL);
  const width = 640, height = 480, [cx, cy, r] = [400, 220, 90], rgba = picture(width, height, cx, cy, r);
  const service = shapeService({ modelDir: async () => dir, cacheDir: () => scratch });
  try {
    const study = await service.study('smoke', rgba, width, height);
    console.log(`  provider ${study.provider}: study ${study.ms} ms (load ${study.load_ms} ms), peak ${study.peak_mb} MB`);
    const box = await service.shape('smoke', { box: [cx - r - 20, cy - r - 20, 2 * r + 40, 2 * r + 40] });
    const point = await service.shape('smoke', { points: [[cx, cy, 1]] });
    for (const [name, s] of [['box', box], ['point', point]] as const) {
      console.log(`  by ${name}: score ${s.score.toFixed(3)}, bounds [${s.bounds}], ${s.ms} ms`);
      const [x, y, w, h] = s.bounds;
      // The disk's own box is [310, 130, 180, 180]: the shape must sit on it, give or take a few pixels of edge.
      const fits = Math.abs(x - (cx - r)) <= 12 && Math.abs(y - (cy - r)) <= 12 && Math.abs(w - 2 * r) <= 24 && Math.abs(h - 2 * r) <= 24;
      if (!fits) throw new Error(`shape by ${name} at [${s.bounds}] is not the disk at [${cx - r}, ${cy - r}, ${2 * r}, ${2 * r}]`);
    }
  } finally { await service.close(); }
}

console.log(`Small models smoke test on ${platform}`);
await mkdir(data, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'models-smoke-'));
let failed = false;
for (const [name, run] of [['upscale', upscale], ['shapes', shapes]] as const) {
  if (only && only !== name) continue;
  try { await run(scratch); console.log(`PASS   ${name}`); }
  catch (error) { failed = true; console.log(`FAIL   ${name}: ${(error as Error).stack ?? error}`); }
}
await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
process.exit(failed ? 1 : 0);
