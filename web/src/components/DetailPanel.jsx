import React, {useState} from 'react';
import {PostmortemPanel} from './PostmortemPanel';
import {severity} from '../lib/incidents';

export function DetailPanel({incident, label, onAction, onClose, client}) {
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
  return <aside className="panel detail" aria-label="Incident detail">
    <div className="section-head"><h2>Incident detail</h2><button onClick={onClose} aria-label="Close incident detail">Close</button></div>
    <div className="panel-body">
      <span className="badge"><i className={'dot ' + severity(incident)}/>{severity(incident)}</span>
      <h3 className="error-title">{incident.message}</h3>
      <dl className="metadata"><div><dt>Project</dt><dd>{label}</dd></div>
        <div><dt>Events</dt><dd>{incident.eventCount.toLocaleString()}</dd></div>
        <div><dt>First seen</dt><dd>{new Date(incident.firstSeen).toLocaleString()}</dd></div>
        {incident.analysisStatus && <div><dt>Analysis</dt><dd>{incident.analysisStatus}</dd></div>}
        {incident.llmStatus && <div><dt>LLM</dt><dd>{incident.llmStatus}</dd></div>}</dl>
      {incident.analysisError && <p>{incident.analysisError}</p>}{incident.llmError && <p>{incident.llmError}</p>}
      {incident.llmSummary && <p>{incident.llmSummary}</p>}{incident.llmRootCause && <p>{incident.llmRootCause}</p>}
      {incident.status !== 'resolved' && <div className="resolution-fields">
        <label>What fixed it? (optional)<textarea value={note} maxLength={1000} rows={2}
          onChange={e => setNote(e.target.value)}/></label>
        <label>Fix commit SHA (optional)<input value={sha} spellCheck={false}
          onChange={e => setSha(e.target.value)}/></label>
      </div>}
      <div className="actions"><button className="primary" disabled={pending || incident.status === 'resolved'}
        onClick={resolve}>Resolve</button>
        <button disabled={pending} onClick={() => act('analyzeIncident')}>Re-analyze</button></div>
      {error && <p role="alert">{error}</p>}
      {incident.similar?.length > 0 && <section aria-label="Similar past incidents">
        <h3>Similar past incidents</h3>
        {incident.regressionOf && <p>This error came back after incident #{incident.regressionOf} was resolved.</p>}
        <ul className="suspects">{incident.similar.map(row => <li key={row.incidentId}>
          <h4>{row.title}</h4><small>{row.status} · {Math.round(row.similarity * 100)}% similarity · {row.eventCount} {row.eventCount === 1 ? 'event' : 'events'}</small>
          {row.sameFingerprint && <p>Seen before</p>}
          {row.resolutionNote && <p>{row.resolutionNote}</p>}
          {row.fixCommitSha && <code>{row.fixCommitSha}</code>}
        </li>)}</ul>
      </section>}
      {incident.status === 'resolved' && client && <PostmortemPanel incident={incident} client={client}/>}
      <h3 className="suspect-title">Suspects <span>{suspects.length}</span></h3>
      {suspects.length === 0 && <p>No ranked commits yet.</p>}
      <ol className="suspects">{suspects.map(s => <li key={s.commitSha}>
        <div><code>{s.commitSha.slice(0, 7)}</code><strong>{Math.round((s.finalScore ?? s.score) * 100)}%</strong></div>
        <h4>{s.message}</h4>
        {s.llmReasoning && <p>{s.llmReasoning}</p>}
        {s.nomination === 'risk_file' && <p>Nominated for changing config or dependency files</p>}
        {s.evidence.map((e, i) => <small key={i}>{'files' in e ? e.files.join(', ') : e.matchedRepoPath + ' · line ' + e.line}</small>)}
      </li>)}</ol>
    </div>
  </aside>;
}
