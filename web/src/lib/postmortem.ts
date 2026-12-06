export interface Action {title: string; priority: 'high' | 'medium' | 'low'; owner: string | null}
export interface DraftProse {summary: string; impact: string; rootCause: string; contributingFactors: string[]; actionItems: Action[]}
export type DraftStatus = 'pending' | 'running' | 'draft' | 'failed';
export interface Draft {
  status: DraftStatus; version: number; edited: boolean; generatedBy: 'llm' | 'template' | null; error: string | null;
  updatedAt: string; githubIssue: {url: string; number: number} | null;
  content: DraftProse & {timeline: {at: string; kind: string; text: string}[]} | null;
}
const object = (v: unknown): v is Record<string,unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === 'string';
export function validIssue(v: unknown): v is NonNullable<Draft['githubIssue']> {
  return object(v) && typeof v.number === 'number' && Number.isSafeInteger(v.number) && v.number > 0 &&
    string(v.url) && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/[1-9]\d*$/.test(v.url);
}
export function validDraft(v: unknown): v is Draft {
  if (!object(v) || !['pending','running','draft','failed'].includes(String(v.status)) ||
    !Number.isInteger(v.version) || typeof v.edited !== 'boolean' || !string(v.updatedAt) ||
    !(v.error == null || string(v.error)) || !(v.githubIssue == null || validIssue(v.githubIssue)) ||
    !(v.generatedBy == null || v.generatedBy === 'llm' || v.generatedBy === 'template')) return false;
  const c = v.content;
  if (c == null) return v.status !== 'draft';
  return object(c) && [c.summary,c.impact,c.rootCause].every(string) &&
    Array.isArray(c.contributingFactors) && c.contributingFactors.every(string) &&
    Array.isArray(c.timeline) && c.timeline.every(e => object(e) && [e.at,e.kind,e.text].every(string)) &&
    Array.isArray(c.actionItems) && c.actionItems.every(a => object(a) && string(a.title) &&
      ['high','medium','low'].includes(String(a.priority)) && (a.owner === null || string(a.owner)));
}

export const draftErrors = {
  no_postmortem: 'No postmortem exists yet.', not_resolved: 'Resolve the incident before generating a draft.',
  already_running: 'Draft generation is already in progress.', edited: 'Confirm before replacing an edited draft.',
  not_ready: 'The draft is still being prepared.', invalid_request: 'Check the draft fields and try again.',
  version_conflict: 'This draft changed since you opened it', issues_not_configured: 'Issue creation is disabled on this server.',
  no_github_repo: 'Connect a GitHub repository to this project first.', already_created: 'A follow-up issue already exists.',
  in_progress: 'Another request is creating the follow-up issue.', github_unauthorized: 'GitHub rejected the issue token.',
  github_forbidden: 'GitHub denied permission to create issues.', github_repo_not_found: 'GitHub could not find the repository.',
  github_rate_limited: 'GitHub reached its rate limit. Try again later.', github_error: 'GitHub could not create the issue.',
};
