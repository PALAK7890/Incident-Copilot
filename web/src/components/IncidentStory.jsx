import React, {useState} from 'react';
import {eventFrames,githubFileUrl,relativeTime,spanText,whereSummary} from '../lib/plain';
import {CopyButton} from './CopyButton';

export function errorType(incident) {
  return /^[\w.]*(?:Error|Exception)(?=[:\s]|$)/.exec(incident.latestEvent?.stackTrace?.trim() || incident.message)?.[0] || 'Error';
}

function When({iso, now}) {
  return iso ? <time dateTime={iso} title={iso}>{relativeTime(now, iso)}</time> : 'not reported';
}

function StackRow({frame, first, repo, release}) {
  const {functionName, file, line, column, inApp} = frame;
  const href = inApp && githubFileUrl(repo, release, file, line);
  const location = file + ':' + line;
  return <li className={first ? 'failure-site' : undefined}>
    {first && <strong>Failed here</strong>}
    <code>{functionName}</code>
    <code>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{location}</a> : location}:{column}</code>
  </li>;
}

export function IncidentStory({incident, label, now}) {
  const [full, setFull] = useState(false), [libraries, setLibraries] = useState(false);
  const {firstSeen,lastSeen,eventCount,latestEvent:event,githubRepo,regressionOf} = incident;
  const type = errorType(incident);
  const raw = event?.message || incident.message;
  const message = raw.startsWith(type + ': ') ? raw.slice(type.length + 2) : raw;
  const frames = eventFrames(event);
  const app = frames.filter(f => f.inApp), external = frames.filter(f => !f.inApp);
  const release = typeof event?.release === 'string' && event.release;
  const environment = typeof event?.environment === 'string' && event.environment;
  const earlier = incident.similar?.find(row => row.incidentId === regressionOf);
  return <>
    <section aria-label="What happened">
      <h3>What happened</h3>
      <p>{type} in {label}: {!full && message.length > 200 ? message.slice(0,200) + '…' : message}</p>
      {message.length > 200 && <button aria-expanded={full} onClick={() => setFull(!full)}>
        {full ? 'Show less' : 'Show full message'}</button>}
      <p>{eventCount.toLocaleString()} {eventCount === 1 ? 'event' : 'events'} over {spanText(firstSeen,lastSeen)}. First seen <When iso={firstSeen} now={now}/> and last seen <When iso={lastSeen} now={now}/>.</p>
      {regressionOf && <p className="recurrence">This error came back after {earlier ? '“' + earlier.title + '”' : 'incident #' + regressionOf} was resolved.</p>}
    </section>
    <section aria-label="Where it happened">
      <h3>Where it happened</h3>
      <p className="location">{whereSummary(frames)}</p>
      <dl className="metadata">
        <div><dt>Project</dt><dd>{label}</dd></div>
        <div><dt>Environment</dt><dd>{environment || 'not reported'}</dd></div>
        <div><dt>Release</dt><dd><code>{release || 'not reported'}</code></dd></div>
        <div><dt>Latest event</dt><dd><When iso={event?.createdAt} now={now}/></dd></div>
      </dl>
      {app.length > 0 && <ol className="stack">{app.map((f,index) =>
        <StackRow key={index} frame={f} first={!index} repo={githubRepo} release={release}/>)}</ol>}
      {external.length > 0 && <button aria-expanded={libraries} onClick={() => setLibraries(!libraries)}>
        {libraries ? 'Hide' : 'Show'} {external.length} library {external.length === 1 ? 'frame' : 'frames'}</button>}
      {libraries && !!external.length && <ol className="stack">{external.map((f,i) => <StackRow key={i} frame={f}/>)}</ol>}
      {event?.stackTrace ? <CopyButton text={event.stackTrace}>Copy stack</CopyButton> : <p>No stack trace was reported.</p>}
    </section>
  </>;
}
