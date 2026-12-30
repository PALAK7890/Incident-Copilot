export type Status = 'open' | 'investigating' | 'resolved';
export interface Incident {
  id: string;
  fingerprint: string;
  message: string;
  status: Status;
  firstSeen: string;
  lastSeen: string;
  service?:string|null;
  dependencies?:string[];
  environment?:string|null;
  release?:string|null;
  resolvedAt?:string|null;
  samples?:{at:string;count:number}[];
  eventCount: number;
}
interface Evidence {
  frameIndex: number;
  function: string;
  file: string;
  line: number;
  matchedRepoPath: string;
  fileMatched: boolean;
  lineMatched: boolean;
}
export interface Suspect {
  rank: number;
  commitSha: string;
  message: string;
  score: number;
  deterministicScore: number;
  finalScore: number | null;
  llmConfidence: number | null;
  llmReasoning: string | null;
  evidence: (Evidence | {reason: 'dependency_manifest' | 'config_file'; files: string[]})[];
  nomination?: string;
  author: string | null;
  committedAt: string | null;
  htmlUrl: string | null;
  citations: {file: string; line?: number}[] | null;
}
export interface SimilarIncident {
  incidentId: string;
  title: string;
  status: Status;
  similarity: number;
  sameFingerprint: boolean;
  resolutionNote: string | null;
  fixCommitSha: string | null;
  resolvedAt: string | null;
  eventCount: number;
  lastSeen: string;
}
export interface IncidentDetail extends Incident {
  postmortemStatus?: import('./postmortem').DraftStatus | null;
  githubRepo?: string | null;
  suspects: Suspect[];
  embeddingStatus?: string;
  embeddingError?: string | null;
  regressionOf?: string | null;
  similar?: SimilarIncident[];
  resolutionNote?: string | null;
  fixCommitSha?: string | null;
  resolvedAt?: string | null;
  analysisStatus: string;
  analysisError: string | null;
  analyzedAt: string | null;
  llmStatus: string;
  llmSummary: string | null;
  llmRootCause: string | null;
  llmError: string | null;
  rankedAt: string | null;
  latestEvent: {
    id: string;
    message: string;
    stackTrace: string;
    createdAt: string;
    frames: unknown[];
    release: string | null;
    environment: string | null;
  } | null;
}
export interface Connection { account?: boolean; id: string; label: string; endpoint: string; apiKey: string }
interface Island { id: string; label: string; incidents: Incident[] }
export interface Selection { projectId: string; id: string }
export interface WorldModel { islands: Island[]; detail: IncidentDetail | null; selection: Selection | null }
