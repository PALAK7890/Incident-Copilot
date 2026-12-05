import { fingerprint, parseStack } from '../../fingerprint.js';
import { type Embedder } from '../../memory/embeddingClient.js';
import { selectSimilar, type SimilarIncident } from '../../memory/selection.js';
import { buildEmbeddingText, cosineSimilarity } from '../../memory/vector.js';
import type { Fixture } from './fixtures.js';
import { falsePositiveRate, mrr, recallAtK } from './metrics.js';

interface Query { expectedGroup: string | null; rows: SimilarIncident[]; groups: Map<string,string> }
export async function prepareQueries(fixtures: Fixture[], embedder: Embedder): Promise<Query[]> {
  const queries: Query[] = [];
  async function encode(entry: Fixture['queries'][number] | Fixture['history'][number]) {
    const frames = parseStack(entry.stack);
    const text = buildEmbeddingText({...entry, frames});
    return { vector: await embedder.embed(text), fp: fingerprint(entry.message, entry.stack, frames) };
  }
  for (const fixture of fixtures) {
    const history = [];
    const groups = new Map<string,string>();
    for (const entry of fixture.history) {
      history.push({entry, ...await encode(entry)});
      groups.set(entry.id, entry.group);
    }
    for (const query of fixture.queries) {
      const {vector, fp} = await encode(query);
      const rows = history.map(({entry, vector: past, fp: identity}) => ({
        incidentId: entry.id, title: entry.message, status: entry.status,
        sameFingerprint: fp === identity, similarity: fp === identity ? 1 : cosineSimilarity(vector, past),
        resolutionNote: entry.resolutionNote ?? null, fixCommitSha: null,
        eventCount: 1, lastSeen: '2000-01-01T00:00:00Z', resolvedAt: null,
      })).sort((a,b) => b.similarity - a.similarity || b.incidentId.localeCompare(a.incidentId));
      queries.push({ expectedGroup: query.expectedGroup, groups,
        rows: [...rows.filter(r => r.sameFingerprint), ...rows.filter(r => !r.sameFingerprint).slice(0,20)] });
    }
  }
  return queries;
}
export function evaluate(queries: Query[], threshold: number) {
  const ranks: (number | null)[] = [], flags: boolean[] = [];
  for (const { expectedGroup, groups, rows } of queries) {
    const found = selectSimilar(rows, {k: 3, minSimilarity: threshold});
    if (expectedGroup === null) flags.push(found.length > 0);
    else {
      const index = found.findIndex(row => groups.get(row.incidentId) === expectedGroup);
      ranks.push(index < 0 ? null : index + 1);
    }
  }
  return { threshold, related: ranks.length, novel: flags.length, recallAt3: recallAtK(ranks,3),
    mrr: mrr(ranks), falsePositiveRate: falsePositiveRate(flags) };
}
