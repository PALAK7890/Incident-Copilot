import type { RequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { GitHubClient } from '../github/client.js';
import { GitHubError } from '../github/error.js';
import { redactSecrets } from '../redact.js';
import { neutralizeMentions, renderMarkdown } from './markdown.js';

export type IssueWriter = Pick<GitHubClient,'createIssue'>;
const confirm = z.strictObject({confirm: z.literal(true)});
const scope = 'incident_id=$1 AND EXISTS (SELECT 1 FROM incidents WHERE id=$1 AND project_id=$2)';
const errors: Record<string,string> = {unauthorized:'github_unauthorized',forbidden:'github_forbidden',
  not_found:'github_repo_not_found',rate_limited:'github_rate_limited'};

export function createFollowup(db: Pool, writer?: IssueWriter): RequestHandler {
  return async (req,res) => {
    if (!confirm.safeParse(req.body).success) return res.status(400).json({error:'invalid_request'});
    const i = res.locals.incident;
    if (!writer) return res.status(409).json({error:'issues_not_configured'});
    if (!i.repo) return res.status(409).json({error:'no_github_repo'});
    const args = [i.id,res.locals.projectId];
    const {rows:[draft]} = await db.query(`UPDATE postmortems SET issue_lock_at=clock_timestamp(), issue_lock_token=gen_random_uuid()
      WHERE ` + scope + ` AND status='draft' AND github_issue_url IS NULL AND
      (issue_lock_at IS NULL OR issue_lock_at < now() - interval '60 seconds')
      RETURNING content, generated_by, issue_lock_token`,args);
    if (!draft) {
      const {rows:[row]} = await db.query('SELECT status,github_issue_url FROM postmortems WHERE ' + scope,args);
      if (row?.github_issue_url) return res.status(409).json({error:'already_created',url:row.github_issue_url});
      return res.status(409).json({error: row?.status === 'draft' ? 'in_progress' : 'not_ready'});
    }
    const owned = scope + ' AND issue_lock_token=$3', claim = [...args,draft.issue_lock_token];
    let issue: Awaited<ReturnType<IssueWriter['createIssue']>>;
    try {
      issue = await writer.createIssue(i.repo,{title: neutralizeMentions(redactSecrets('Postmortem: ' + i.title)).slice(0,256),
        body: renderMarkdown(draft.content,{incidentTitle:i.title,projectName:i.name,generatedBy:draft.generated_by,neutralize:true})});
    } catch (e) {
      await db.query('UPDATE postmortems SET issue_lock_at=NULL, issue_lock_token=NULL WHERE ' + owned,claim);
      const code = e instanceof GitHubError ? errors[e.code] : null;
      return res.status(code === 'github_rate_limited' ? 503 : 502).json({error:code ?? 'github_error'});
    }
    const saved = await db.query(`UPDATE postmortems SET github_issue_url=$4,github_issue_number=$5,
      issue_lock_at=NULL,issue_lock_token=NULL,updated_at=now() WHERE ` + owned,[...claim,issue.htmlUrl,issue.number]);
    if (!saved.rowCount) return res.status(409).json({error:'in_progress'});
    res.status(201).json({url:issue.htmlUrl,number:issue.number});
  };
}
