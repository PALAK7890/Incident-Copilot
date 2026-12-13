import { providers } from '../config/provider.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { analysisConfig } from '../analysis/config.js';
import { modeClient, modes, ReplayMissError } from './llm-modes.js';
import { compareToBaseline, formatReport, reportSchema, summarize } from './report.js';
import { evaluate } from './runner.js';
import { loadScenarios, scenarioSchema, type Scenario } from './scenarios.js';
import { existsSync } from 'node:fs';
import { baselinePath, readEvidence } from './mined/evidence.js';
import { minedGate } from './mined/summary.js';
import type { Funnel } from './mined/schema.js';

const usage = 'Usage: npm run eval -- [--mode=deterministic|replay|live|record] [--set=dev|heldout|mined|all] ' +
  '[--scenarios=dir] [--recordings=dir] [--out=file.md] [--baseline=file.json] [--min-top3=0..1] ' +
  '[--min-recall=0..1] [--weight=0..1] [--sweep]';
const number = z.string().trim().min(1).transform(Number).pipe(z.number().nonnegative());
const fraction = number.pipe(z.number().max(1));
const directories = {dev: 'eval/scenarios', heldout: 'eval/heldout'} as const;
type SetName = keyof typeof directories | 'mined';
type Report = z.infer<typeof reportSchema>;

export interface MinedInput {
  scenarios: Scenario[];
  funnel: Funnel;
  baseline: Report;
}

async function loadMined():Promise<MinedInput | null> {
  if (!existsSync(baselinePath)) return null;
  const baseline=reportSchema.parse(JSON.parse(await readFile(baselinePath,'utf8')));
  const {funnel,cases}=readEvidence();
  if (!cases.length || baseline.mode!=='deterministic' || baseline.headline.deterministic.n!==cases.length ||
      baseline.scenarios.length!==cases.length || cases.some((c,i)=>c.id!==baseline.scenarios[i]?.id))
    throw new Error('Inconsistent mined baseline');
  return {baseline, funnel, scenarios:cases.map(c=>scenarioSchema.parse(c))};
}

async function readBaseline(path: string, name: SetName, all: boolean) {
  const read = async (p: string) => JSON.parse(await readFile(p, 'utf8'));
  const input = await read(path);
  if (input.sets) return reportSchema.parse(input.sets[name]);
  if (all && name === 'heldout') return reportSchema.parse(await read(resolve(dirname(path), 'baseline-heldout.json')));
  return reportSchema.parse(input);
}

