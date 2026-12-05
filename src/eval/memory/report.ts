import type { SetName } from './fixtures.js';
import type { evaluate } from './retrieve.js';

export type Result = ReturnType<typeof evaluate>;
export type MemoryReport = {
  model: string; sets: Partial<Record<SetName,Result>>; devSweep?: Result[]; devChoice?: number;
};
export function formatReport(report: MemoryReport) {
  const lines = ['# Incident memory retrieval', '', 'Embedder model: ' + report.model,
    '', 'The local embedder measures near-duplicate token overlap, not semantic similarity.'];
  const header = '| Threshold | Related | Novel | Recall@3 | MRR | False-positive rate |';
  const rule = '| ---: | ---: | ---: | ---: | ---: | ---: |';
  const row = (r: Result) => '| ' + [r.threshold.toFixed(2), r.related, r.novel, r.recallAt3.toFixed(4),
    r.mrr.toFixed(4), r.falsePositiveRate.toFixed(4)].join(' | ') + ' |';
  for (const set of ['dev','heldout'] as const) {
    const r = report.sets[set];
    if (r) lines.push('', '## ' + (set === 'dev' ? 'Dev' : 'Held-out'), '', header, rule, row(r));
  }
  if (report.devSweep) lines.push('', '## Dev threshold sweep', '', header, rule,
    ...report.devSweep.map(row), '', 'Selected dev threshold: ' + report.devChoice?.toFixed(2));
  return lines.join('\n') + '\n';
}
