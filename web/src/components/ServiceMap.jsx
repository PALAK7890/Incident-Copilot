import React, { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { graph, frames, replay } from '../lib/replay';
import { priorityFilter, priorities } from '../lib/priority';
const World = lazy(() => import('./WorldView').then((m) => ({ default: m.WorldView })));
const filters = new Set(priorities);

function Diagram({ rows, pick }) {
  const { nodes, edges } = graph(rows);
  const [mobile, setMobile] = useState(() => window.innerWidth <= 600);
  useEffect(() => {
    const resize = () => setMobile(window.innerWidth <= 600);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const cols = nodes.length === 1 ? 1 : mobile || nodes.length < 3 ? 2 : 3,
    lines = Math.ceil(nodes.length / cols);
  nodes.forEach((node, i) => {
    node.x = 108 + (i % cols) * 210;
    node.y = 82 + Math.floor(i / cols) * 152;
  });
  return (
    <div className="graph-wrap">
      <svg
        viewBox={'0 0 ' + cols * 210 + ' ' + (lines * 152 + 16)}
        role="group"
        aria-label="Service dependencies"
      >
        <defs>
          <marker id="direction" orient="auto" markerWidth="8" markerHeight="8" refX="6" refY="3">
            <path d="M0,0 L6,3 L0,6 Z" fill="var(--rose)" />
          </marker>
        </defs>
        {edges.map(([a, b], i) => {
          const up = a.y === b.y ? (a.y === 82 ? -1 : 1) : a.y > b.y ? -1 : 1,
            side = a.y === b.y ? up : -up;
          const sideLane = a.x === b.x && Math.abs(a.y - b.y) > 152;
          const lane = a.x > cols * 105 ? 1 : -1;
          const d = sideLane
            ? 'M' + (a.x + lane * 86) + ',' + a.y + ' h' + lane * 12 + ' V' + b.y + ' h' + -lane * 12
            : 'M' +
              a.x +
              ',' +
              (a.y + up * 31) +
              ' C' +
              a.x +
              ',' +
              (a.y + up * 77) +
              ' ' +
              b.x +
              ',' +
              (b.y + side * 77) +
              ' ' +
              b.x +
              ',' +
              (b.y + side * 32);
          return (
            <g key={i}>
              <path className="edge" d={d} markerEnd="url(#direction)" />
              <circle className="flow" r="3.2" fill="var(--rose)">
                <animateMotion dur="3s" path={d} repeatCount="indefinite" />
              </circle>
            </g>
          );
        })}
        {nodes.map((n) => (
          <g
            className={'node ' + (n.rows.length ? 'priority-' + priorityFilter(n.rows[0]) : 'idle')}
            key={n.key}
            transform={'translate(' + n.x + ' ' + n.y + ')'}
            tabIndex={n.rows.length ? 0 : undefined}
            role={n.rows.length ? 'button' : 'img'}
            aria-label={n.label + ' · ' + n.count + ' events'}
            onClick={() => n.rows.length && pick(n.rows[0])}
            onKeyDown={(e) => {
              if (n.rows.length && ['Enter', ' '].includes(e.key)) {
                e.preventDefault();
                pick(n.rows[0]);
              }
            }}
          >
            <title>{n.label}</title>
            <rect x="-86" y="-30" width="172" height="60" rx="10" />
            <text y="-4">{n.label.length > 18 ? n.label.slice(0, 17) + '…' : n.label}</text>
            <text className="node-total" y="16">
              {n.rows.length ? n.count + ' events' : 'Dependency'}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export function ServiceMap({ islands, inspect, go, demo, unavailable, switchMode, light }) {
  const [id, setId] = useState(islands[0]?.id),
    [environment, setEnvironment] = useState('');
  const [at, setAt] = useState(null),
    [playing, setPlaying] = useState(false),
    [mode, setMode] = useState('2D');
  const [blocked, setBlocked] = useState(unavailable);
  const project = islands.find((p) => p.id === id);
  const options = [...new Set(project?.incidents.map((r) => r.environment || 'default'))];
  const env = options.includes(environment) ? environment : options[0];
  const rows = useMemo(
    () => project?.incidents.filter((r) => (r.environment || 'default') === env) ?? [],
    [project, env],
  );
  const points = useMemo(() => frames(rows), [rows]);
  const current =
    at === null
      ? points.length - 1
      : Math.max(
          0,
          points.findLastIndex((p) => p <= at),
        );
  const shown = useMemo(() => replay(rows, at), [rows, at]);
  const model = useMemo(
    () => ({ islands: [{ id, label: project?.label, incidents: shown }], selection: null, detail: null }),
    [id, project, shown],
  );
  const reset = () => {
    setAt(null);
    setPlaying(false);
  };
  useEffect(() => {
    if (!playing) return;
    if (current >= points.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setAt(points[current + 1]), 1050);
    return () => clearTimeout(timer);
  }, [current, points, playing]);
  const pick = (row) => inspect({ ...row, projectId: id });
  return (
    <main className="ops replay">
      <header>
        <div>
          <small>{demo ? 'INTERACTIVE DEMO' : 'INCIDENT REPLAY'}</small>
          <h1>
            Service map<span>.</span>
          </h1>
        </div>
        <div className="op-tools">
          {islands.length > 1 && (
            <select
              value={id}
              aria-label="Replay project"
              onChange={(e) => {
                reset();
                setId(e.target.value);
                setEnvironment('');
              }}
            >
              {islands.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          )}
          {!!env && (
            <select
              value={env}
              aria-label="Replay environment"
              onChange={(e) => {
                reset();
                setEnvironment(e.target.value);
              }}
            >
              {options.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          )}
          {!blocked && points.length > 0 && (
            <button onClick={() => setMode(mode === '3D' ? '2D' : '3D')}>
              {mode === '3D' ? '2D map' : '3D replay'}
            </button>
          )}
          <button onClick={switchMode}>{demo ? 'Exit demo' : 'Try live demo'}</button>
        </div>
      </header>
      {!points.length ? (
        <section>
          <h2>Waiting for the first event</h2>
          <p>Try the simulated incidents or connect a project to explore dependencies.</p>
          <button onClick={() => go('list')}>View incidents</button>
        </section>
      ) : (
        <>
          <div className="playback">
            <button
              className="solid"
              onClick={() => {
                if (!playing && current >= points.length - 1) setAt(points[0]);
                setPlaying(!playing);
              }}
              disabled={points.length < 2}
            >
              {playing ? 'Pause' : 'Play'}
            </button>
            <input
              type="range"
              aria-label="Replay time"
              min="0"
              max={points.length - 1}
              value={current}
              onChange={(e) => {
                setPlaying(false);
                setAt(points[Number(e.target.value)]);
              }}
            />
            <time>{at === null ? (demo ? 'All events' : 'Live') : new Date(at).toLocaleTimeString()}</time>
            <button onClick={reset}>Reset</button>
          </div>
          <div className="replay-layout">
            <section className="map-stage">
              {mode === '3D' && !blocked ? (
                <Suspense fallback={<p>Loading scene…</p>}>
                  <World
                    active={filters}
                    model={model}
                    onSelect={(v) => {
                      const row = shown.find((r) => r.id === v.id);
                      if (row) pick(row);
                    }}
                    light={light}
                    labels
                    onUnavailable={() => {
                      setBlocked(true);
                      setMode('2D');
                    }}
                  />
                </Suspense>
              ) : (
                <Diagram rows={shown} pick={pick} />
              )}
            </section>
            <section>
              <small>{project.label}</small>
              <h2>{shown.reduce((s, r) => s + r.eventCount, 0)} events</h2>
              <p>
                {blocked ? 'WebGL is unavailable. The 2D map is active. ' : ''}Arrows show declared
                dependencies. Select an incident for the latest details.
              </p>
              <div className="replay-rows">
                {shown.map((r) => (
                  <button key={r.id} onClick={() => pick(r)}>
                    <strong>{r.service || r.message}</strong>
                    <span>
                      {r.eventCount} · {r.status}
                    </span>
                    {r.dependencies?.length > 0 && <small>→ {r.dependencies.join(', ')}</small>}
                  </button>
                ))}
              </div>
            </section>
          </div>
          <p className="replay-note">
            Replay uses recorded minute counts from the last hour. Older incidents without samples appear at
            last sighting. The live view shows lifetime totals.
          </p>
        </>
      )}
    </main>
  );
}
