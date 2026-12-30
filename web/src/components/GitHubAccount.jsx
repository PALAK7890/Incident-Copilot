import React, { useEffect, useState } from 'react';
import { getSettings, getUser, oauthLogin, logout } from '@netlify/identity';
import { createApiClient } from '../lib/api';

const endpoint = import.meta.env.VITE_ACCOUNT_API;

export function GitHubAccount({ connection, onAdd, onRemove }) {
  const [user, setUser] = useState(undefined);
  const [link, setLink] = useState(false),
    [key, setKey] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      if (!endpoint || !(await getSettings()).providers.github) return;
      const current = await getUser();
      if (active) setUser(current?.provider === 'github' ? current : null);
    }
    load().catch(() => {}); // Key-only and self-hosted dashboards have no Identity endpoint.
    return () => {
      active = false;
    };
  }, []);
  async function connect(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const token = document.cookie.match(/(?:^|;\s*)nf_jwt=([^;]+)/)?.[1];
      if (!token) throw new Error('Your GitHub session expired. Sign in again.');
      const response = await fetch(endpoint + '/auth/github', {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + decodeURIComponent(token) },
        body: JSON.stringify(link ? { key: key.trim() } : {}),
      });
      if (response.status === 401) {
        if (link) setError('The project key was rejected or expired.');
        setLink(true);
        return;
      }
      if (!response.ok) throw new Error('Could not verify your GitHub session. Sign in again.');
      await onAdd({ ...(await response.json()), account: true, endpoint });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function signOut() {
    setBusy(true);
    try {
      await Promise.all([connection && createApiClient(connection).logout(), logout()]);
      setUser(null);
      setLink(false);
      setKey('');
      setError('');
    } catch {
      setError('Sign-out could not be confirmed. Please try again.');
    } finally {
      if (connection) onRemove(connection.id);
      setBusy(false);
    }
  }
  if (!connection && user === undefined) return null;
  if (!user && !connection)
    return (
      <div className="github-login">
        <button
          onClick={() => {
            try {
              oauthLogin('github');
            } catch (e) {
              if (!e.message.includes('Redirecting')) setError('Unable to start GitHub sign-in.');
            }
          }}
        >
          Sign in with GitHub
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    );
  return (
    <form onSubmit={connect} className="github-login">
      <strong>GitHub · {user?.email || connection?.label || user?.id}</strong>
      {link && (
        <label>
          Link a project to this account
          <input
            type="password"
            aria-label="Key to link"
            autoComplete="off"
            required
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <small>
            Use your personal viewer, responder or owner key once. This account inherits its permissions.
          </small>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      {!connection && (
        <button disabled={busy} className="primary">
          {link ? 'Link project' : 'Open my project'}
        </button>
      )}
      <button type="button" onClick={signOut} disabled={busy}>
        Sign out
      </button>
    </form>
  );
}
