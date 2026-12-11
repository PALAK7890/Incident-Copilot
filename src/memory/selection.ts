export interface SimilarIncident {
  incidentId: string; title: string; status: 'open' | 'investigating' | 'resolved'; similarity: number; sameFingerprint: boolean;
  resolutionNote: string | null; fixCommitSha: string | null; resolvedAt: string | null; eventCount: number; lastSeen: string;
}
const recent = (a: Recurrence) => Date.parse(a.resolvedAt ?? a.lastSeen);
const newest = (a: Recurrence, b: Recurrence) => recent(b) - recent(a) || b.incidentId.localeCompare(a.incidentId);

export function selectSimilar(rows: SimilarIncident[], {k, minSimilarity}: {k: number; minSimilarity: number}) {
  return rows.filter(r => r.sameFingerprint || r.similarity >= minSimilarity).sort((a,b) => {
    if (a.sameFingerprint !== b.sameFingerprint) return a.sameFingerprint ? -1 : 1;
    if (a.sameFingerprint) return newest(a,b);
    return b.similarity - a.similarity || b.incidentId.localeCompare(a.incidentId);
  }).slice(0,k).map(r => ({...r, similarity: Number(r.similarity.toFixed(4))}));
}
type Recurrence = Pick<SimilarIncident, 'incidentId' | 'lastSeen' | 'resolvedAt' | 'sameFingerprint' | 'status'>;
export function regressionOf(rows: Recurrence[]) {
  const resolved = rows.filter(r => r.sameFingerprint && r.status === 'resolved');
  return resolved.sort((a, b) => {
    // Pre-migration resolutions have no timestamp. Prefer a known resolution time.
    if (Boolean(a.resolvedAt) !== Boolean(b.resolvedAt)) return a.resolvedAt ? -1 : 1;
    return newest(a, b);
  })[0]?.incidentId ?? null;
}
