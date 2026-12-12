export const now = Date.parse('2026-01-01T00:02:00Z');
export const checks = [
  [{analysisStatus:'pending',firstSeen:'2026-01-01T00:00:00.001Z'},'Checking recent commits.'],
  [{analysisStatus:'pending'},'Still waiting for the commit check. If this does not change, the server may have it turned off (it needs a GitHub token).'],
  [{analysisStatus:'running'},'Checking recent commits.'],
  [{analysisStatus:'running',firstSeen:'2026-01-01T00:01:59Z'},'Checking recent commits.'],
  ...[
    ['no_github_repo','This project has no GitHub repository connected, so commits cannot be checked.'],
    ['unauthorized',"GitHub rejected the server's token."],
    ['not_found','GitHub could not find the repository, or the token cannot see it.'],
    ['rate_limited','GitHub is limiting requests. Try Re-analyze in a few minutes.'],
    ['invalid_repo','The repository name on this project is not valid.'],
    ['http_error','The commit check failed (code: http_error).'],
    ['raw text should never appear','The commit check failed (code: unknown).'],
  ].map(([analysisError,text])=>[{analysisStatus:'failed',analysisError},text]),
  [{analysisStatus:'done'},'No recent commit changed the failing code, or any config or dependency file, in the checked window.'],
  [{analysisStatus:'skipped'},'The commit check is unavailable.'],
];
const suffix=' Ranking uses file and line overlap only.';
export const reviews = [
  [{llmStatus:'pending'},'Model review in progress.'],
  [{llmStatus:'running'},'Model review in progress.'],
  [{llmStatus:'skipped',llmError:'daily_limit'},'Model review is paused because the daily limit was reached.'+suffix],
  [{llmStatus:'skipped'},'Model review is off.'+suffix],
  [{llmStatus:'failed',llmError:'rate_limited'},'The model provider is limiting requests.'+suffix],
  [{llmStatus:'failed',llmError:'unauthorized'},"The model provider rejected the server's key."+suffix],
  [{llmStatus:'failed',llmError:'timeout'},'Model review failed (code: timeout).'+suffix],
];
export const searches = [
  [{embeddingStatus:'pending'},'Looking for similar incidents.'],
  [{embeddingStatus:'running'},'Looking for similar incidents.'],
  [{embeddingStatus:'failed',embeddingError:'bad_response'},'Similar-incident search failed (code: bad_response).'],
  [{embeddingStatus:'done'},'No similar past incidents in this project.'],
  [{embeddingStatus:'skipped'},'Similar-incident search is off.'],
];
export const internal = /nomination|risk_file|stack_match|deterministic|shortlist|fingerprint|embedding/i;
