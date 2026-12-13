import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { funnelSchema } from '../src/eval/mined/schema.js';
import { funnelLines } from '../src/eval/mined/summary.js';
import { baselinePath } from '../src/eval/mined/evidence.js';
import { reportSchema } from '../src/eval/report.js';
import { recordingSchema } from '../src/eval/llm-modes.js';
import { recording as embeddingRecording } from '../src/eval/memory/modes.js';

const start = '<!-- results:start -->';
const end = '<!-- results:end -->';
const fraction = z.number().min(0).max(1);
const group = reportSchema.shape.headline.shape.deterministic.extend({shortlistRecall: fraction.optional()});
const pair = z.object({deterministic: group, blended: group});
const ranking = reportSchema.pick({mode:true, weight:true, recommendedWeight:true, sweep:true, abstention:true})
  .extend({headline: pair, byTag: z.record(z.string(),pair)});
const memorySet = z.object({
  threshold: fraction, related: z.int().nonnegative(), novel: z.int().nonnegative(),
  recallAt3: fraction, mrr: fraction, falsePositiveRate: fraction,
});
const memory = z.object({model: z.string().min(1), sets: z.object({dev:memorySet,heldout:memorySet})});
type Ranking = z.infer<typeof ranking>;
const percent = (value: number) => Number((value * 100).toFixed(2)) + '%';
const cell = (value: string) => value.replaceAll('|','\\|').replace(/[\r\n]/g,' ');
const setNames = {dev:'Dev', heldout:'Held-out'} as const;

function rankingRows(label: string, report: Ranking) {
  const groups = [['All answerable', report.headline], ...Object.entries(report.byTag).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)] as const;
  return groups.flatMap(([tag, pair]) => {
    const m = pair.deterministic;
    if (m.n === 0) return [];
    return ['| ' + [label,cell(tag),m.n,percent(m.top1),percent(m.top3),m.mrr.toFixed(4),
      m.shortlistRecall === undefined ? '—' : percent(m.shortlistRecall),
      m.top3Interval.map(percent).join('–')].join(' | ') + ' |'];
  });
}

export function minedRows(baseline:unknown, funnel:unknown) {
  const report=reportSchema.parse(baseline);
  const f=funnelSchema.parse(funnel);
  const m=report.headline.deterministic;
  if (report.mode!=='deterministic' || m.n!==f.kept || !m.recallInterval || m.shortlistRecall===undefined)
    throw new Error('Mined baseline and funnel are incomplete or inconsistent');
  return ['**Deterministic culprit ranking on public Git history**','',
    '| Set | Answerable n | Top 1 | Top 3 | MRR | Shortlist recall | Top 3 Wilson interval | Recall Wilson interval |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |',
    '| '+['Mined',m.n,percent(m.top1),percent(m.top3),m.mrr.toFixed(4),percent(m.shortlistRecall),
      m.top3Interval.map(percent).join('–'),m.recallInterval.map(percent).join('–')].join(' | ')+' |','',
    ...funnelLines(f)];
}

function memoryRows(report: z.infer<typeof memory>, provider: string) {
  const lines = ['**' + provider + '** (' + cell(report.model) + ')', '',
    '| Set | Related n | Recall@3 | MRR | Novel n | False-positive rate | Threshold |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |'];
  for (const name of ['dev','heldout'] as const) {
    const m = report.sets[name];
    lines.push('| ' + [setNames[name],m.related,percent(m.recallAt3),m.mrr.toFixed(4),m.novel,
      percent(m.falsePositiveRate),m.threshold].join(' | ') + ' |');
  }
  return lines;
}

function recordedRows(report: Ranking) {
  if (report.mode !== 'replay' && report.mode !== 'record') throw new Error('Expected a recorded ranking report');
  const weight = report.recommendedWeight;
  if (weight == null) throw new Error('Recorded ranking report needs a recommended weight');
  const m = weight === report.weight ? report.headline.blended : report.sweep?.find(row => row.weight === weight);
  if (!m) throw new Error('Missing blended measurements for the recommended weight');
  return ['**Recorded model ranking**', '', '| Recommended weight | Answerable n | Top 1 | Top 3 | MRR |',
    '| ---: | ---: | ---: | ---: | ---: |',
    '| ' + [weight,m.n,percent(m.top1),percent(m.top3),m.mrr.toFixed(4)].join(' | ') + ' |'];
}

