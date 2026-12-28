import {priority} from './priority';
import type {Incident, IncidentDetail, Status} from './types';

function duration(ms: number) {
  const [size, unit] = ms >= 86400000 ? [86400000, 'day'] :
    ms >= 3600000 ? [3600000, 'hour'] : [60000, 'minute'];
  const count = Math.floor(ms / size);
  return count + ' ' + unit + (count === 1 ? '' : 's');
}

export function relativeTime(nowMs: number, iso: string) {
  const ms = nowMs - Date.parse(iso);
  if (!Number.isFinite(ms)) return 'unknown time';
  return ms < 60000 ? 'just now' : duration(ms) + ' ago';
}

export function spanText(firstIso: string, lastIso: string) {
  const ms = Date.parse(lastIso) - Date.parse(firstIso);
  if (!Number.isFinite(ms) || ms < 0) return 'an unknown period';
  return ms < 60000 ? 'under a minute' : duration(ms);
}

export interface Frame {
  functionName: string;
  file: string;
  line: number;
  column: number;
  inApp: boolean;
}
const library = (file: string) => /(^|\/)node_modules\//.test(file) || file.startsWith('node:');

// The API stores application frames without inApp. Recover omitted library rows
// from the redacted raw stack, keeping the server's normalized application paths.
export function eventFrames(event: IncidentDetail['latestEvent']): Frame[] {
  if (!event) return [];
  const stored: Frame[] = [];
  for (const value of event.frames) {
    if (!value || typeof value !== 'object') continue;
    const f = value as Partial<Frame>;
    if (typeof f.file !== 'string' || !Number.isSafeInteger(f.line) || !Number.isSafeInteger(f.column)) continue;
    stored.push({file: f.file, functionName: typeof f.functionName === 'string' && f.functionName || '<anonymous>',
      line: f.line!, column: f.column!, inApp: f.inApp ?? !library(f.file)});
  }
  const parsed: Frame[] = [];
  for (const raw of event.stackTrace.split('\n')) {
    const match = /^at (?:(.*?) \()?(.+?):(\d+):(\d+)\)?$/.exec(raw.trim());
    if (!match) continue;
    const file = match[2].replaceAll('\\', '/').replace(/^file:\/\//, '');
    parsed.push({file, functionName: match[1] || '<anonymous>', line: Number(match[3]),
      column: Number(match[4]), inApp: !library(file)});
  }
  return [true, false].flatMap(inApp => {
    const rows = stored.filter(f => f.inApp === inApp);
    return rows.length ? rows : parsed.filter(f => f.inApp === inApp);
  });
}

export const topAppFrame = (frames: Frame[]) => frames.find(f => f.inApp) ?? null;
export function whereSummary(frames: Frame[]) {
  const f = topAppFrame(frames);
  if (!f) return 'The stack trace has no application frames, so the failing code is inside a library or unknown.';
  const name = f.functionName === '<anonymous>' ? 'an anonymous function' : f.functionName;
  return name + ' in ' + f.file + ' at line ' + f.line;
}

// SDK paths can be relative to a service nested inside a monorepo.
// Only expand a path when the evidence for this exact frame agrees.
export function repositoryPath(frame: Frame, suspects: IncidentDetail['suspects']) {
  const paths = new Set<string>();
  for (const suspect of suspects) {
    for (const evidence of suspect.evidence) {
      if (!('file' in evidence) || evidence.file !== frame.file || evidence.line !== frame.line) continue;
      const path = evidence.matchedRepoPath;
      if (path === frame.file || path.endsWith('/' + frame.file)) paths.add(path);
    }
  }
  return paths.size === 1 ? [...paths][0] : frame.file;
}

export function githubFileUrl(repo: string | null | undefined, release: string | null | undefined,
  file: string, line?: number) {
  if (!repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ||
    !release || !/^[0-9a-f]{7,40}$/i.test(release) || /[\\\p{Cc}\p{Cs}]/u.test(file)) return null;
  const segments = file.split('/');
  if ([...repo.split('/'), ...segments].some(s => !s || s === '.' || s === '..')) return null;
  const anchor = line && Number.isInteger(line) && line > 0 ? '#L' + line : '';
  return 'https://github.com/' + repo + '/blob/' + release + '/' + segments.map(encodeURIComponent).join('/') + anchor;
}

export function nominationLabel(n?: string) {
  return n === 'stack_match' ? 'Changed the failing code' :
    n === 'risk_file' ? 'Changed config or dependencies' : 'Possible cause';
}
export const statusLabel = (status: Status) =>
  ({open: 'Open', investigating: 'Being investigated', resolved: 'Resolved'})[status];
export const strengthText = (score: number) => Math.round(score * 100) + '% match';
export const strengthHelp = "How closely this commit's changes overlap the failing code. It is not the chance that this commit caused the error.";

const rank = {urgent: 0, mid: 1, easy: 2};
export function needsAttention<T extends Incident>(incidents: T[], max = 3) {
  return incidents.filter(i => i.status !== 'resolved').sort((a, b) =>
    rank[priority(a)!] - rank[priority(b)!] || b.eventCount - a.eventCount ||
    Date.parse(b.lastSeen) - Date.parse(a.lastSeen) || a.id.localeCompare(b.id)).slice(0, max);
}

export function headline(incidents: Incident[]) {
  const rows = incidents.filter(i => i.status !== 'resolved');
  const urgent = rows.filter(i => priority(i) === 'urgent').length;
  if (!rows.length) return 'Nothing needs attention.';
  return rows.length + ' unresolved incident' + (rows.length === 1 ? '' : 's') +
    (urgent ? ', ' + urgent + ' urgent' : '') + '.';
}

const codeOnly = (value?: string | null) => value && /^[a-z][a-z0-9_]{0,47}$/i.test(value) ? value : 'unknown';
const failures = new Map([
  ['no_github_repo', 'This project has no GitHub repository connected, so commits cannot be checked.'],
  ['unauthorized', "GitHub rejected the server's token."],
  ['not_found', 'GitHub could not find the repository, or the token cannot see it.'],
  ['rate_limited', 'GitHub is limiting requests. Try Re-analyze in a few minutes.'],
  ['invalid_repo', 'The repository name on this project is not valid.'],
]);

export function suspectsReason(i: IncidentDetail, nowMs: number) {
  if (i.analysisStatus === 'pending' && nowMs - Date.parse(i.firstSeen) >= 120000)
    return {kind: 'clock', text: 'Still waiting for the commit check. If this does not change, the server may have it turned off (it needs a GitHub token).'};
  if (i.analysisStatus === 'pending' || i.analysisStatus === 'running')
    return {kind: 'clock', text: 'Checking recent commits.'};
  if (i.analysisStatus === 'failed') {
    const code = codeOnly(i.analysisError);
    return {kind: 'connection', text: failures.get(code) ?? 'The commit check failed (code: ' + code + ').'};
  }
  if (i.suspects.length) return null;
  return {kind: 'info', text: i.analysisStatus === 'done'
    ? 'No recent commit changed the failing code, or any config or dependency file, in the checked window.'
    : 'The commit check is unavailable.'};
}

export function modelReason(i: IncidentDetail) {
  if (!i.suspects.length || i.llmStatus === 'done') return null;
  if (i.llmStatus === 'pending' || i.llmStatus === 'running') return 'Model review in progress.';
  const suffix = ' Ranking uses file and line overlap only.';
  if (i.llmStatus === 'skipped') return (i.llmError === 'daily_limit'
    ? 'Model review is paused because the daily limit was reached.' : 'Model review is off.') + suffix;
  if (i.llmError === 'rate_limited') return 'The model provider is limiting requests.' + suffix;
  if (i.llmError === 'unauthorized') return "The model provider rejected the server's key." + suffix;
  return 'Model review failed (code: ' + codeOnly(i.llmError) + ').' + suffix;
}

export function similarReason(i: IncidentDetail) {
  if (i.embeddingStatus === 'pending' || i.embeddingStatus === 'running') return 'Looking for similar incidents.';
  if (i.embeddingStatus === 'failed') return 'Similar-incident search failed (code: ' + codeOnly(i.embeddingError) + ').';
  if (i.similar?.length) return null;
  if (i.embeddingStatus === 'skipped') return 'Similar-incident search is off.';
  return 'No similar past incidents in this project.';
}
