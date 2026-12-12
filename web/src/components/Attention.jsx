import React from 'react';
import {headline,needsAttention,relativeTime} from '../lib/plain';
import {priorityFilter} from '../lib/priority';
import {Priority} from './Priority';

export function Attention({rows, selected, onSelect, now, updated, sidebar = false}) {
  const first = needsAttention(rows);
  const resolved = rows.filter(i => i.status === 'resolved').length;
  return <section className="attention" aria-label={sidebar ? 'Sidebar priorities' : 'Needs attention'}>
    <div className="attention-head">
      <h3>Needs attention</h3>
      <small>Last updated {relativeTime(now, new Date(updated).toISOString())}</small>
    </div>
    <p>{headline(rows)}{!first.length && ' ' + resolved + ' resolved.'}</p>
    {first.map(row => {
      const level = priorityFilter(row);
      const count = row.eventCount.toLocaleString() + (row.eventCount === 1 ? ' event' : ' events');
      const started = 'started ' + relativeTime(now, row.firstSeen);
      return <button className="attention-row" key={row.projectId + ':' + row.id} title={row.message}
        aria-pressed={row.projectId === selected?.projectId && row.id === selected.id}
        data-new={row.fresh || undefined}
        aria-label={[row.message,level,count,row.label,started].join(', ')}
        onClick={() => onSelect({projectId:row.projectId,id:row.id})}>
        <Priority level={level}/>
        <span className="attention-title"><strong>{row.message}</strong><small>{row.label} · {started}</small></span>
        <span className="volume">{count}</span>
      </button>;
    })}
  </section>;
}
