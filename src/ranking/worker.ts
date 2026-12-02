import { rankIncident, type RankingDeps } from './service.js';
import { claimNextForRanking, finishWithoutRanking } from './state.js';

export async function runRankingOnce(deps: RankingDeps) {
  const incident = await claimNextForRanking(deps.db);
  if (!incident) return null;
  try {
    await rankIncident(incident.id, deps);
  } catch {
    await finishWithoutRanking(deps.db, incident.id, 'failed', 'internal_error');
  }
  return incident.id;
}
