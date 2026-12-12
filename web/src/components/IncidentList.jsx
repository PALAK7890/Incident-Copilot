import React, {useLayoutEffect, useRef} from 'react';
import {ScrollableArea} from '@astryxdesign/core/ScrollableArea';
import {priorityFilter} from '../lib/priority';
import {GettingStarted} from './GettingStarted';
import {Attention} from './Attention';
import {Priority} from './Priority';

export function IncidentList({islands, selected, active, onSelect, attention, projects, compact}) {
  const selectedRow = useRef(null);
  useLayoutEffect(() => {
    // The list shrinks when the mobile sheet opens. Keep the activated row in view.
    const row = selectedRow.current;
    if (!compact || !row) return;
    const summary = document.activeElement?.closest('.incident-list .attention-row[aria-pressed=true]');
    (summary || row).scrollIntoView?.({block:'nearest'});
  }, [selected,compact]);
  return <ScrollableArea className="incident-list" label="Incident list" overscroll="contain">
    {attention && <Attention {...attention} selected={selected} onSelect={onSelect}/>}
    {islands.map(p => {
    const items = p.incidents.filter(i => active.has(priorityFilter(i)));
    return <section className="project-rows" key={p.id}><h3>{p.label}</h3>{items.length ?
      <ul>{items.map(item => <li key={item.id}><button data-new={projects[p.id]?.fresh?.has(item.id) || undefined}
        ref={selected?.projectId === p.id && selected?.id === item.id ? selectedRow : undefined}
        aria-pressed={selected?.projectId === p.id && selected?.id === item.id}
        onClick={() => onSelect({projectId: p.id, id: item.id})}>
        <strong>{item.message}</strong><Priority level={priorityFilter(item)}/><small>{item.eventCount.toLocaleString()} {item.eventCount === 1 ? 'event' : 'events'}</small>
      </button></li>)}</ul>
      : projects[p.id]?.loaded && !p.incidents.length ? <GettingStarted/> :
        <p>{p.incidents.length ? 'No incidents match the visible priorities.' : projects[p.id]?.error ? 'Waiting to reconnect.' : 'Loading incidents…'}</p>}
    </section>;
  })}</ScrollableArea>;
}
