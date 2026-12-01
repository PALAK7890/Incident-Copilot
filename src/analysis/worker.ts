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
