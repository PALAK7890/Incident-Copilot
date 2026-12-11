import { retentionDays } from '../config/operations.js';
import { retentionTask } from '../retention/schedule.js';
import { runPostmortemOnce } from '../postmortem/generate.js';
import { postmortemLimit } from '../postmortem/config.js';
import { runEmbeddingOnce } from '../memory/worker.js';
import type { Embedder } from '../memory/embeddingClient.js';
import { whileClaimed } from '../worker-lease.js';
import type { LlmClient } from '../llm/client.js';
import { runRankingOnce } from '../ranking/worker.js';
import { analysisConfig } from './config.js';
import { analyzeIncident, type AnalysisDeps } from './service.js';
import { claimNextIncident } from './state.js';
import { failAnalysis } from './store.js';

export async function runAnalysisOnce(deps: AnalysisDeps) {
  const incident = await claimNextIncident(deps.db);
  if (!incident) return null;
  await whileClaimed(deps.db, incident.worker_token, incident.id, async () => {
    try {
      await analyzeIncident(incident.id, deps, incident.worker_token);
    } catch (error) {
      await failAnalysis(deps.db, incident.id, 'analysis_failed', incident.worker_token);
      throw error;
    }
  });
  return incident.id;
}

export function startWorker({ db, github, config = analysisConfig(), llm = null, embedder, clock }:
  Omit<AnalysisDeps, 'github'> & { github?: AnalysisDeps['github']; llm?: LlmClient | null; embedder: Embedder; clock?: () => Date }) {
  if (config.pollMs === 0) return async () => {};
  const stages = new Map<string, () => Promise<unknown>>([
    ['retention', retentionTask({db, days: retentionDays(), clock})],
    ['postmortem', () => runPostmortemOnce({db, llm, config: {dailyLimit: postmortemLimit(),
      model: config.llm.model, maxChars: config.llm.maxPromptChars}})],
    ['embedding', () => runEmbeddingOnce({ db, embedder })],
  ]);
  if (github) {
    stages.set('analysis', () => runAnalysisOnce({ db, github, config }));
    stages.set('ranking', () => runRankingOnce({ db, github, config, llm }));
  }
  const active = new Map<string, Promise<unknown>>();
  const timer = setInterval(() => {
    for (const [stage, run] of stages) {
      if (active.has(stage)) continue;
      active.set(stage, run().catch(() => console.error('Incident ' + stage + ' worker failed'))
        .finally(() => active.delete(stage)));
    }
  }, config.pollMs);
  return async () => {
    clearInterval(timer);
    await Promise.all(active.values());
  };
}
