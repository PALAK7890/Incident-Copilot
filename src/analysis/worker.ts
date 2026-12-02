import type { LlmClient } from '../llm/client.js';
import { runRankingOnce } from '../ranking/worker.js';
import { analysisConfig } from './config.js';
import { analyzeIncident, type AnalysisDeps } from './service.js';
import { claimNextIncident } from './state.js';
import { failAnalysis } from './store.js';

export async function runAnalysisOnce(deps: AnalysisDeps) {
  const incident = await claimNextIncident(deps.db);
  if (!incident) return null;
  try {
    await analyzeIncident(incident.id, deps);
  } catch (error) {
    await failAnalysis(deps.db, incident.id, 'analysis_failed');
    throw error;
  }
  return incident.id;
}

export function startWorker(deps: AnalysisDeps & { llm?: LlmClient | null }) {
  const config = deps.config ?? analysisConfig();
  if (config.pollMs === 0) return async () => {};

  let active: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (active) return;
    active = runAnalysisOnce({ ...deps, config })
      .catch(() => console.error('Incident analysis worker failed'))
      .then(async () => { await runRankingOnce({ ...deps, config, llm: deps.llm ?? null }); })
      .catch(() => console.error('Incident ranking worker failed'))
      .finally(() => { active = undefined; });
  }, config.pollMs);

  return async () => {
    clearInterval(timer);
    await active;
  };
}
