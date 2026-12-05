type Ranks = readonly (number | null)[];
export function recallAtK(ranks: Ranks, k: number) {
  return ranks.length ? ranks.filter(r => r !== null && r <= k).length / ranks.length : 0;
}
export function mrr(ranks: Ranks) {
  return ranks.length ? ranks.reduce<number>((sum, rank) => sum + (rank ? 1 / rank : 0), 0) / ranks.length : 0;
}
export function falsePositiveRate(flags: readonly boolean[]) {
  return flags.length ? flags.filter(Boolean).length / flags.length : 0;
}
export interface SweepRow { threshold: number; recallAt3: number; falsePositiveRate: number }
export function pickThreshold(sweep: SweepRow[]) {
  if (!sweep.length) throw new Error('empty_sweep');
  const eligible = sweep.filter(r => r.falsePositiveRate <= 0.15);
  return (eligible.length
    ? eligible.sort((a,b) => b.recallAt3 - a.recallAt3 || b.threshold - a.threshold)
    : [...sweep].sort((a,b) => a.falsePositiveRate - b.falsePositiveRate || b.threshold - a.threshold))[0]!.threshold;
}
export const thresholds = Array.from({length: 9}, (_,i) => (50 + i * 5) / 100);
