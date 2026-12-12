// GET /incidents/:id from an SDK-reported seed error. Only the local checkout path was shortened.
export {default as recordedDetail} from './fixtures/incident-detail.json';

export function incident(id = 'incident-a', fields = {}) {
  return {id, message: 'Payment failed', fingerprint: 'signature-' + id, eventCount: 3, status: 'open',
    firstSeen: '2026-01-01T00:00:00Z', lastSeen: '2026-01-02T00:00:00Z', ...fields};
}
export function suspect(rank = 1, fields = {}) {
  return {rank, commitSha: 'a'.repeat(39) + rank, message: 'change payment handling', score: 0.8,
    author: null, committedAt: null, htmlUrl: null, deterministicScore: 0.8, finalScore: null, llmConfidence: null,
    llmReasoning: null, citations: null, evidence: [{frameIndex: 0, function: 'charge', file: 'payments.js', line: 18,
      matchedRepoPath: 'demo/src/payments.js', fileMatched: true, lineMatched: true}], ...fields};
}
export function detail(row = incident(), fields = {}) {
  return {...row, githubRepo: null, analysisStatus: 'done', analysisError: null, analyzedAt: null, llmStatus: 'skipped',
    llmSummary: null, llmRootCause: null, llmError: null, rankedAt: null, latestEvent: null, suspects: [], ...fields};
}
export const connection = {label: 'Payments', endpoint: 'https://api.example.test', apiKey: 'sample-only-not-a-key'};