function provenance(root: string) {
  const git = (...args: string[]) =>
    execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();
  if (git('rev-parse', '--is-shallow-repository') === 'true')
    throw new Error('Evaluation provenance requires full history. Run git fetch --unshallow.');
  const added = (path: string) =>
    git('log', '--full-history', '--no-merges', '--diff-filter=A', '--format=%H', '--', path).split('\n');
  const [freeze] = added('eval/heldout-next');
  const [baseline] = added('eval/baseline-heldout.json');
  if (!freeze || !baseline || freeze === baseline) throw new Error('Missing blind evaluation history');
  git('merge-base', '--is-ancestor', freeze, baseline);
  const fixtures = git('ls-tree', '-r', '--name-only', freeze, 'eval/heldout-next').split('\n');
  if (fixtures.length !== 10) throw new Error('Unexpected original blind fixture count');

  const edits = git('log', '--reverse', '--format=%H', baseline + '..HEAD', '--', 'eval/heldout').split('\n');
  const [tag, patch] = edits;
  const file = (commit: string) => git('diff-tree', '--no-commit-id', '--name-only', '-r', commit, '--', 'eval/heldout');
  if (edits.length !== 2 || !tag || !patch ||
      file(tag) !== 'eval/heldout/blind-export-stream-headers.json' ||
      file(patch) !== 'eval/heldout/blind-kiosk-handoff-signing.json')
    throw new Error('Held-out history changed. Review the edits before updating evaluation provenance.');

  return [
    '## Evaluation provenance', '',
    'The ten held-out fixtures were authored independently and frozen in `' + freeze.slice(0,7) +
      '` before scoring. The pre-expansion baseline was recorded in `' + baseline.slice(0,7) + '`. Two later edits affected the fixtures.', '',
    '- `' + tag.slice(0,7) + '` changed the export-stream-headers difficulty tag from easy to hard based on its frozen baseline rank.',
    '- `' + patch.slice(0,7) + '` renamed `token` to `signedHandoff` in the kiosk-handoff-signing candidate patch.', '',
    '**Do not cite per-tag held-out numbers.** The difficulty label changed after scoring. Use the aggregate held-out result and disclose both edits.',
  ];
}

async function results(root: string) {
  // Read tracked input paths, but use their working copies so docs:check detects baseline edits before commit.
  const tracked = new Set(execFileSync('git',['ls-files','-z','--','eval'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean));
  async function input(path: string): Promise<unknown> {
    if (!tracked.has(path)) throw new Error('Missing tracked report: ' + path);
    return JSON.parse(await readFile(join(root,path),'utf8'));
  }
  async function recordings(directory: string, schema: z.ZodType<{key:string;model:string}>) {
    const paths = [...tracked].filter(p => p.startsWith(directory + '/') && basename(p) !== '.gitkeep');
    const models = new Set<string>();
    for (const p of paths) {
      const file = basename(p);
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
      const result = schema.safeParse(await input(p));
      if (!result.success || result.data.key + '.json' !== file) throw new Error('Invalid evaluation recording in ' + directory);
      models.add(result.data.model);
    }
    return {count:paths.length,models};
  }
  const lines = ['**Deterministic culprit ranking on synthetic fixtures**', '',
    '| Set | Group | Answerable n | Top 1 | Top 3 | MRR | Shortlist recall | Top 3 Wilson interval |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |'];
  for (const name of ['dev','heldout'] as const) {
    const current = 'eval/ranking-' + name + '.json';
    const path = tracked.has(current) ? current : name === 'dev' ? 'eval/baseline.json' : 'eval/baseline-heldout.json';
    if (name === 'heldout' && !tracked.has(path)) continue;
    const report = ranking.parse(await input(path));
    if (report.mode !== 'deterministic') throw new Error('Expected a deterministic ranking report');
    lines.push(...rankingRows(setNames[name], report));
  }
  if (tracked.has(baselinePath)) lines.push('',...minedRows(await input(baselinePath),await input('eval/mined/funnel.json')));
  lines.push('', ...memoryRows(memory.parse(await input('eval/memory/baseline-local.json')), 'Local token-overlap retrieval on synthetic fixtures'));
  const llm = await recordings('eval/recordings',recordingSchema);
  const embeddings = await recordings('eval/recordings-embed',embeddingRecording);
  lines.push('', 'Tracked recording files: ' + llm.count + ' ranking, ' + embeddings.count + ' embedding.', '');
  if (llm.models.size) lines.push(...recordedRows(ranking.parse(await input('eval/baseline-recorded.json'))));
  else lines.push('Live-model results: not measured.');
  lines.push('');
  if (embeddings.models.size) {
    const http = memory.parse(await input('eval/memory/baseline-http.json'));
    if (!embeddings.models.has(http.model)) throw new Error('HTTP report model does not match the tracked recordings');
    lines.push(...memoryRows(http,'Recorded HTTP embedding retrieval'));
  } else lines.push('HTTP embedding results: not measured.');
  lines.push('', '*Small synthetic fixture sets give wide uncertainty. Retrieval recall and MRR use the related queries. The false-positive rate uses the novel queries.*');
  if (tracked.has('eval/baseline-heldout.json')) lines.push('', ...provenance(root));
  return lines.join('\n');
}

export async function updateResults(root: string, check: boolean) {
  const path = join(root,'README.md');
  const original = await readFile(path,'utf8');
  return syncRegion(original,await results(root),check,next=>writeFile(path,next));
}

export async function syncRegion(original:string, resultsText:string, check:boolean, save:(next:string)=>Promise<void>) {
  const from = original.indexOf(start);
  const to = original.indexOf(end);
  if (from < 0 || to < from || original.lastIndexOf(start) !== from || original.lastIndexOf(end) !== to)
    throw new Error('README must contain one ordered pair of results markers');
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const region = resultsText.replaceAll('\n',eol);
  const next = original.slice(0,from + start.length) + eol + eol + region + eol + eol + original.slice(to);
  if (next === original) return true;
  if (!check) await save(next);
  return !check;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) throw new Error('Usage: docs-results [--check]');
    if (!await updateResults(process.cwd(),args[0] === '--check')) {
      console.error('README results are out of date. Run npm run docs:results.');
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Could not generate README results');
    process.exitCode = 1;
  }
}
