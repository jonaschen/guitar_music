import {validateGrid, type ConstantGrid} from './constantBeatGrid';

/** Marks closer than this are taken as the same beat tapped twice (e.g. on a second pass of the loop). */
const SAME_BEAT = 0.12;

export type MarkFit = {grid: ConstantGrid; errorMs: number; count: number};

/**
 * Tempo and first beat from beats marked by hand (PBI-07h). Every beat is marked and the earliest mark is a
 * bar's first beat. Missed beats and repeated passes are fine: each mark is placed on its nearest beat number
 * and a straight line is fitted through them. Null with fewer than 4 marks or an invalid result.
 */
export function gridFromMarks(marks: number[], beatsPerBar: number, duration: number): MarkFit | null {
  if (marks.length < 4) return null;
  const sorted = [...marks].sort((a, b) => a - b), first = sorted[0];
  const gaps = sorted.slice(1).map((t, i) => t - sorted[i]).filter(g => g > SAME_BEAT).sort((a, b) => a - b);
  if (gaps.length < 2) return null;
  const guess = gaps[Math.floor((gaps.length - 1) / 2)];
  const points = sorted.map(t => ({k: Math.round((t - first) / guess), t}));
  const n = points.length, mk = points.reduce((s, p) => s + p.k, 0) / n, mt = points.reduce((s, p) => s + p.t, 0) / n;
  const sxx = points.reduce((s, p) => s + (p.k - mk) ** 2, 0);
  if (!sxx) return null;
  const beat = points.reduce((s, p) => s + (p.k - mk) * (p.t - mt), 0) / sxx, start = mt - beat * mk;
  if (!(beat > 0)) return null;
  const errorMs = Math.sqrt(points.reduce((s, p) => s + (p.t - (start + beat * p.k)) ** 2, 0) / n) * 1000;
  // The fitted first beat may fall just before 0; any downbeat of the same grid names the same bars.
  const bar = beat * beatsPerBar, anchor = start < 0 ? start + bar * Math.ceil(-start / bar) : start;
  const grid = {bpm: +(60 / beat).toFixed(2), beatsPerBar, anchor: +anchor.toFixed(3)};
  return validateGrid(grid, duration) ? null : {grid, errorMs, count: n};
}

/** Cut-off of the low-pass that keeps the kick drum and bass, so beats stand out as peaks. */
const LOW_HZ = 150;

/** Low-end loudness over time (0–1) for drawing: one value per bucket between start and end. */
export function energyEnvelope(channels: Float32Array[], rate: number, offset: number, start: number, end: number, buckets: number): number[] {
  const a = 1 - Math.exp(-2 * Math.PI * LOW_HZ / rate), length = channels[0]?.length ?? 0;
  const first = Math.max(0, Math.floor((start - offset) * rate)), last = Math.min(length, Math.ceil((end - offset) * rate));
  const sums = new Float64Array(buckets), counts = new Float64Array(buckets);
  for (const channel of channels) {
    // Two one-pole stages, warmed up a little before the window so the first bucket is not muted.
    let y1 = 0, y2 = 0;
    for (let i = Math.max(0, first - Math.ceil(rate * .05)); i < last; i++) {
      y1 += a * (channel[i] - y1); y2 += a * (y1 - y2);
      if (i < first) continue;
      const b = Math.min(buckets - 1, Math.floor(((i / rate + offset) - start) / (end - start) * buckets));
      sums[b] += y2 * y2; counts[b]++;
    }
  }
  const out = Array.from(sums, (v, b) => counts[b] ? Math.sqrt(v / counts[b]) : 0);
  const peak = Math.max(...out, 1e-9);
  return out.map(v => v / peak);
}
