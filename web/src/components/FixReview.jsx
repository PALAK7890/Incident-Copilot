import React, { useState } from 'react';

export function FixReview({ incident, demo, onAction }) {
  const fix = incident.fixProposal;
  const [original, setOriginal] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(decision) {
    setBusy(true);
    setMessage('');
    try {
      if (decision) await onAction('reviewFix', { id: fix.id, status: decision });
      else await onAction('suggestFix', original);
      setOriginal('');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }
  const open = incident.status !== 'resolved';
  if ((!open && !fix) || (demo && incident.id !== 'checkout')) return null;
  return (
    <details className="more fix-review">
      <summary>
        {demo ? 'Example fix' : 'AI code fix'}
        {fix && ' · ' + fix.status}
      </summary>
      {fix && (
        <>
          <p>{fix.reason}</p>
          <h4>Original</h4>
          <pre>{fix.original}</pre>
          <h4>Proposed replacement</h4>
          <pre>{fix.replacement}</pre>
          <h4>Regression test</h4>
          <pre>{fix.test}</pre>
          {open && fix.status === 'pending' && (
            <>
              <p>
                Review the code before approving. Approval records your decision without changing the
                repository or resolving the incident.
              </p>
              <div className="actions">
                <button className="primary" disabled={busy} onClick={() => submit('approved')}>
                  Approve fix
                </button>
                <button disabled={busy} onClick={() => submit('rejected')}>
                  Reject
                </button>
              </div>
            </>
          )}
          {fix.reviewedBy && (
            <p>
              Reviewed by {fix.reviewedBy} · {new Date(fix.reviewedAt).toLocaleString()}
            </p>
          )}
          {fix.status === 'approved' && (
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(fix.replacement);
                  setMessage('Copied. Run the regression test before deploying.');
                } catch {
                  setMessage('Select the proposed replacement to copy it manually.');
                }
              }}
            >
              Copy approved code
            </button>
          )}
        </>
      )}
      {open &&
        (!fix || fix.status === 'rejected') &&
        (demo ? (
          <button disabled={busy} onClick={() => submit()}>
            Review simulated fix
          </button>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label>
              Failing code
              <textarea
                value={original}
                maxLength={4000}
                rows={5}
                required
                onChange={(e) => setOriginal(e.target.value)}
                placeholder="Paste the smallest failing snippet"
              />
            </label>
            <p>
              Remove secrets and personal data. The snippet and incident evidence go to the configured AI
              provider. The project stores both versions.
            </p>
            <button disabled={busy || !original.trim()}>{busy ? 'Reviewing…' : 'Generate fix'}</button>
          </form>
        ))}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
