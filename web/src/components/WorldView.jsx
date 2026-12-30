import React, {useEffect, useRef, useState, useMemo} from 'react';
import {Priority} from './Priority';
import {createWorld} from '../scene/createWorld';
import {priorityFilter} from '../lib/priority';
import {selectTowers} from '../lib/incidents';
import {needsAttention} from '../lib/plain';

const keyCommands = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  '+': 'closer',
  '=': 'closer',
  '-': 'farther',
  Home: 'home',
};

// Project only the top markers. Keep the per-frame updates outside React's render cycle.
function locateMarkers(host, world) {
  if (!host || !world || !host.children.length) return;
  const width = host.clientWidth,
    height = host.clientHeight;
  const drawn = [];
  // Projected markers sit above their roof anchors. Leave the actual heading,
  // project picker and totals unobstructed as their widths change with content.
  const stage = host.closest('.city-view');
  const origin = host.getBoundingClientRect();
  const blocked = Array.from(stage?.querySelectorAll('.page-head h1, .stats, .world-source') ?? [],
    el => el.getBoundingClientRect()).filter(rect => rect.width && rect.height);
  const overlapsHeader = ({x, y}) => blocked.some(rect =>
    origin.left + x + 84 > rect.left && origin.left + x - 84 < rect.right &&
    origin.top + y - 74 < rect.bottom && origin.top + y - 20 > rect.top);
  for (const tag of host.children) {
    const {project, id} = tag.dataset;
    const point = world.project(project, id);
    // Reserve space for the mobile summary and for camera controls at the bottom.
    const roomY = height <= 500 ? 70 : width < 720 ? (height <= 640 ? 218 : 244) : 128;
    const bottom = width <= 740 && height > 500 ? 160 : 45;
    const display =
      point &&
      point.x > 58 &&
      point.x < width - 58 &&
      point.y > 70 &&
      point.y < height - bottom &&
      !(point.y < roomY && (width < 720 || point.x < 300 || point.x > width - 465)) &&
      !overlapsHeader(point) &&
      drawn.length < 3 &&
      (width > 620 || !drawn.length) &&
      !drawn.some(
        (p) =>
          Math.abs(p.x - point.x) < Math.max(134, Math.min(width * 0.18, 220)) && Math.abs(p.y - point.y) < 140,
      );
    tag.hidden = !display;
    if (display) {
      drawn.push(point);
      tag.style.transform = 'translate3d(' + Math.round(point.x) + 'px,' + Math.round(point.y) + 'px,0)';
    }
  }
}

export function WorldView({
  model,
  active,
  onSelect,
  onUnavailable,
  createRenderer,
  hidden,
  camera,
  labels,
  light,
}) {
  const host = useRef(null),
    world = useRef(null),
    callbacks = useRef({}),
    tags = useRef(null);
  callbacks.current = {onSelect, onUnavailable};
  const [hover, setHover] = useState(null);
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  );
  const markers = useMemo(() => {
    if (!labels || hidden) return [];
    const visible = model.islands.flatMap((p) =>
      selectTowers(p.incidents)
        .filter((i) => active.has(priorityFilter(i)))
        .map((i) => ({...i, projectId: p.id})),
    );
    const selected = visible.find(
      (i) => i.projectId === model.selection?.projectId && i.id === model.selection?.id,
    );
    return selected ? [selected] : needsAttention(visible, 8);
  }, [labels, hidden, model, active]);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    media?.addEventListener('change', change);
    return () => media?.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    let instance;
    try {
      instance = createWorld(host.current, {
        reducedMotion: reduced,
        createRenderer,
        onHover: setHover,
        onFrame: () => locateMarkers(tags.current, world.current),
      });
    } catch {
      callbacks.current.onUnavailable();
      return;
    }
    world.current = instance;
    if (camera) camera.current = instance;
    instance.onSelect((value) => callbacks.current.onSelect(value));
    return () => {
      world.current = null;
      if (camera) camera.current = null;
      instance.dispose();
    };
  }, [reduced, createRenderer, camera]);
  useEffect(() => {
    world.current?.setTheme?.(light);
  }, [light, reduced, createRenderer]);
  useEffect(() => {
    world.current?.update(model);
  }, [model, reduced, createRenderer]);
  useEffect(() => {
    world.current?.setFilter(active);
  }, [active, reduced, createRenderer]);
  useEffect(() => {
    if (!hidden) world.current?.resize();
  }, [hidden]);
  useEffect(() => {
    if (world.current?.project) locateMarkers(tags.current, world.current);
  }, [markers]);
  function move(e) {
    if (keyCommands[e.key]) {
      e.preventDefault();
      world.current?.command(keyCommands[e.key]);
    }
  }
  return (
    <div className="world-view" hidden={hidden}>
      <div
        className="renderer"
        ref={host}
        tabIndex={0}
        onKeyDown={move}
        role="group"
        aria-label="Incident map. Use arrow keys to rotate, plus and minus to zoom, Home to reset. Open the project menu for all incidents."
      />
      <div className="tower-tags" ref={tags}>
        {markers.map((row) => (
          <div
            key={row.projectId + ':' + row.id}
            className={'tower-tag priority-' + priorityFilter(row)}
            data-project={row.projectId}
            data-id={row.id}
          >
            <button
              title={row.message}
              aria-label={'Inspect ' + row.message + ', ' + row.eventCount + ' events'}
              onClick={() => onSelect({projectId: row.projectId, id: row.id})}
            >
              <Priority level={priorityFilter(row)} />
              {row.eventCount.toLocaleString()} {row.eventCount === 1 ? 'event' : 'events'}
            </button>
          </div>
        ))}
      </div>
      {hover && (
        <div
          className="tooltip"
          style={{
            left: Math.max(4, Math.min(hover.x + 14, host.current.clientWidth - 246)),
            top: Math.max(4, hover.y - 115),
          }}
        >
          <strong>{hover.title}</strong>
          <Priority level={hover.priority} />
          <span>{hover.count} events</span>
        </div>
      )}
    </div>
  );
}
