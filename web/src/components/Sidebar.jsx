import React, {useState} from 'react';
import {SideNav} from '@astryxdesign/core/SideNav';
import {Attention} from './Attention';
import {priorities, priorityFilter, URGENT_THRESHOLD, MID_THRESHOLD} from '../lib/priority';
import {Priority, QuarterMark} from './Priority';

function moveFocus(event) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const buttons = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
  const index = buttons.indexOf(event.target);
  if (index < 0) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
    (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next].focus();
}

export function Sidebar({islands, active, onFilter, selected, onSelect, view, onView, unavailable,
  settings, onSettings, compact, attention}) {
  const [expanded, setExpanded] = useState(null), [menu, setMenu] = useState(false);
  const rows = islands.flatMap(project => project.incidents);
  const closeMenu = fn => { fn(); setMenu(false); };
  return <SideNav className={'rail' + (compact ? ' top-bar' : '')} aria-label="Dashboard navigation" onKeyDown={moveFocus}
    header={<div className="brand"><QuarterMark/><span>Incident Copilot</span>
      {compact && <button aria-expanded={menu} onClick={() => setMenu(!menu)}>Menu</button>}</div>}>
    {(!compact || menu) && <div className="nav-body">
      <section><h2>Workspace</h2>
        <button aria-pressed={view === 'world'} disabled={unavailable} onClick={() => closeMenu(() => onView('world'))}>World</button>
        <button aria-pressed={view === 'list'} onClick={() => closeMenu(() => onView('list'))}>List</button>
      </section>
      {view === 'list' && attention && <Attention {...attention} sidebar selected={selected}
        onSelect={value => closeMenu(() => onSelect(value))}/>}
      <section><h2>Projects</h2>
        {!islands.length && <p>No projects connected.</p>}
        {islands.map(project => <React.Fragment key={project.id}>
        <button aria-expanded={expanded === project.id} onClick={() => setExpanded(expanded === project.id ? null : project.id)}>
          <span>{project.label}</span><span className="count">{project.incidents.filter(i => i.status !== 'resolved').length}</span>
        </button>{expanded === project.id && <div className="nav-incidents">
          {!project.incidents.length ? <p>No incidents to show yet.</p> :
            !project.incidents.some(i => active.has(priorityFilter(i))) && <p>No incidents match the visible priorities.</p>}
          {project.incidents.filter(i => active.has(priorityFilter(i))).map(i => <button key={i.id}
            aria-pressed={selected?.projectId === project.id && selected?.id === i.id}
            onClick={() => closeMenu(() => onSelect({projectId: project.id, id: i.id}))}>{i.message}</button>)}</div>}
      </React.Fragment>)}</section>
      <section><h2>Priority filters</h2>{priorities.map(level => <button key={level} aria-pressed={active.has(level)}
        onClick={() => { const next = new Set(active); if (!next.delete(level)) next.add(level); onFilter(next); }}>
        <Priority level={level}/><span className="count">{rows.filter(i => priorityFilter(i) === level).length}</span></button>)}
        <p className="priority-rule">Priority is based on how many times the error happened: {URGENT_THRESHOLD} or more is urgent, {MID_THRESHOLD} to {URGENT_THRESHOLD - 1} is mid, under {MID_THRESHOLD} is easy. It does not measure business impact.</p>
      </section>
      <button className="settings-link" aria-expanded={settings} onClick={() => closeMenu(onSettings)}>Manage projects</button>
    </div>}
  </SideNav>;
}
