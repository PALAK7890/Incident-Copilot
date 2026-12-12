import React, {useCallback, useEffect, useState} from 'react';
import {pollErrorMessage} from '../lib/api';
import {createPoller} from '../lib/poller';
import {Notice} from './Notice';
import {ScrollableArea} from '@astryxdesign/core/ScrollableArea';
import {DraftEditor} from './DraftEditor';

const generationErrors = {
  daily_limit:'Daily model limit reached.', invalid_response:'The model returned an invalid response.',
  prompt_too_large:'The recorded facts exceeded the prompt limit.', unauthorized:'The model provider rejected the credential.',
  rate_limited:'The model provider reached its rate limit.', timeout:'The model request timed out.',
};

export function PostmortemPanel({incident, client}) {
  const id = incident.id;
  const [draft,setDraft] = useState(null), [local,setLocal] = useState(null);
  const [status,setStatus] = useState(incident.postmortemStatus || null), [busy,setBusy] = useState(false);
  const [error,setError] = useState(null), [dirty,setDirty] = useState(false);
  const [confirm,setConfirm] = useState(''), [timedOut,setTimedOut] = useState(false);
  const accept = useCallback(row => {
    setDraft(row); setStatus(row.status); setError(null); setDirty(false);
    if (row.status === 'draft') {
      const {timeline,...prose} = row.content;
      setLocal(prose);
    }
  },[]);
  const polling = status === 'running' || status === 'pending';
  useEffect(() => {
    if (!status && incident.postmortemStatus) setStatus(incident.postmortemStatus);
  },[incident.postmortemStatus,status]);
  useEffect(() => {
    if (status !== 'draft' || draft?.status === 'draft') return;
    let active = true;
    client.getDraft(id).then(row => active && accept(row)).catch(e => active && setError(e));
    return () => { active = false; };
  },[id,client,accept,status,draft?.status]);
  useEffect(() => {
    if (!polling || timedOut) return;
    let active = true;
    const poller = createPoller(async () => {
      const row = await client.getDraft(id);
      if (active) accept(row);
    }, {
      intervalMs: 3000,
      onError: (failure, delay) => setError(Object.assign(new Error(pollErrorMessage(failure, delay)), {failedAt: Date.now()})),
    });
    function stop() { active = false; poller.stop(); }
    const deadline = setTimeout(() => { stop(); setTimedOut(true); setError(null); },120000);
    return () => { stop(); clearTimeout(deadline); };
  },[polling,timedOut,id,client,accept]);

  async function act(fn) {
    setBusy(true); setError(null); setConfirm('');
    try {
      await fn();
    } catch (e) {
      if (e.code === 'already_created' && e.existingIssue)
        setDraft(current => current && {...current, githubIssue:e.existingIssue});
      setError(e);
    } finally { setBusy(false); }
  }
  const reload = () => act(async () => { accept(await client.getDraft(id)); setTimedOut(false); });
  const generate = overwrite => act(async () => {
    await client.generateDraft(id,overwrite); setTimedOut(false); setStatus('pending');
  });
  async function download() {
    const url = URL.createObjectURL(await client.downloadDraft(id));
    const link = document.createElement('a'); link.href=url; link.download='incident-' + id + '-postmortem.md';
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url),0);
  }
  const issue = draft?.githubIssue;
  const repository = incident.githubRepo?.trim();
  return <section aria-label="Postmortem" className="postmortem"><h3>Postmortem</h3>
    {(!status || status === 'failed') && <>{status === 'failed' && <Notice title="Draft generation failed."/>}
      <button disabled={busy} onClick={() => generate(false)}>Generate draft</button></>}
    {polling && <Notice title={timedOut ? 'The worker is still working on this draft.' : status === 'pending' ? 'Waiting to start the draft.' : 'Writing the draft.'} action={timedOut && <button disabled={busy} onClick={reload}>Check again</button>}/>}
    {status === 'draft' && !local && !error && <p>Loading the saved draft…</p>}
    {status === 'draft' && local && <>
      {draft.generatedBy === 'template' && <Notice kind="document" title="Template draft"
        message={'This draft was built from recorded facts only. Fill in the analysis yourself or regenerate later.' +
          (draft.error ? ' ' + (generationErrors[draft.error] ?? 'The model could not generate this draft.') : '')}/>}
      <form onSubmit={e => { e.preventDefault(); act(async () => accept(await client.saveDraft(id,local,draft.version))); }}>
        <ScrollableArea className="editor-scroll" label="Postmortem editor" overscroll="contain"><DraftEditor value={local} disabled={busy} change={v => {setLocal(v); setDirty(true); setConfirm('');}} timeline={draft.content.timeline}/></ScrollableArea>
        <button className="primary" disabled={busy || !dirty}>Save draft</button>
      </form>
      <div className="actions">
        <button disabled={busy} onClick={() => draft.edited || dirty ? setConfirm('overwrite') : generate(false)}>Regenerate</button>
        <button disabled={busy || dirty} onClick={() => act(download)}>Download Markdown</button>
        <button disabled={busy || dirty || !!issue || !repository} onClick={() => setConfirm('issue')}>Create GitHub issue</button>
      </div>
      {!repository && !issue && <Notice kind="connection" title="Repository required" message="Connect a GitHub repository to this project to create a follow-up issue."/>}
      {dirty && <Notice kind="document" title="Unsaved draft" message="Save your edits before downloading or sharing."/>}
      {issue && <a href={issue.url} target="_blank" rel="noreferrer">View GitHub issue #{issue.number}</a>}
      {confirm && (confirm !== 'issue' || repository) && <div>{confirm === 'issue' ? <><p>Create a follow-up issue in {repository}?
        {' '}The issue will be visible to everyone who can see this repository.</p>
        <button disabled={busy} onClick={() => act(async () => {
          const githubIssue = await client.createIssue(id); setDraft(d => ({...d,githubIssue}));
        })}>Confirm issue creation</button></> : <><p>Replace the edited draft with a newly generated draft?</p>
        <button disabled={busy} onClick={() => generate(true)}>Replace edited draft</button></>}
        <button disabled={busy} onClick={() => setConfirm('')}>Cancel</button></div>}
    </>}
    {error && <Notice key={error.failedAt} role="alert" kind="conflict" title={error.code === 'version_conflict' ? 'Draft version conflict' : 'Draft unavailable'}
      message={error.message} action={<button disabled={busy} onClick={reload}>Reload draft</button>}/>}
  </section>;
}
