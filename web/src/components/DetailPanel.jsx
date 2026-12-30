import React, {useState} from 'react';
import {FixReview} from './FixReview';
import {IncidentStory,errorType} from './IncidentStory';
import {Cause,History,LikelyCause} from './Causes';
import {statusLabel,suspectsReason} from '../lib/plain';
import {PostmortemPanel} from './PostmortemPanel';
import {priorityFilter} from '../lib/priority';
import {Priority} from './Priority';
import {Notice} from './Notice';
import {ScrollableArea} from '@astryxdesign/core/ScrollableArea';

function stageLabel(value) {
  return ({pending:'Waiting to start',running:'In progress',done:'Complete',failed:'Could not finish',
    skipped:'Skipped'})[value] ?? 'Not reported';
}

export function DetailPanel({incident, label, onAction, onClose, client, now = Date.now()}) {
  const [pending, setPending] = useState(false), [error, setError] = useState('');
  const [note, setNote] = useState(''), [sha, setSha] = useState('');
  async function act(kind, ...args) {
    setPending(true); setError('');
    try { await onAction(kind, ...args); }
    catch (failure) { setError(failure.code === 'conflict' ? 'Analysis is already running' : failure.message); }
    finally { setPending(false); }
  }
  function resolve() {
    const fixCommitSha = sha.trim();
    if (fixCommitSha && !/^[0-9a-f]{7,40}$/i.test(fixCommitSha)) {
      setError('Enter a fix commit SHA with 7 to 40 hexadecimal characters.');
      return;
    }
    const body = { ...(note.trim() && {note: note.trim()}), ...(fixCommitSha && {fixCommitSha}) };
    return Object.keys(body).length ? act('resolveIncident', body) : act('resolveIncident');
  }
  const suspects = [...incident.suspects].sort((a, b) => a.rank - b.rank);
  const more = suspectsReason(incident,now) ? suspects : suspects.slice(1);
  return <aside className="panel detail" aria-label="Incident detail">
    <div className="section-head"><h2>Incident detail</h2><button onClick={onClose} aria-label="Close incident detail">Close</button></div>
    <ScrollableArea label="Incident detail content" overscroll="contain" className="panel-body">
      <h3 className="error-title">{incident.message.length > 200 ? incident.message.slice(0,200) + '…' : incident.message}</h3>
      <div className="incident-status"><strong>{statusLabel(incident.status)}</strong>
        <Priority level={priorityFilter(incident)}/></div>
      <IncidentStory incident={incident} label={label} now={now}/>
      {incident.status === 'resolved' && (incident.resolutionNote || incident.fixCommitSha) &&
        <section aria-label="Resolution">
          <h3>Resolution</h3>
          {incident.resolutionNote && <p>{incident.resolutionNote}</p>}
          {incident.fixCommitSha && <p>Fix commit <code>{incident.fixCommitSha}</code></p>}
        </section>}
      <LikelyCause incident={incident} top={suspects[0]} now={now}/>
      <History incident={incident}/>
      {client?.suggestFix && <FixReview incident={incident} demo={client.demo} onAction={onAction}/>}
      <section aria-label="Actions"><h3>Actions</h3>
      {incident.status !== 'resolved' && <div className="resolution-fields">
        <label>What fixed it? (optional)<textarea value={note} maxLength={1000} rows={2}
          onChange={e => setNote(e.target.value)}/></label>
        <label>Fix commit SHA (optional)<input value={sha} spellCheck={false}
          onChange={e => setSha(e.target.value)}/></label>
      </div>}
      <div className="actions"><button className="primary" disabled={pending || incident.status === 'resolved'}
        onClick={resolve}>Resolve</button>
        <button disabled={pending} onClick={() => act('analyzeIncident')}>Re-analyze</button></div>
      {error && <Notice role="alert" kind="conflict" title={error}/>}
      </section>
      {incident.status === 'resolved' && client && <PostmortemPanel incident={incident} client={client}/>}
      <details className="more"><summary>More details</summary>
        {!!more.length && <><h4>Other possible causes</h4>
          <ol className="suspects">{more.map(s => <Cause key={s.commitSha} suspect={s}/>)}</ol></>}
        <h4>Incident timeline</h4>
        <ol className="timeline">{[
          ['First seen',incident.firstSeen],['Last seen',incident.lastSeen],
          ['Analysis completed',incident.analyzedAt],['Resolved',incident.resolvedAt],
        ].filter(([,at])=>Number.isFinite(Date.parse(at))).sort((a,b)=>Date.parse(a[1])-Date.parse(b[1]))
          .map(([name,at])=><li key={name}>{name}<time dateTime={at}>{new Date(at).toLocaleString()}</time></li>)}</ol>
        <dl className="metadata">
          <div><dt>Error type</dt><dd><code>{errorType(incident)}</code></dd></div>
          <div><dt>Incident ID</dt><dd><code>{incident.id}</code></dd></div>
          <div><dt>Commit check</dt><dd>{stageLabel(incident.analysisStatus)}</dd></div>
          <div><dt>Model review</dt><dd>{stageLabel(incident.llmStatus)}</dd></div>
        </dl>
      </details>
    </ScrollableArea>
  </aside>;
}
