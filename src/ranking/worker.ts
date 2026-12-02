import { whileClaimed } from '../worker-lease.js';
import { rankIncident, type RankingDeps } from './service.js';
import { claimNextForRanking, finishWithoutRanking } from './state.js';

export async function runRankingOnce(deps: RankingDeps) {
  const incident = await claimNextForRanking(deps.db);
  if (!incident) return null;
  await whileClaimed(deps.db, incident.worker_token, incident.id, async () => {
    try {
      await rankIncident(incident.id, deps, incident.worker_token);
    } catch {
      await finishWithoutRanking(deps.db, incident.id, 'failed', 'internal_error', incident.worker_token);
    }
  });
  return incident.id;
}
