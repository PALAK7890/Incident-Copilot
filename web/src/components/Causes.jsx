import React, {useState} from 'react';
import {modelReason,nominationLabel,similarReason,statusLabel,strengthHelp,strengthText,suspectsReason} from '../lib/plain';
import {Notice} from './Notice';

export function Cause({suspect: s}) {
  const [help, setHelp] = useState(false);
  const score = s.finalScore ?? s.score;
  return <li>
    <strong>{nominationLabel(s.nomination)}</strong>
    <h4><code>{s.commitSha.slice(0,7)}</code> {s.message}</h4>
    <div className="match"><strong>{strengthText(score)}</strong>
      <button aria-expanded={help} onClick={() => setHelp(!help)}>About this match</button></div>
    {help && <p>{strengthHelp}</p>}
    {s.llmReasoning && <p>{s.llmReasoning}</p>}
    {s.evidence.map((e, i) => <p key={i}>{'files' in e
      ? <>Changed {e.reason === 'config_file' ? 'configuration' : 'dependencies'} in <code>{e.files.join(', ')}</code>.</>
      : <>Changed <code>{e.matchedRepoPath}</code>{e.lineMatched
        ? ', including the failing line ' + e.line : ', but the changes did not overlap line ' + e.line}.</>}</p>)}
    {!s.evidence.length && <p>No matching file details were reported.</p>}
  </li>;
}

export function LikelyCause({incident, top, now}) {
  const reason = suspectsReason(incident, now), review = modelReason(incident);
  return <section aria-label="Most likely cause">
    <h3>Most likely cause</h3>
    {reason ? <Notice kind={reason.kind} title={reason.text}/> :
      <ol className="suspects"><Cause key={top.commitSha} suspect={top}/></ol>}
    {review && <p className="review">{review}</p>}
    {incident.llmSummary && <p>{incident.llmSummary}</p>}
    {incident.llmRootCause && <p>{incident.llmRootCause}</p>}
  </section>;
}

export function History({incident}) {
  const reason = similarReason(incident);
  return <section aria-label="Similar past incidents">
    <h3>Similar past incidents</h3>
    {reason && <p>{reason}</p>}
    {!!incident.similar?.length && <ul className="suspects">{incident.similar.map(row =>
      <li key={row.incidentId}>
        <h4>{row.title}</h4>
        <small>{statusLabel(row.status)}, {row.eventCount} {row.eventCount === 1 ? 'event' : 'events'}</small>
        <p>{row.sameFingerprint ? 'Matched the same error in the same function.' : strengthText(row.similarity)}</p>
        {row.resolutionNote && <p><strong>Past fix</strong> <span>{row.resolutionNote}</span></p>}
        {row.fixCommitSha && <p><strong>Fix commit</strong> <code>{row.fixCommitSha}</code></p>}
      </li>)}</ul>}
  </section>;
}
