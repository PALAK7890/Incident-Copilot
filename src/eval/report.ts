import { rankCandidates } from '../ranking/scoring.js';
import { z } from 'zod';
import { funnelSchema, type Funnel } from './mined/schema.js';
import { funnelLines } from './mined/summary.js';
import type { Mode } from './llm-modes.js';
import { modes, usageSchema } from './llm-modes.js';
import { abstentionRate, computeMetrics, estimateCost, percentile, shortlistRecall, wilsonInterval, type Prices } from './metrics.js';
import { pickBestWeight, scores, sweepWeights, type Observation } from './runner.js';

const fraction = z.number().min(0).max(1);
const metric = z.object({ n: z.int().nonnegative(), top1: fraction, top3: fraction, mrr: fraction });
const interval = z.tuple([fraction, fraction]);
const summary = metric.extend({ top3Interval: interval, recallInterval: interval.optional(), shortlistRecall: fraction.optional() });
const pair = z.object({ total: z.int().nonnegative(), deterministic: summary, blended: summary });
export const reportSchema = z.object({
  funnel: funnelSchema.optional(),
  generatedAt: z.iso.datetime({ offset: true }), mode: z.enum(modes), weight: fraction,
  headline: pair, byTag: z.record(z.string(), pair), byBugClass: z.record(z.string(), pair),
  baseline: z.object({headline: pair, byTag: z.record(z.string(), pair), byBugClass: z.record(z.string(), pair)}).optional(),
  abstention: z.object({ n: z.int().nonnegative(), deterministic: fraction, blended: fraction }),
  llmFailed: z.int().nonnegative(),
  calls: z.int().nonnegative(), callsWithUsage: z.int().nonnegative(), tokens: usageSchema, totalTokens: z.int().nonnegative(),
  estimatedCost: z.number().nonnegative().nullable(), latency: z.object({ p50: z.number(), p95: z.number() }),
  sweep: z.array(metric.extend({ weight: fraction })).optional(), recommendedWeight: fraction.nullable().optional(),
  scenarios: z.array(z.object({
    id: z.string(), tag: z.string(), bugClass: z.string(), status: z.string(), error: z.string().optional(),
    expectedCulprit: z.string().nullable(),
    candidates: z.array(z.object({
      commitSha: z.string(), deterministicScore: fraction, llmConfidence: fraction.nullable(), finalScore: fraction, rank: z.int().positive(),
    })),
    deterministicRank: z.int().positive().nullable(), blendedRank: z.int().positive().nullable(),
    calls: z.array(z.object({ ms: z.number().nonnegative(), usage: usageSchema.optional() })),
  })),
});

export function summarize(rows: Observation[], options: {
  mode: Mode; weight: number; generatedAt: string; prices?: Prices; sweep?: boolean; funnel?: Funnel;
}) {
  const { mode, weight, generatedAt } = options;
  function aggregate(group: Observation[]) {
    const answerable = group.filter((s) => s.expectedCulprit !== null);
    function stats(det: boolean) {
      const ranks = answerable.map((s) => scores(s, weight, det).rank);
      return { ...computeMetrics(ranks), shortlistRecall: shortlistRecall(ranks),
        top3Interval: wilsonInterval(ranks.filter((r) => r !== null && r <= 3).length, ranks.length),
        ...(options.funnel && {recallInterval:wilsonInterval(ranks.filter(r=>r!==null).length,ranks.length)}) };
    }
    return { total: group.length, deterministic: stats(true), blended: stats(false) };
  }
  function groups(key: 'bugClass' | 'tag') {
    return Object.fromEntries([...new Set(rows.map((r) => r[key]))].sort().map((value) =>
      [value, aggregate(rows.filter((r) => r[key] === value))]));
  }
  const unanswered = rows.filter((r) => r.expectedCulprit === null);
  const calls = rows.flatMap((r) => r.calls);
  const usages = calls.flatMap((call) => call.usage ? [call.usage] : []);
  const latencies = calls.map((call) => call.ms);
  const sweep = options.sweep ? sweepWeights(rows) : undefined;
  return reportSchema.parse({
    ...(options.funnel && {funnel:options.funnel}),
    mode, weight, generatedAt, headline: aggregate(rows), byTag: groups('tag'), byBugClass: groups('bugClass'),
    abstention: { n: unanswered.length,
      deterministic: abstentionRate(unanswered.map((r) => scores(r, weight, true).topScore)),
      blended: abstentionRate(unanswered.map((r) => scores(r, weight).topScore)) },
    llmFailed: rows.filter((r) => r.status === 'llm_failed').length,
    calls: calls.length, callsWithUsage: usages.length,
    tokens: usages.reduce((sum, u) => ({ inputTokens: sum.inputTokens + u.inputTokens,
      outputTokens: sum.outputTokens + u.outputTokens }), { inputTokens: 0, outputTokens: 0 }),
    totalTokens: usages.reduce((sum, u) => sum + u.inputTokens + u.outputTokens, 0),
    estimatedCost: usages.length === calls.length ? estimateCost(usages, options.prices ?? {}) : null,
    latency: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
    sweep, recommendedWeight: sweep ? pickBestWeight(sweep) : undefined,
    scenarios: rows.map((r) => ({
      id: r.id, tag: r.tag, bugClass: r.bugClass, status: r.status, error: r.error,
      expectedCulprit: r.expectedCulprit,
      candidates: rankCandidates({ candidates: r.candidates, llmValue: r.llmValue, weight })
        .map(({commitSha, deterministicScore, llmConfidence, finalScore, rank}) =>
          ({commitSha, deterministicScore, llmConfidence, finalScore, rank})),
      deterministicRank: scores(r, weight, true).rank, blendedRank: scores(r, weight).rank, calls: r.calls,
    })),
  });
}

