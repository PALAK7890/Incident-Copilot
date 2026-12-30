import React, { useEffect, useState } from 'react';
import { createPoller } from '../lib/poller';

export function Operations({ connections, clients, go, rows, inspect, demo, switchMode }) {
  const [project, setProject] = useState(connections[0]?.id);
  return (
    <main className="ops">
      <header>
        <div>
          <small>OPERATIONS</small>
          <h1>
            Monitor<span>.</span>
          </h1>
        </div>
        {connections.length > 1 && (
          <select aria-label="Active project" value={project} onChange={(e) => setProject(e.target.value)}>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        )}
        <button className="bare" onClick={switchMode}>
          {demo ? 'Exit demo' : 'Try live demo'}
        </button>
      </header>
      {project ? (
        <Monitor
          key={project}
          client={clients.get(project)}
          rows={rows.filter((r) => r.projectId === project)}
          inspect={inspect}
          demo={demo}
        />
      ) : (
        <section>
          <h2>Connect a project to see live events.</h2>
          <button onClick={() => go('list')}>Add project</button>
        </section>
      )}
    </main>
  );
}

function Monitor({ client, rows, inspect, demo }) {
  const [stats, setStats] = useState(null),
    [access, setAccess] = useState(null);
  const [error, setError] = useState(''),
    [pollError, setPollError] = useState(''),
    [busy, setBusy] = useState(false),
    [issued, setIssued] = useState('');
  const [name, setName] = useState(''),
    [role, setRole] = useState('viewer'),
    [repo, setRepo] = useState('');
  const admin = access?.role === 'admin';
  useEffect(() => {
    if (demo) return;
    let mounted = true;
    const reload = createPoller(
      async () => {
        const [state, role] = await Promise.all([client.monitor(), client.access()]);
        if (mounted) {
          setStats(state);
          setAccess(role);
          setPollError('');
        }
      },
      {
        immediate: true,
        onError: (e) => {
          if (mounted) setPollError(e.message);
        },
      },
    );
    const stop = client.subscribe?.(reload.refresh);
    return () => {
      mounted = false;
      stop?.();
      reload.stop();
    };
  }, [client, demo]);
  async function run(fn) {
    setBusy(true);
    setError('');
    try {
      await fn();
      setAccess(await client.access());
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const services = demo ? rows.map((r) => ({ ...r, seenAt: r.lastSeen })) : (stats?.services ?? []);
  const alerts = demo
    ? rows.map((r) => ({ id: r.id, kind: 'simulation', detail: r.message, at: r.firstSeen, target: r.id }))
    : (stats?.alerts ?? []);
  return (
    <>
      {(error || pollError) && <p role="alert">{error || pollError}</p>}
      <div className="ops-grid">
        <section>
          <h2>{demo ? 'Simulation' : (access?.name ?? 'Checking access…')}</h2>
          <div className="op-number">
            {demo ? rows.reduce((s, r) => s + r.eventCount, 0) : (stats?.rates.current ?? '—')}
          </div>
          <p>
            {demo
              ? 'Events in the drill'
              : 'Events this UTC minute · ' + (stats?.rates.previous ?? '—') + ' in the previous minute'}
          </p>
          <h3>Service heartbeats</h3>
          {!services.length && (
            <p>
              Waiting for a service. Set <code>service</code> and <code>heartbeat: true</code> in the Node
              SDK.
            </p>
          )}
          {services.map((s) => (
            <div className="op-row" key={s.service + s.environment}>
              <span>
                <strong>{s.service}</strong> · {s.environment}
                <br />
                {s.release}
              </span>
              <span className={s.offline ? 'stale' : 'online'}>
                {demo ? 'Demo' : s.offline ? 'Overdue' : 'Reporting'} ·{' '}
                {new Date(s.seenAt).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </section>
        <section>
          <h2>Recent alerts</h2>
          <p>New incidents, 20 events in a minute or a heartbeat overdue by three minutes.</p>
          {stats && !alerts.length && <p>No alerts recorded.</p>}
          <div className="alert-feed">
            {alerts.map((a) => {
              const item = rows.find((r) => r.id === a.target);
              return (
                <div key={a.id} className="op-row">
                  <div>
                    <small>
                      {a.kind.toUpperCase()} · {new Date(a.at).toLocaleString()}
                    </small>
                    <p>{a.detail}</p>
                    {item && !demo && <strong>{item.message}</strong>}
                  </div>
                  {item && <button onClick={() => inspect(item)}>Inspect</button>}
                </div>
              );
            })}
          </div>
        </section>
        {access && (
          <section>
            <h2>Project access</h2>
            <p>
              {access.actor} · {access.role}
            </p>
            {admin && (
              <p>
                Project ID <code>{access.id}</code>
              </p>
            )}
            {admin && (
              <>
                <p>
                  Issue a separate key per teammate or service. Keys expire after 30 days. Viewers can read,
                  responders can investigate and resolve, and ingestion keys can only report events and
                  heartbeats.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(async () => {
                      const result = await client.grant(name, role, 30);
                      setIssued(result.apiKey);
                      setName('');
                    });
                  }}
                >
                  <input
                    aria-label="Member or service"
                    placeholder="Member or service"
                    value={name}
                    maxLength={64}
                    required
                    onChange={(e) => setName(e.target.value)}
                  />
                  <select aria-label="Permission" value={role} onChange={(e) => setRole(e.target.value)}>
                    <option value="viewer">Viewer</option>
                    <option value="responder">Responder</option>
                    <option value="ingest">Ingestion</option>
                  </select>
                  <button disabled={busy || !!issued || !name.trim()}>Issue key</button>
                </form>
                {issued && (
                  <div className="key-box">
                    <p>Save this key now. It is only shown once.</p>
                    <input
                      type="password"
                      aria-label="Issued key"
                      readOnly
                      value={issued}
                      onFocus={(e) => e.target.select()}
                    />
                    <button
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(issued);
                          setIssued('');
                        } catch {
                          setError('Clipboard unavailable. Select the key and copy it manually.');
                        }
                      }}
                    >
                      Copy and hide
                    </button>
                    <button onClick={() => setIssued('')}>Saved · hide key</button>
                  </div>
                )}
                {access.keys.map((k) => (
                  <div className="op-row" key={k.id}>
                    <span>
                      {k.name} · {k.role}
                      <br />
                      Expires {new Date(k.expiresAt).toLocaleDateString()}
                    </span>
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm('Revoke access for ' + k.name + '?'))
                          run(async () => {
                            await client.revoke(k.id);
                            setIssued('');
                          });
                      }}
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </>
            )}
          </section>
        )}
        {access && (
          <section>
            <h2>Repository &amp; history</h2>
            {access.repository ? (
              <p>GitHub · {access.repository}</p>
            ) : (
              admin && (
                <>
                  <p>
                    Link one public GitHub repository for commit analysis. This binding is permanent in the
                    dashboard. Servers with GitHub credentials require operator setup.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (window.confirm('Connect ' + repo + ' to this project?'))
                        run(() => client.repository(repo));
                    }}
                  >
                    <input
                      placeholder="owner/repository"
                      aria-label="Public GitHub repository"
                      required
                      value={repo}
                      onChange={(e) => setRepo(e.target.value)}
                    />
                    <button disabled={busy}>Connect GitHub</button>
                  </form>
                </>
              )
            )}
            {admin && (
              <>
                <h3>Backup</h3>
                <p>
                  Download incident history for offline storage. Treat the archive as confidential.
                  Credentials are excluded.
                </p>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const url = URL.createObjectURL(await client.archive());
                      const link = document.createElement('a');
                      link.href = url;
                      link.download = 'incident-history-' + Date.now() + '.json';
                      link.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                    })
                  }
                >
                  Export history
                </button>
                <h3>Access log</h3>
                {access.audit.map((item, i) => (
                  <div key={i} className="op-row">
                    {item.actor} · {item.action} · {new Date(item.at).toLocaleString()}
                  </div>
                ))}
              </>
            )}
          </section>
        )}
      </div>
    </>
  );
}
