import type { GitHubCommit } from '../github/types.js';
import type { AnalysisFrame, StackEvidence } from './scoring.js';

type RiskKind = 'dependency_manifest' | 'config_file';
export type Nomination = 'stack_match' | 'risk_file';
export interface RiskEvidence { reason: RiskKind; files: string[] }
export type SuspectEvidence = StackEvidence | RiskEvidence;

export interface RankedSuspect extends Omit<GitHubCommit, 'files'> {
  nomination: Nomination;
  deterministicScore: number;
  score: number;
  rank: number;
  evidence: SuspectEvidence[];
}

const manifests = new Set(['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']);

export function classifyRiskFile(path: string): RiskKind | null {
  const segments = path.split('/');
  const name = segments.at(-1)!;
  if (manifests.has(name)) return 'dependency_manifest';
  if (name.startsWith('.env') || /\.(yml|yaml|toml|ini|conf)$/.test(name)
    || segments.includes('config') || segments.includes('configs')
    || /\.config\.(js|ts|mjs|cjs|json)$/.test(name) || /^tsconfig.*\.json$/.test(name)) return 'config_file';
  return null;
}

export function hasDependencyFrames(frames: AnalysisFrame[]) {
  return frames.some(frame => !frame.inApp && frame.file.includes('node_modules/'));
}

export function expansionScore(kind: RiskKind, dependencyFrames: boolean) {
  if (kind === 'config_file') return 0.05;
  return dependencyFrames ? 0.10 : 0.06;
}

export function expandCandidates({matched, commits, frames, topN}: {
  matched: RankedSuspect[]; commits: GitHubCommit[]; frames: AnalysisFrame[]; topN: number;
}): RankedSuspect[] {
  if (matched.length >= topN) return matched;
  const seen = new Set(matched.map(s => s.sha));
  const depFrames = hasDependencyFrames(frames);
  const additions: RankedSuspect[] = [];
  for (const {files, ...commit} of commits) {
    if (seen.has(commit.sha)) continue;
    seen.add(commit.sha);
    const byKind = new Map<RiskKind, Set<string>>();
    for (const {filename} of files) {
      const kind = classifyRiskFile(filename);
      if (!kind) continue;
      const group = byKind.get(kind) ?? new Set<string>();
      group.add(filename);
      byKind.set(kind, group);
    }
    if (!byKind.size) continue;
    const evidence = Array.from(byKind, ([reason, paths]) => ({reason, files: [...paths]}));
    const score = expansionScore(byKind.has('dependency_manifest') ? 'dependency_manifest' : 'config_file', depFrames);
    additions.push({...commit, evidence, score, deterministicScore: score, nomination: 'risk_file', rank: 0});
  }
  const time = (s: RankedSuspect) => s.committedAt === null ? -Infinity : Date.parse(s.committedAt);
  additions.sort((a, b) => b.score - a.score || time(b) - time(a) || (a.sha < b.sha ? -1 : Number(a.sha > b.sha)));
  return [...matched, ...additions.slice(0, topN - matched.length).map((s, i) => ({...s, rank: matched.length + i + 1}))];
}
