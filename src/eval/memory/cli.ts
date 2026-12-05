import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { defaultThresholds } from '../../memory/config.js';
import { loadFixtures, type SetName } from './fixtures.js';
import { pickThreshold, thresholds } from './metrics.js';
import { evalEmbedder, modes } from './modes.js';
import { formatReport, type MemoryReport } from './report.js';
import { prepareQueries, evaluate } from './retrieve.js';

export async function runCli(args: string[], env = process.env, io = {log: console.log, error: console.error}, transport = fetch) {
  try {
    const { values } = parseArgs({ args, options: {
      set: {type:'string', default:'all'}, embedder: {type:'string', default:'local'}, sweep: {type:'boolean'},
      ci: {type:'boolean'}, out: {type:'string'}, recordings: {type:'string', default:'eval/recordings-embed'},
    }});
    const set = z.enum(['all','dev','heldout']).parse(values.set);
    const mode = z.enum(modes).parse(values.embedder);
    if (values.ci && (set !== 'all' || mode !== 'local')) throw new Error('ci_requires_both_local_sets');
    if (set === 'heldout' && values.sweep) { io.error('Threshold sweeps require the dev set'); return 2; }
    if ((mode === 'live' || mode === 'record') && !env.EMBEDDING_API_KEY?.trim()) {
      io.error('EMBEDDING_API_KEY is required for live and record modes'); return 2;
    }
    if (values.out && extname(values.out).toLowerCase() === '.json') throw new Error('markdown_output_required');
    const embedder = evalEmbedder(mode, env, values.recordings!, transport);
    const report: MemoryReport = {model: embedder.model, sets: {}};
    const selected: SetName[] = set === 'all' ? ['dev','heldout'] : [set];
    for (const name of selected) {
      const queries = await prepareQueries(await loadFixtures(name), embedder);
      report.sets[name] = evaluate(queries, defaultThresholds[mode === 'local' ? 'local' : 'http']);
      if (values.sweep && name === 'dev') {
        report.devSweep = thresholds.map(t => evaluate(queries,t));
        report.devChoice = pickThreshold(report.devSweep);
      }
    }
    const md = formatReport(report);
    if (values.out) {
      await mkdir(dirname(values.out), {recursive: true});
      await writeFile(values.out, md);
      const jsonPath = values.out.slice(0, values.out.length - extname(values.out).length) + '.json';
      await writeFile(jsonPath, JSON.stringify(report,null,2) + '\n');
    }
    io.log(md);
    if (values.ci) {
      const floors = {dev: 0.70, heldout: 0.57};
      for (const name of selected) {
        const r = report.sets[name]!;
        if (r.recallAt3 < floors[name] || r.mrr < floors[name] || r.falsePositiveRate > 0.05) {
          io.error('Memory retrieval gate failed for ' + name);
          return 1;
        }
      }
    }
    return 0;
  } catch (error) {
    io.error(error instanceof Error && error.message === 'replay_miss' ? 'replay_miss' : 'Invalid memory evaluation settings, fixture, recording or output.');
    return 2;
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await runCli(process.argv.slice(2));
