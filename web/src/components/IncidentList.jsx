import React from 'react';
import { severity } from '../lib/incidents';

export function IncidentList({islands, selected, active, onSelect}) {
  return <div className="incident-list">{islands.map(p => {
    const items = p.incidents.filter(i => active.has(severity(i)));
    return <section key={p.id}><h3>{p.label}</h3>{items.length ?
      <ul>{items.map(item => <li key={item.id}><button
        aria-pressed={selected?.projectId === p.id && selected?.id === item.id}
        onClick={() => onSelect({projectId: p.id, id: item.id})}>
        <i className={'dot ' + severity(item)} /><span><strong>{item.message}</strong>
        <small>{severity(item)} · {item.eventCount.toLocaleString()} events</small></span></button></li>)}</ul>
      : <p>{p.incidents.length ? 'No incidents match the visible statuses.' : 'No incidents to list.'}</p>}
    </section>;
  })}</div>;
}
