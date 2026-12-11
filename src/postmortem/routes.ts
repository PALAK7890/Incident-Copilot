import express from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { cleanProse, proseSchema } from './schema.js';
import { renderMarkdown } from './markdown.js';
import { createFollowup, type IssueWriter } from './issues.js';

const enqueue = z.strictObject({overwrite: z.boolean().optional()});
const edit = z.strictObject({content: proseSchema, expectedVersion: z.number().int().nonnegative()});
const fields = `status, version, edited, generated_by AS "generatedBy", content, error,
  CASE WHEN github_issue_url IS NOT NULL THEN json_build_object('url',github_issue_url,'number',github_issue_number)
  END AS "githubIssue", updated_at AS "updatedAt"`;
const scope = 'incident_id=$1 AND EXISTS (SELECT 1 FROM incidents WHERE id=$1 AND project_id=$2)';

export function registerPostmortemRoutes(router: express.Router, db: Pool, issues?: IssueWriter) {
  const path = '/incidents/:id/postmortem';
  router.use([path,path+'.md'], async (req, res, next) => {
    const incident = (await db.query(`SELECT i.id,i.status,i.message AS title,p.name,p.github_repo AS repo
      FROM incidents i JOIN projects p ON i.project_id=p.id WHERE i.id=$1 AND p.id=$2`,
      [req.params.id,res.locals.projectId])).rows[0];
    if (!incident) return res.status(404).json({error: 'Incident not found'});
    res.locals.incident = incident;
    next();
  }, express.json({limit: '64kb'}));

  router.post(path, async (req, res) => {
    const parsed = enqueue.safeParse(req.body === undefined && !Number(req.get('content-length')) && !req.get('transfer-encoding') ? {} : req.body);
    if (!parsed.success) return res.status(400).json({error: 'invalid_request'});
    const incident = res.locals.incident;
    if (incident.status !== 'resolved') return res.status(409).json({error: 'not_resolved'});
    const result = await db.query(`INSERT INTO postmortems (incident_id,status)
      SELECT id,'pending' FROM incidents WHERE id=$1 AND project_id=$2 AND status='resolved'
      ON CONFLICT (incident_id) DO UPDATE SET status='pending', edited=false, error=NULL,
      input_hash=CASE WHEN postmortems.edited THEN NULL ELSE postmortems.input_hash END, updated_at=now()
      WHERE postmortems.status NOT IN ('pending','running') AND (NOT postmortems.edited OR $3)
      RETURNING status`, [incident.id,res.locals.projectId,parsed.data.overwrite === true]);
    if (result.rowCount) return res.status(202).json(result.rows[0]);
    const {rows: [row]} = await db.query('SELECT edited FROM postmortems WHERE ' + scope,[incident.id,res.locals.projectId]);
    res.status(409).json({error: row?.edited ? 'edited' : 'already_running'});
  });

  const getPostmortem: express.RequestHandler = async (req,res) => {
    const i = res.locals.incident;
    const {rows: [row]} = await db.query('SELECT ' + fields + ' FROM postmortems WHERE ' + scope,[i.id,res.locals.projectId]);
    if (!row) return res.status(404).json({error:'no_postmortem'});
    if (req.route.path === path + '.md') {
      if (row.status !== 'draft' || !row.content) return res.status(404).json({error:'no_postmortem'});
      return res.attachment('incident-' + i.id + '-postmortem.md').type('text/markdown').send(renderMarkdown(row.content,
        {incidentTitle:i.title,projectName:i.name,generatedBy:row.generatedBy,neutralize:false}));
    }
    res.json(row);
  };
  router.get(path, getPostmortem);
  router.get(path + '.md', getPostmortem);

  router.put(path, async (req,res) => {
    const body = edit.safeParse(req.body);
    if (!body.success) return res.status(400).json({error:'invalid_request'});
    const args = [res.locals.incident.id,res.locals.projectId];
    const result = await db.query(`UPDATE postmortems SET content=$3::jsonb || jsonb_build_object('timeline',content->'timeline'),
      edited=true, version=version+1, updated_at=now() WHERE ` + scope + " AND status='draft' AND version=$4::bigint RETURNING " + fields,
      [...args,cleanProse(body.data.content),body.data.expectedVersion]);
    if (result.rowCount) return res.json(result.rows[0]);
    const {rows: [row]} = await db.query('SELECT status,version FROM postmortems WHERE ' + scope,args);
    if (!row) return res.status(404).json({error:'no_postmortem'});
    if (row.status !== 'draft') return res.status(409).json({error:'not_ready'});
    res.status(409).json({error:'version_conflict',currentVersion:row.version});
  });
  router.post(path + '/issues', createFollowup(db,issues));
}
