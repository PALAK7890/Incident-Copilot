export interface ChangedFile {
  filename: string;
  status: string;
  patch?: string;
}

export interface GitHubCommit {
  sha: string;
  files: ChangedFile[];
  message: string;
  author: string | null;
  committedAt: string | null;
  htmlUrl: string | null;
}

export interface CommitWindow {
  sha?: string;
  since: string;
  until: string;
  perPage: number;
}

export interface GitHubSource {
  listCommits(repo: string, window: CommitWindow): Promise<{ sha: string }[]>;
  getCommit(repo: string, sha: string): Promise<GitHubCommit>;
}
