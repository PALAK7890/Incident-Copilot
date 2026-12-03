import React from 'react';
import { statuses } from '../lib/incidents';

export function FilterChips({active, onChange}) {
  return <div className="filters" role="group" aria-label="Visible statuses">{statuses.map(status =>
    <button key={status} aria-pressed={active.has(status)} onClick={() => {
      const next = new Set(active);
      if (next.has(status)) next.delete(status); else next.add(status);
      onChange(next);
    }}><span className={'dot ' + status} />{status}</button>)}</div>;
}
