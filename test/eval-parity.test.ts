import { runEmbeddingOnce } from '../src/memory/worker.js';
import { localEmbedder } from '../src/memory/embeddingClient.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { analysisConfig } from '../src/analysis/config.js';
import { runAnalysisOnce } from '../src/analysis/worker.js';
import { runRankingOnce } from '../src/ranking/worker.js';
import { rankCandidates } from '../src/ranking/scoring.js';
import { loadScenarios } from '../src/eval/scenarios.js';
import { evaluate } from '../src/eval/runner.js';
import { incidentFixture } from './support/incident-fixture.js';

test('E16 evaluation and production give the same ranking on the lock regression', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const scenario = (await loadScenarios('eval/scenarios')).find(s => s.id === '12-lock')!;
  const config = analysisConfig({ LLM_DETERMINISTIC_WEIGHT: '0.25' });
  const { db, project, request, detail } = await incidentFixture(t);
  const key = await project();
  const event = await request('/events', key, 'POST', { message: scenario.incident.message, stackTrace: scenario.stack });
  const { incidentId } = await event.json();
  const commits = scenario.commits.map(c => ({ ...c, htmlUrl: null }));
  const github = { async listCommits() { return commits; }, async getCommit(_repo: string, sha: string) {
    return commits.find(c => c.sha === sha)!;
  } };
  const llm = { async complete() { return JSON.stringify({summary:'Lock removed', suspects:[{
    commitSha:scenario.expectedCulprit, confidence:0.9, reasoning:'Concurrent appends', citations:[],
  }]}); } };
  await runAnalysisOnce({ db, github, config });
  await runEmbeddingOnce({ db, embedder: localEmbedder });
  await runRankingOnce({ db, github, config, llm });
  const result = await detail(key,incidentId);
  assert.equal(result.llmStatus, 'done');
  const [row] = await evaluate([scenario], llm, config);
  const ranked = rankCandidates({ candidates: row!.candidates, llmValue: row!.llmValue, weight: config.deterministicWeight });
  for (const [i, s] of ranked.entries()) {
    for (const field of ['rank','commitSha','deterministicScore','llmConfidence','finalScore'] as const) {
      assert.equal(result.suspects[i][field], s[field]);
    }
  }
  assert.equal(result.suspects.length,ranked.length);
  assert.equal(ranked[0]?.commitSha, scenario.expectedCulprit);
});