type Report = z.infer<typeof reportSchema>;
export function formatJson(results: Report) { return reportSchema.parse(results); }

export function formatReport(results: Report, { generatedAt, set }: { generatedAt: string; set?: 'dev' | 'heldout' | 'mined' }) {
  const r = results;
  const lines = ['# Incident Copilot evaluation' + (set ? ' — ' + ({dev:'Dev',heldout:'Held-out',mined:'Mined'}[set]) : ''), '', 'Generated ' + generatedAt + ' · Mode ' + r.mode +
    ' · Deterministic weight ' + r.weight, ''];
  const table = (label: string, entries: Record<string, z.infer<typeof pair>>) => {
    lines.push('## ' + label, '', '| Group | Ranking | N | Top 1 | Top 3 | MRR | Shortlist recall | 95% Wilson interval (top 3) |' + (r.funnel ? ' 95% Wilson interval (recall) |' : ''),
      '|---|---|---:|---:|---:|---:|---:|---|' + (r.funnel ? '---|' : ''));
    for (const [group, values] of Object.entries(entries)) {
      for (const method of ['deterministic', 'blended'] as const) {
        const m = values[method];
        lines.push('| ' + [group.replaceAll('|', '\\|'), method, m.n, m.top1, m.top3, m.mrr, m.shortlistRecall ?? 'n/a', m.top3Interval.join('–'),
          ...(r.funnel ? [m.recallInterval?.join('–') ?? 'n/a'] : [])].join(' | ') + ' |');
      }
    }
    lines.push('');
  };
  table('Headline', { answerable: r.headline });
  if (r.funnel) lines.push(...funnelLines(r.funnel),'');
  if (r.mode === 'deterministic') lines.push('This offline run uses deterministic scores in both rows. Live-model performance is unmeasured.', '');
  table('Per bug class', r.byBugClass);
  table('Per tag', r.byTag);
  if (r.baseline) {
    table('Baseline headline', {answerable: r.baseline.headline});
    table('Baseline per tag', r.baseline.byTag);
    table('Baseline per bug class', r.baseline.byBugClass);
  }
  lines.push('Unanswerable scenarios: ' + r.abstention.n + '. Abstention rate at 0.5: deterministic ' +
    r.abstention.deterministic + ', blended ' + r.abstention.blended + '.', '',
    'LLM failures: ' + r.llmFailed + '. Calls: ' + r.calls + '. Calls with usage: ' + r.callsWithUsage + '.', '',
    'Tokens: ' + r.totalTokens + ' total, ' + r.tokens.inputTokens + ' input, ' + r.tokens.outputTokens + ' output. Estimated cost (USD): ' +
    (r.estimatedCost ?? 'n/a') + '.', '', 'Call latency: p50 ' + r.latency.p50 + ' ms, p95 ' + r.latency.p95 + ' ms.', '');
  for (const s of r.scenarios.filter((s) => s.status === 'llm_failed')) lines.push('- ' + s.id + ' — ' + s.error);
  if (r.sweep) {
    lines.push('', '## Weight sweep', '', '| Weight | Top 1 | Top 3 | MRR |', '|---:|---:|---:|---:|');
    for (const s of r.sweep) lines.push('| ' + [s.weight, s.top1, s.top3, s.mrr].join(' | ') + ' |');
    lines.push('', 'Recommended weight: ' + r.recommendedWeight + '.');
  }
  return lines.join('\n').trimEnd() + '\n';
}

export function compareToBaseline(current: Pick<ReturnType<typeof computeMetrics>, 'top1' | 'top3'>,
  baseline: typeof current, { maxDrop = 0.05 } = {}) {
  const regressions = (['top1', 'top3'] as const).filter((key) => baseline[key] - current[key] > maxDrop + 1e-12);
  return { ok: !regressions.length, regressions };
}
