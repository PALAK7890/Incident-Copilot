import {GitHubAccount} from './GitHubAccount';
import React, { useState } from 'react';
import { normalizeEndpoint } from '../lib/api';
import {Notice} from './Notice';
import { maskKey } from '../lib/connections';

export function ConnectForm({connections, onAdd, onRemove, onClose}) {
  const [label, setLabel] = useState(''), [endpoint, setEndpoint] = useState('');
  const [key, setKey] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault(); setError('');
    try {
      if (!label.trim() || !endpoint.trim() || !key.trim()) throw new Error('Enter a project label, endpoint and key.');
      const normalized = normalizeEndpoint(endpoint);
      setBusy(true);
      await onAdd({label: label.trim(), endpoint: normalized, apiKey: key.trim()});
      setKey(''); setEndpoint(''); setLabel('');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <section className="panel connect" aria-labelledby="connections-title">
    <div className="section-head"><h2 id="connections-title">Projects</h2>
      {onClose && <button onClick={onClose} aria-label="Close project settings">Close</button>}</div>
    <GitHubAccount connection={connections.find(c=>c.account)} onAdd={onAdd} onRemove={onRemove}/>
    {connections.length > 0 && <ul className="project-list">{connections.filter(c=>!c.account).map(c =>
      <li key={c.id}><div><strong>{c.label}</strong><small>{maskKey(c.apiKey)}</small></div>
        <button aria-label={'Disconnect ' + c.label} onClick={() => onRemove(c.id)}>Disconnect</button></li>)}</ul>}
    {connections.length < 6 && <form onSubmit={submit} noValidate>
      <h3>Connect a project</h3>
      <p>Enter your project label, API endpoint and project key to add an island.</p>
      <label>Project label<input value={label} onChange={e => setLabel(e.target.value)} placeholder="Payments" maxLength={80} /></label>
      <label>API endpoint<input type="url" value={endpoint} onChange={e => setEndpoint(e.target.value)} placeholder="http://localhost:3000" /></label>
      <label>Project key<input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} /></label>
      {error && <Notice kind="connection" role="alert" title="Connection problem" message={error}/>}
      <button className="primary" disabled={busy}>{busy ? 'Connecting…' : 'Connect project'}</button>
    </form>}
  </section>;
}
