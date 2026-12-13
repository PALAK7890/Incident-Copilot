import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { minedSchema } from './mined/schema.js';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const text = z.string().min(1);
const syntheticSchema = z.object({
  id: text, title: text, tag: z.enum(['easy', 'hard', 'unanswerable']), bugClass: text,
  incident: z.object({ title: text, errorType: text, message: text }), stack: text,
  expectedCulprit: sha.nullable(),
  commits: z.array(z.object({
    sha, message: text, author: text, committedAt: z.iso.datetime({ offset: true }),
    files: z.array(z.object({ filename: text, status: text, patch: text })).min(1),
  })).min(1),
}).refine((s) => (s.expectedCulprit === null) === (s.tag === 'unanswerable'))
  .refine((s) => new Set(s.commits.map((c) => c.sha)).size === s.commits.length)
  .refine((s) => !s.expectedCulprit || s.commits.some((c) => c.sha === s.expectedCulprit));

// Public windows omit identity fields. Supply the scorer's nullable author only in memory.
export const scenarioSchema = z.union([syntheticSchema, minedSchema.transform(s => ({
  ...s, commits:s.commits.map(commit => ({...commit,author:null})),
}))]);

type Parsed = z.infer<typeof scenarioSchema>;
export type Scenario = Omit<Parsed,'commits'> & {
  commits: Parsed['commits'][number][];
  source?: z.infer<typeof minedSchema>['source'];
};

export async function loadScenarios(dir: string) {
  const names = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  if (!names.length) throw new Error('empty scenario directory');
  const scenarios: Scenario[] = [];
  const ids = new Set<string>();
  for (const name of names) {
    const scenario = scenarioSchema.parse(JSON.parse(await readFile(join(dir, name), 'utf8')));
    if (ids.has(scenario.id)) throw new Error('duplicate scenario id');
    ids.add(scenario.id);
    scenarios.push(scenario);
  }
  return scenarios;
}
