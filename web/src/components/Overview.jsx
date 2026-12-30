import React, {useEffect, useRef, useState} from 'react';
import {relativeTime, statusLabel} from '../lib/plain';
import {priorityFilter} from '../lib/priority';
import {Priority} from './Priority';
import {Icon} from './Icons';
import {Terrain} from './Terrain';

function daily(rows, days, now, events = false) {
  const today = new Date(now);
  const values = Array.from({length: days}, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + i + 1);
    return {date, value: 0};
  });
  const map = new Map(values.map((d) => [d.date.toDateString(), d]));
  for (const row of rows) {
    const day = map.get(new Date(row.firstSeen).toDateString());
    if (day) day.value += events ? row.eventCount : 1;
  }
  return values;
}
const sumEvents = (rows) => rows.reduce((total, r) => total + r.eventCount, 0);
function Metrics({rows, now}) {
  const metrics = [
    ['Total events', 'activity', rows],
    ['Open incidents', 'alert', rows.filter((r) => r.status === 'open')],
    ['Investigating', 'search', rows.filter((r) => r.status === 'investigating')],
    ['Resolved', 'check', rows.filter((r) => r.status === 'resolved')],
  ];
  return (
    <dl className="metrics">
      {metrics.map(([name, icon, group], index) => {
        const data = daily(group, 21, now, index === 0);
        const max = Math.max(1, ...data.map((d) => d.value));
        return (
          <div key={name} className={index === 1 ? 'priority-mid' : index === 3 ? 'priority-easy' : undefined}>
            <dt>
              <Icon name={icon} />
              {name}
            </dt>
            <dd>
              {(index === 0 ? sumEvents(group) : group.length).toLocaleString()}
              <svg
                viewBox="0 0 104 36"
                role="img"
                aria-label={name + ' grouped by incident start date over 21 days'}
              >
                {data.map(({date, value}, i) => {
                  const h = value ? 6 + 29 * Math.sqrt(value / max) : 3;
                  return (
                    <rect
                      key={i}
                      x={i * 5}
                      y={36 - h}
                      width="3"
                      height={h}
                      rx="1"
                      fill="currentColor"
                      opacity={value ? 1 : 0.26}
                    >
                      <title>
                        {date.toLocaleDateString()} · {value}
                      </title>
                    </rect>
                  );
                })}
              </svg>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Trend({rows, now}) {
  const [days, setDays] = useState(14);
  const data = daily(rows, days, now);
  const max = Math.max(2, ...data.map((d) => d.value));
  const [hover, setHover] = useState(null);
  const dateLabel = (date) => date.toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
  const points = data.map(({value}, i) => [(i * 420) / (days - 1), 142 - (value / max) * 132]);
  let line = 'M0 ' + points[0][1];
  points.slice(1).forEach(([x, y], i) => {
    const [prev, h] = points[i],
      mid = (x + prev) / 2;
    line += ' C' + mid + ' ' + h + ' ' + mid + ' ' + y + ' ' + x + ' ' + y;
  });
  return (
    <section className="trend">
      <div className="subhead">
        <h2>Incident activity</h2>
        <select
          aria-label="Activity period"
          value={days}
          onChange={(e) => {
            setHover(null);
            setDays(Number(e.target.value));
          }}
        >
          {[7, 14, 30].map((n) => (
            <option key={n} value={n}>
              {n} days
            </option>
          ))}
        </select>
      </div>
      <p aria-live="polite">
        {hover == null
          ? 'New incidents by day'
          : dateLabel(data[hover].date) + ' · ' + data[hover].value + ' new'}
      </p>
      <div className="plot" onPointerLeave={() => setHover(null)}>
        <svg viewBox="0 0 420 150" preserveAspectRatio="none" aria-hidden="true">
          {[10, 54, 98, 142].map((y) => (
            <path key={y} d={'M0 ' + y + 'h420'} stroke="var(--oatDeep)" strokeDasharray="4 4" />
          ))}
          <path d={line + ' V142H0Z'} fill="var(--rose)" opacity=".08" />
          <path d={line} stroke="var(--rose)" strokeWidth="2.4" fill="none" vectorEffect="non-scaling-stroke" />
          {points.map(([x, y], i) => (
            <circle key={x} cx={x} cy={y} r={hover === i ? 6 : 3} fill="var(--rose)" />
          ))}
        </svg>
        {data.map(({date, value}, i) => (
          <button
            key={i}
            aria-label={dateLabel(date) + ', ' + value + ' new incidents'}
            style={{left: (i * 100) / (days - 1) + '%', width: 100 / (days - 1) + '%'}}
            onPointerEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onClick={() => setHover(i)}
          />
        ))}
      </div>
      <div className="axis">
        {[0, Math.floor(days / 3), Math.floor((days * 2) / 3), days - 1].map((i) => (
          <span key={i}>{dateLabel(data[i].date)}</span>
        ))}
      </div>
    </section>
  );
}

export function Result({row, inspect, now}) {
  return (
    <button className="result" onClick={() => inspect(row)}>
      <span>
        <strong>{row.message}</strong>
        <small>
          {row.label} · {statusLabel(row.status)}
        </small>
      </span>
      <Priority level={priorityFilter(row)} />
      <span>
        {row.eventCount.toLocaleString()} {row.eventCount === 1 ? 'event' : 'events'}
      </span>
      <time dateTime={row.lastSeen}>{relativeTime(now, row.lastSeen)}</time>
      <Icon name="up" size={16} />
    </button>
  );
}
function exportReport(rows) {
  const blob = new Blob(
    [
      JSON.stringify(
        rows.map(({label, id, message, status, firstSeen, lastSeen, eventCount}) => ({
          project: label,
          id,
          message,
          status,
          firstSeen,
          lastSeen,
          eventCount,
        })),
        null,
        2,
      ),
    ],
    {type: 'application/json'},
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'incident-report.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function Overview({rows, islands, now, inspect, go, light, analytics, loading, errors, configure, switchMode, demo}) {
  const first = !islands.length;
  const active = rows.filter((r) => r.status !== 'resolved');
  const urgent = active.filter((r) => priorityFilter(r) === 'urgent');
  const section = useRef(null);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !section.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('arrived');
        observer.disconnect();
      }
    });
    observer.observe(section.current);
    return () => observer.disconnect();
  }, [analytics, first]);
  return (
    <main className="overview">
      {!analytics ? (
        <section className="hero">
          <Terrain rows={active} inspect={inspect} light={light} />
          <div className="intro">
            <span className="eyebrow">
              <i />
              {first
                ? 'Incident intelligence'
                : errors
                  ? 'Connection issue'
                  : loading
                    ? 'Syncing projects'
                    : demo ? 'Simulation' : 'Live monitoring'}
            </span>
            <h1>
              {first ? 'Incident Copilot' : 'Incident pulse'}
              <em>.</em>
            </h1>
            <p>
              {first ? (
                'Trace errors back to the code that changed.'
              ) : loading ? (
                'Fetching incident reports…'
              ) : errors ? (
                'Some projects are unavailable. Figures may be incomplete.'
              ) : (
                <>
                  {active.length} active incident{active.length === 1 ? '' : 's'} across {islands.length}{' '}
                  project{islands.length === 1 ? '' : 's'}.
                  {!!urgent.length && <strong> {urgent.length} urgent.</strong>}
                </>
              )}
            </p>
            <div className="hero-actions">
              <button className="solid" onClick={() => (first ? configure() : go('list'))}>
                {first ? 'Connect a project' : 'View incidents'}
                <Icon name="arrow" />
              </button>
              {!demo && (first || !rows.length) && <button className="bare" onClick={switchMode}>Try live demo <Icon name="cube" /></button>}
              {!first && (
                <button className="bare" onClick={() => go('world')}>
                  <Icon name="cube" />
                  Explore 3D world
                </button>
              )}
            </div>
          </div>
        </section>
      ) : (
        <div className="report-head">
          <h1>Analytics</h1>
          <button onClick={() => exportReport(rows)}>
            <Icon name="download" />
            Export JSON
          </button>
        </div>
      )}
      {first ? (
        <div className="setup-info">
          <h2>From error to resolution</h2>
          <p>
            Connect a project with its API endpoint and project key. Send a test error from your Node.js app to
            explore the stack, review suspect commits and record a fix.
          </p>
        </div>
      ) : (
        <>
          {analytics && (loading || errors) && (
            <p role="status">
              {errors
                ? 'One or more projects are unavailable. Totals may be incomplete.'
                : 'Loading project data…'}
            </p>
          )}
          <Metrics rows={rows} now={now} />
          <div className="briefing" ref={section}>
            <section>
              <div className="subhead">
                <h2>{analytics ? 'Project breakdown' : 'Needs attention'}</h2>
                <button className="bare" onClick={() => go('list')}>
                  View all
                  <Icon name="arrow" size={16} />
                </button>
              </div>
              {analytics ? (
                islands.map((p) => (
                  <div className="project-report" key={p.id}>
                    <strong>{p.label}</strong>
                    <p>
                      {sumEvents(p.incidents).toLocaleString()} events ·{' '}
                      {p.incidents.filter((r) => r.status !== 'resolved').length} active ·{' '}
                      {p.incidents.filter((r) => r.status === 'resolved').length} resolved
                    </p>
                  </div>
                ))
              ) : active.length ? (
                active
                  .slice(0, 5)
                  .map((row) => <Result key={row.projectId + row.id} {...{row, now, inspect}} />)
              ) : (
                <p>
                  {loading
                    ? 'Loading incidents…'
                    : errors
                      ? 'Waiting for project data.'
                      : 'No active incidents.'}
                </p>
              )}
            </section>
            <Trend rows={rows} now={now} />
          </div>
          {analytics && (
            <p>
              Totals include all loaded incidents. The small charts group each metric by incident start date
              over the last 21 days.
            </p>
          )}
        </>
      )}
      <footer className="end">
        <span>Incident Copilot</span>
        <button className="bare" onClick={configure}>
          <Icon name="sliders" size={16} />
          Manage projects
        </button>
      </footer>
    </main>
  );
}
