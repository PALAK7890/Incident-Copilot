import { providers } from '../config/provider.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { analysisConfig } from '../analysis/config.js';
import { modeClient, modes, ReplayMissError } from './llm-modes.js';
import { compareToBaseline, formatJson, formatReport, reportSchema, summarize } from './report.js';
import { evaluate } from './runner.js';
import { loadScenarios } from './scenarios.js';

const usage = 'Usage: npm run eval -- [--mode=deterministic|replay|live|record] [--scenarios=dir] [--recordings=dir] ' +
  '[--out=file.md] [--baseline=file.json] [--min-top3=0..1] [--weight=0..1] [--sweep]';
const number = z.string().trim().min(1).transform(Number).pipe(z.number().nonnegative());
const fraction = number.pipe(z.number().max(1));
export async function runCli(args: string[], env = process.env, io = {
  log: (s: string) => console.log(s), error: (s: string) => console.error(s),
}, fetchImpl: typeof fetch = fetch, generatedAt = new Date().toISOString()) {
  try {
    const { values } = parseArgs({ args, options: {
      mode: { type: 'string', default: 'deterministic' }, scenarios: { type: 'string', default: 'eval/scenarios' },
      recordings: { type: 'string', default: 'eval/recordings' }, out: { type: 'string' }, baseline: { type: 'string' },
      'min-top3': { type: 'string' }, weight: { type: 'string' }, sweep: { type: 'boolean' },
    } });
    const mode = z.enum(modes).parse(values.mode);
    const config = analysisConfig(env);
    const { keyEnv } = providers[config.llmProvider];
    const apiKey = env[keyEnv]?.trim() ?? '';
    if ((mode === 'live' || mode === 'record') && !apiKey) {
      io.error(keyEnv + ' is required for live and record modes');
      return 2;
    }
    const weight = fraction.optional().parse(values.weight) ?? config.deterministicWeight;
    const minimum = fraction.optional().parse(values['min-top3']);
    const prices = { inPerMTok: number.optional().parse(env.EVAL_PRICE_IN_PER_MTOK || undefined),
      outPerMTok: number.optional().parse(env.EVAL_PRICE_OUT_PER_MTOK || undefined) };
    const baseline = values.baseline ? reportSchema.parse(JSON.parse(await readFile(values.baseline, 'utf8'))) : null;
    const scenarios = await loadScenarios(values.scenarios);
    if (apiKey && JSON.stringify(scenarios).includes(apiKey)) throw new Error('credential in scenario input');
    if (values.out && extname(values.out).toLowerCase() === '.json') throw new Error('markdown output required');
    const client = modeClient(mode, values.recordings, { ...config.llm, provider: config.llmProvider, apiKey, fetch: fetchImpl });
    const observations = await evaluate(scenarios, client, config, mode === 'replay' ? () => 0 : undefined);
    const report = summarize(observations, { mode, weight, prices, generatedAt, sweep: values.sweep });
    const markdown = formatReport(report, { generatedAt });
    if (values.out) {
      const output = resolve(values.out);
      const jsonPath = output.slice(0, output.length - extname(output).length) + '.json';
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, markdown);
      await writeFile(jsonPath, JSON.stringify(formatJson(report), null, 2) + '\n');
    }
    io.log(markdown);
    const current = report.headline.blended;
    if (baseline) {
      const comparison = compareToBaseline(current, baseline.headline.blended);
      if (!comparison.ok) { io.error('Baseline regression in ' + comparison.regressions.join(', ')); return 1; }
    }
    if (minimum !== undefined && current.top3 < minimum) { io.error('Top 3 fell below the requested minimum'); return 1; }
    return 0;
  } catch (error) {
    io.error(error instanceof ReplayMissError ? 'replay_miss: no recording matches this prompt' :
      'Invalid evaluation configuration, scenario directory, recording, or report path.\n' + usage);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await runCli(process.argv.slice(2));
