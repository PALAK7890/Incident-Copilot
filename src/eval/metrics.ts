import type { TokenUsage } from '../llm/client.js';

const round = (x: number) => Number(x.toFixed(4));

export function rankOfCulprit(ranking: string[], culprit: string) {
  const index = ranking.indexOf(culprit);
  return index < 0 ? null : index + 1;
}

export function shortlistRecall(ranks: (number | null)[]) {
  return round(ranks.filter(rank => rank !== null).length / (ranks.length || 1));
}

export function computeMetrics(ranks: (number | null)[]) {
  const n = ranks.length;
  const hits = ranks.filter((rank): rank is number => rank !== null);
  return {
    n, top1: round(hits.filter((rank) => rank === 1).length / (n || 1)),
    top3: round(hits.filter((rank) => rank <= 3).length / (n || 1)),
    mrr: round(hits.reduce((sum, rank) => sum + 1 / rank, 0) / (n || 1)),
  };
}

export function abstentionRate(topScores: number[], threshold = 0.5) {
  return round(topScores.filter((score) => score < threshold).length / (topScores.length || 1));
}

export function wilsonInterval(successes: number, n: number, z = 1.96): [number, number] {
  if (!n) return [0, 0];
  const p = successes / n;
  const zz = z * z;
  const center = p + zz / (2 * n);
  const radius = z * Math.sqrt(p * (1 - p) / n + zz / (4 * n * n));
  return [round(Math.max(0, (center - radius) / (1 + zz / n))), round(Math.min(1, (center + radius) / (1 + zz / n)))];
}

export function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const index = Math.max(0, Math.min(values.length - 1, Math.ceil(p / 100 * values.length) - 1));
  return [...values].sort((a, b) => a - b)[index]!;
}

export interface Prices { inPerMTok?: number; outPerMTok?: number }
export function estimateCost(usages: TokenUsage[], { inPerMTok, outPerMTok }: Prices) {
  if (inPerMTok === undefined || outPerMTok === undefined) return null;
  return usages.reduce((sum, usage) => sum + usage.inputTokens * inPerMTok + usage.outputTokens * outPerMTok, 0) / 1e6;
}
