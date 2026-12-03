import React, {useState} from 'react';
import {severity} from '../lib/incidents';

export function DetailPanel({incident, label, onAction, onClose}) {
  const [pending, setPending] = useState(false), [error, setError] = useState('');
  async function act(kind) {
    setPending(true); setError('');
    try { await onAction(kind); }
    catch (failure) { setError(failure.code === 'conflict' ? 'Analysis is already running' : failure.message); }
    finally { setPending(false); }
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
      <div className="actions"><button className="primary" disabled={pending || incident.status === 'resolved'}
        onClick={() => act('resolveIncident')}>Resolve</button>
        <button disabled={pending} onClick={() => act('analyzeIncident')}>Re-analyze</button></div>
      {error && <p role="alert">{error}</p>}
      <h3 className="suspect-title">Suspects <span>{suspects.length}</span></h3>
      {suspects.length === 0 && <p>No ranked commits yet.</p>}
      <ol className="suspects">{suspects.map(s => <li key={s.commitSha}>
        <div><code>{s.commitSha.slice(0, 7)}</code><strong>{Math.round((s.finalScore ?? s.score) * 100)}%</strong></div>
        <h4>{s.message}</h4>
        {s.llmReasoning && <p>{s.llmReasoning}</p>}
        {s.nomination === 'risk_file' && <p>Nominated for changing config or dependency files</p>}
        {s.evidence.map((e, i) => <small key={i}>{e.matchedRepoPath} · line {e.line}</small>)}
      </li>)}</ol>
    </div>
  </aside>;
}
