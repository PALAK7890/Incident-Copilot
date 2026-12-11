import React, {useEffect, useRef, useState} from 'react';
import {Priority} from './Priority';
import {createWorld} from '../scene/createWorld';

export function WorldView({model, active, onSelect, onUnavailable, createRenderer, hidden}) {
  const host = useRef(null), world = useRef(null), callbacks = useRef({});
  callbacks.current = {onSelect, onUnavailable};
  const [hover, setHover] = useState(null);
  const [reduced, setReduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    media?.addEventListener('change', change);
    return () => media?.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    let instance;
    try { instance = createWorld(host.current, {reducedMotion: reduced, createRenderer, onHover: setHover}); }
    catch { callbacks.current.onUnavailable(); return; }
    world.current = instance;
    instance.onSelect(value => callbacks.current.onSelect(value));
    return () => { world.current = null; instance.dispose(); };
  }, [reduced, createRenderer]);
  useEffect(() => { world.current?.update(model); }, [model, reduced, createRenderer]);
  useEffect(() => { world.current?.setFilter(active); }, [active, reduced, createRenderer]);
  useEffect(() => { if (!hidden) world.current?.resize(); }, [hidden]);
  return <div className="world-view" hidden={hidden} aria-hidden="true"><div className="renderer" ref={host}/>
    {hover && <div className="tooltip" style={{left: Math.max(0, Math.min(hover.x + 10, host.current.clientWidth - 210)),
      top: Math.max(0, hover.y - 64)}}><strong>{hover.title}</strong><Priority level={hover.priority}/><span>{hover.count} events</span></div>}</div>;
}
