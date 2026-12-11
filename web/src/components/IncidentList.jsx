import React from 'react';
import {ScrollableArea} from '@astryxdesign/core/ScrollableArea';
import {priorityFilter} from '../lib/priority';
import {Priority} from './Priority';

export function IncidentList({islands, selected, active, onSelect}) {
  return <ScrollableArea className="incident-list" label="Incident list" overscroll="contain">{islands.map(p => {
    const items = p.incidents.filter(i => active.has(priorityFilter(i)));
    return <section key={p.id}><h3>{p.label}</h3>{items.length ?
      <ul>{items.map(item => <li key={item.id}><button
        aria-pressed={selected?.projectId === p.id && selected?.id === item.id}
        onClick={() => onSelect({projectId: p.id, id: item.id})}>
        <strong>{item.message}</strong><Priority level={priorityFilter(item)}/><small>{item.eventCount.toLocaleString()} events</small>
      </button></li>)}</ul>
      : <p>{p.incidents.length ? 'No incidents match the visible priorities.' : 'No incidents to list.'}</p>}
    </section>;
  })}</ScrollableArea>;
}
