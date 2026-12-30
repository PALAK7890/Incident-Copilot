import React, {useEffect, useRef, useState} from 'react';
import {Icon} from './Icons';
import {Priority} from './Priority';
import {priorities, priorityFilter, MID_THRESHOLD, URGENT_THRESHOLD} from '../lib/priority';
import {selectTowers} from '../lib/incidents';

export function WorldDock({
  islands,
  active,
  visible,
  camera,
  selected,
  expanded,
  setExpanded,
  labels,
  setLabels,
  onSelect,
  onFilter,
  onList,
  onSettings,
  live, demo, onMap,
}) {
  const [menu, setMenu] = useState('');
  const popup = useRef(null);
  const total = islands.flatMap((p) => p.incidents);
  const mapped = islands.flatMap((p) => selectTowers(p.incidents)).filter((i) => active.has(priorityFilter(i)));
  function toggle(id) {
    setMenu(menu === id ? '' : id);
  }
  function adjust(command) {
    camera.current?.command(command);
  }
  useEffect(() => {
    function escape(e) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        if (menu) {
          e.stopPropagation();
          setMenu('');
        } else if (expanded) {
          e.stopPropagation();
          setExpanded(false);
        }
      }
    }
    function outside(e) {
      if (!popup.current?.contains(e.target) && !e.target.closest('.filter-heading,.world-info')) setMenu('');
    }
    window.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside);
    };
  }, [expanded, menu, setExpanded]);
  function filter(level) {
    const next = new Set(active);
    if (!next.delete(level)) next.add(level);
    onFilter(next);
  }
  function tool(icon, title, action, pressed) {
    return (
      <button type="button" title={title} aria-label={title} aria-pressed={pressed} onClick={action}>
        <Icon name={icon} />
      </button>
    );
  }
  return (
    <div className="world-dock">
      <nav ref={popup} className="world-source" aria-label="World projects">
        <button
          className="world-project"
          aria-expanded={menu === 'projects'}
          onClick={() => toggle('projects')}
        >
          <Icon name="layers" />
          <span>{islands.length === 1 ? islands[0].label : 'All projects'}</span>
          <Icon name="down" size={15} />
        </button>
        {demo && <span className="trial-tag">Demo</span>}
        {live && (
          <span className="world-live" title="Updates every 15 seconds">
            <i />
            Live
          </span>
        )}
        {menu === 'projects' && (
          <div className="project-pop">
            {islands.map((project) => (
              <section key={project.id}>
                <h3>{project.label}</h3>
                {project.incidents
                  .filter((row) => active.has(priorityFilter(row)))
                  .map((row) => (
                    <button
                      key={row.id}
                      onClick={() => {
                        onSelect({projectId: project.id, id: row.id});
                        setMenu('');
                      }}
                      aria-pressed={selected?.projectId === project.id && selected?.id === row.id}
                    >
                      <span>{row.message}</span>
                      <Priority level={priorityFilter(row)} />
                    </button>
                  ))}
                {!project.incidents.some((row) => active.has(priorityFilter(row))) && (
                  <p>No visible incidents</p>
                )}
              </section>
            ))}
            <button
              onClick={() => {
                setMenu('');
                onSettings();
              }}
            >
              Manage projects
              <Icon name="sliders" size={16} />
            </button>
          </div>
        )}
      </nav>
      <div className="world-filters">
        <div className="filter-heading">
          Priority
          <button
            title="Explain priorities"
            aria-label="Explain priorities"
            aria-expanded={menu === 'info'}
            onClick={() => toggle('info')}
          >
            <Icon name="info" size={15} />
          </button>
        </div>
        {menu === 'info' && (
          <p className="world-info">
            Taller towers have more events. Urgent starts at {URGENT_THRESHOLD} events, mid at {MID_THRESHOLD}.
            Easy has fewer than {MID_THRESHOLD}. Resolved incidents are gray. Each project shows up to 60
            towers.
          </p>
        )}
        <div className="layer-buttons">
          {priorities.map((level) => (
            <button
              key={level}
              aria-pressed={active.has(level)}
              title={(active.has(level) ? 'Hide ' : 'Show ') + level + ' incidents'}
              onClick={() => filter(level)}
            >
              <Priority level={level} />
              <span>{total.filter((i) => priorityFilter(i) === level).length}</span>
              <Icon name={active.has(level) ? 'eye' : 'hidden'} size={16} />
            </button>
          ))}
        </div>
      </div>
      {!mapped.length && (
        <button className="reset-layers" onClick={() => onFilter(new Set(priorities))}>
          No visible towers · Show all priorities
        </button>
      )}
      <div className="camera-tools" role="group" aria-label="Camera controls">
        <div>
          {tool('plus', 'Zoom in', () => adjust('closer'))}
          {tool('minus', 'Zoom out', () => adjust('farther'))}
          {tool('focus', 'Reset camera', () => adjust('home'))}
        </div>
        <div>
          {tool('map', 'Top view', () => adjust('overhead'))}
          {tool('rotate', 'Rotate 30 degrees', () => adjust('right'))}
          {tool('tag', 'Event labels', () => setLabels(!labels), labels)}
        </div>
      </div>
      <div className="world-bottom">
        <div className="view-switch">
          <button onClick={() => adjust('home')} title="Perspective view">
            <Icon name="cube" size={16} />
            3D
          </button>
          <button onClick={onMap}>Replay</button>
          <button onClick={onList}>
            <Icon name="list" size={16} />
            List
          </button>
        </div>
        <span className="world-help">
          <Icon name="mouse" size={16} />
          Drag to orbit <b>·</b> Scroll to zoom <b>·</b> Select a tower
        </span>
        <span className="world-count">
          {mapped.length} {mapped.length === 1 ? 'tower' : 'towers'}
          {visible.length > mapped.length ? ' of ' + visible.length : ''}
        </span>
        {tool(expanded ? 'shrink' : 'expand', expanded ? 'Exit focus mode' : 'Focus mode', () =>
          setExpanded(!expanded),
        )}
      </div>
    </div>
  );
}
