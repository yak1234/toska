// SPDX-License-Identifier: GPL-3.0-or-later
// Captured with scripts/brush-footprints.ts. The static import embeds this in release bundles.
import calibration from './brush-footprints.json' with { type: 'json' };

type Sample = (typeof calibration.sheets)[number]['samples'][number];

function atPen(preset: string, pressure: number, speed: number): Sample[] {
  const samples = calibration.sheets.find(sheet => sheet.preset === preset)?.samples;
  if (!samples?.length || !Number.isFinite(pressure) || !Number.isFinite(speed)) return [];
  const distance = (s: Sample) => (s.pressure-pressure)**2 + (s.speed-speed)**2;
  const nearest = samples.reduce((a,b) => distance(b) < distance(a) ? b : a);
  return samples.filter(s => s.pressure === nearest.pressure && s.speed === nearest.speed);
}

/** Nearest measured horizontal mark at full opacity and flow. Returns the actual
 * settings with the measurement, including when the requested size is outside the grid. */
export function brushFootprint(preset: string, size: number, pressure = 0.7, speed = 0.5): Readonly<Sample> | null {
  const samples = atPen(preset,pressure,speed);
  if (!samples.length || !Number.isFinite(size)) return null;
  return samples.reduce((a,b) => Math.abs(b.size-size) < Math.abs(a.size-size) ? b : a);
}

/** Smallest tested diameter that leaves one opaque pixel's worth of ink per column
 * on average and a continuous trace. Bristles also need a visible interior streak
 * along at least half the sampled length. Require this at every larger size too,
 * since resampling the tip can briefly resolve a streak and then lose it. */
export function minimumBrushSize(preset: string, pressure = 0.7, speed = 0.5): number | null {
  const samples = atPen(preset,pressure,speed);
  let minimum = null;
  for (const sample of samples.reverse()) {
    if (sample.ink < 1 || sample.continuity < 1 || (preset.includes('Bristles-') && sample.split < 0.5)) break;
    minimum = sample.size;
  }
  return minimum;
}