export async function runCli(args: string[], env = process.env, io = {
  log: (s: string) => console.log(s), error: (s: string) => console.error(s),
}, fetchImpl: typeof fetch = fetch, generatedAt?: string, minedInput = loadMined) {
  try {
    const { values } = parseArgs({ args, options: {
      mode: { type: 'string', default: 'deterministic' }, scenarios: { type: 'string' },
      set: {type: 'string', default: 'dev'},
      recordings: { type: 'string', default: 'eval/recordings' }, out: { type: 'string' }, baseline: { type: 'string' },
      'mined-gate': {type:'boolean'},
      'min-top3': { type: 'string' }, 'min-recall': {type: 'string'}, weight: { type: 'string' }, sweep: { type: 'boolean' },
    } });
    const set = z.enum(['dev', 'heldout', 'mined', 'all']).parse(values.set);
    if (values.sweep && (set === 'heldout' || set === 'mined')) { io.error('sweep is dev-only'); return 2; }
    if ((set === 'all' || set === 'mined') && values.scenarios) throw new Error('choose one set for a custom directory');
    const mode = z.enum(modes).parse(values.mode);
    if (values['mined-gate'] && (set!=='mined' || mode!=='deterministic')) throw new Error('invalid gate mode');
    const mined = set==='all' || set==='mined' ? await minedInput() : null;
    if (!mined && (set==='mined' || set==='all')) {
      io.log('Skipping mined evaluation: eval/baseline-mined.json is absent.');
      if (set==='mined') return 0;
    }
    if (mined && mode==='live') { io.error('Use record or replay for mined model review.'); return 2; }
    const config = analysisConfig(env);
    const { keyEnv } = providers[config.llmProvider];
    const apiKey = env[keyEnv]?.trim() ?? '';
    if ((mode === 'live' || mode === 'record') && !apiKey) {
      io.error(keyEnv + ' is required for live and record modes');
      return 2;
    }
    const weight = fraction.optional().parse(values.weight) ?? config.deterministicWeight;
    const minTop3 = fraction.optional().parse(values['min-top3']);
    const minRecall = fraction.optional().parse(values['min-recall']);
    const prices = { inPerMTok: number.optional().parse(env.EVAL_PRICE_IN_PER_MTOK || undefined),
      outPerMTok: number.optional().parse(env.EVAL_PRICE_OUT_PER_MTOK || undefined) };
    if (values.out && extname(values.out).toLowerCase() === '.json') throw new Error('markdown output required');
    const client = modeClient(mode, values.recordings, { ...config.llm, provider: config.llmProvider, apiKey, fetch: fetchImpl });
    const names: SetName[] = set === 'all' ? ['dev', 'heldout'] : [set];
    if (mined && set==='all') names.push('mined');
    const reports: Partial<Record<SetName, Report>> = {};
    const sections: string[] = [];
    const failures: string[] = [];
    for (const name of names) {
      const scenarios = name==='mined' ? mined!.scenarios : await loadScenarios(values.scenarios ?? directories[name]);
      if (name!=='mined' && scenarios.some(s=>s.tag==='mined')) {
        io.error('Use --set=mined for mined cases. The sweep is dev-only.'); return 2;
      }
      const sweep = Boolean(values.sweep && name === 'dev');
      if (sweep && values.scenarios) {
        const blind = new Set((await loadScenarios(directories.heldout)).map(s => s.id));
        if (scenarios.some(s => blind.has(s.id))) { io.error('sweep is dev-only'); return 2; }
      }
      if (apiKey && JSON.stringify(scenarios).includes(apiKey)) throw new Error('credential in scenario input');
      // Offline reports use the fixture window end so identical inputs produce identical artifacts.
      const timestamp = generatedAt ?? (mode === 'deterministic' || mode === 'replay'
        ? new Date(Math.max(...scenarios.flatMap(s => s.commits.map(c => Date.parse(c.committedAt))))).toISOString()
        : new Date().toISOString());
      const observations = await evaluate(scenarios, client, config, mode === 'replay' ? () => 0 : undefined);
      const report = summarize(observations, { mode, weight, prices, generatedAt: timestamp, sweep,
        funnel:name==='mined' ? mined!.funnel : undefined });
      const current = report.headline.blended;
      if (values.baseline) {
        const baseline = name==='mined' && set==='all' ? mined!.baseline : await readBaseline(values.baseline, name, set === 'all');
        report.baseline = {headline: baseline.headline, byTag: baseline.byTag, byBugClass: baseline.byBugClass};
        const comparison = compareToBaseline(current, baseline.headline.blended);
        if (!comparison.ok) failures.push(name + ': baseline regression in ' + comparison.regressions.join(', '));
      }
      const minimum = values['mined-gate'] ? Math.max(minTop3 ?? 0,minedGate(mined!.baseline.headline.deterministic.top3)) : minTop3;
      if (minimum !== undefined && current.top3 < minimum) failures.push(name + ': top 3 fell below the requested minimum');
      if (minRecall !== undefined && current.shortlistRecall! < minRecall) failures.push(name + ': shortlist recall fell below the requested minimum');
      reports[name] = report;
      sections.push(formatReport(report, {generatedAt: timestamp, set: name}));
    }
    const markdown = sections.join('\n');
    if (values.out) {
      const output = resolve(values.out);
      const jsonPath = output.slice(0, output.length - extname(output).length) + '.json';
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, markdown);
      await writeFile(jsonPath, JSON.stringify(set === 'all' ? {sets: reports} : reports[set], null, 2) + '\n');
    }
    io.log(markdown);
    failures.forEach(message => io.error(message));
    return failures.length ? 1 : 0;
  } catch (error) {
    io.error(error instanceof ReplayMissError ? 'replay_miss: no recording matches this prompt' :
      'Invalid evaluation configuration, scenario directory, recording, or report path.\n' + usage);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await runCli(process.argv.slice(2));
