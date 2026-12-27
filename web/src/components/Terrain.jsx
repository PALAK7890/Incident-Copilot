import React, {useEffect, useRef} from 'react';
import {priorityFilter} from '../lib/priority';

// Back-to-front elevation slices. The pins and surface share the same projection.
const peaks = [
  [592, 0.36, 165, 122],
  [350, 0.5, 112, 105],
  [842, 0.59, 151, 130],
];
const bell = (x) => Math.exp(-x * x);
function elevation(x, z) {
  const ripple = Math.sin(19 * z + x * 0.013);
  let h = 0;
  for (const [px, pz, height, radius] of peaks) {
    const dx = (x - px + 32 * ripple + 100 * (z - pz)) / radius;
    h += height * bell(dx) * bell((z - pz) * 5.1);
  }
  return (
    h +
    (12 + 0.063 * h) * ripple +
    14 * Math.sin(x * 0.021 - 11 * z) +
    5 * Math.cos(31 * z + x * 0.043) +
    3 * Math.sin(x * 0.081 + z * 13)
  );
}
function project(x, z) {
  return 203 + z * 235 - elevation(x, z);
}
function paint(canvas, light) {
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = canvas.clientWidth * scale;
  canvas.height = canvas.clientHeight * scale;
  ctx.scale(canvas.width / 1000, canvas.height / 440);
  let seed = 35;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  const base = getComputedStyle(document.documentElement).getPropertyValue('--butter');
  const tone = (h, l, a) => 'hsla(' + h + ', 92%, ' + (light ? Math.max(22, 72 - l) : l) + '%, ' + a + ')';
  for (let i = 0; i < 1900; i++) {
    const x = random() * 1000,
      y = random() * 440;
    ctx.fillStyle = tone(176, 76, random() * 0.45);
    ctx.fillRect(x, y, 1.25, 1.25);
  }
  for (let x = 60; x < 1000; x += 92)
    for (let y = 47; y < 440; y += 84) {
      ctx.fillStyle = tone(185, 68, 0.32);
      ctx.fillRect(x - 3, y, 7, 1);
      ctx.fillRect(x, y - 3, 1, 7);
    }
  const previous = [];
  for (let i = 0; i <= 108; i++) {
    const z = i / 108;
    const ridge = new Path2D();
    const points = [];
    for (let x = 0; x <= 1000; x += 4) {
      const y = project(x, z);
      points.push(y);
      ridge.lineTo(x, y);
    }
    const mask = new Path2D(ridge);
    mask.lineTo(1000, 520);
    mask.lineTo(0, 520);
    ctx.fillStyle = base;
    ctx.fill(mask);
    const fade = Math.min(1, z * 6, (1 - z) * 4);
    const hue = 181 + 21 * Math.sin(9 * z);
    ctx.strokeStyle = tone(hue, 49, 0.34 * fade);
    ctx.lineWidth = 0.65;
    ctx.stroke(ridge);
    points.forEach((y, j) => {
      const x = j * 4;
      const height = 203 + z * 235 - y;
      const energy = Math.max(0, Math.min(1, (height + 10) / 184));
      const hue = 202 - 35 * energy - 12 * Math.sin(x * 0.006 + z * 9);
      const a = fade * (0.22 + 0.66 * energy);
      if (i && previous[j] < y) {
        ctx.strokeStyle = tone(hue, 49, a * 0.54);
        ctx.beginPath();
        ctx.moveTo(x, previous[j]);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      previous[j] = y;
      const d = 0.65 + random() * 1.05 + energy * 0.4;
      ctx.fillStyle = tone(hue, 54 + 28 * energy, fade * (0.27 + random() * 0.52 + energy * 0.3));
      ctx.fillRect(x, y, d, d);
      if (random() < 0.12) ctx.fillRect(x, y - random() * energy * 63, 1.1, 1.1);
    });
  }
}

export function Terrain({rows, inspect, light}) {
  const canvas = useRef(null);
  useEffect(() => {
    const node = canvas.current;
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => paint(node, light));
    observer.observe(node);
    return () => observer.disconnect();
  }, [light]);
  return (
    <div className="terrain">
      <canvas ref={canvas} aria-hidden="true" />
      {rows.slice(0, 3).map((r, i) => {
        const [x, z] = peaks[i];
        return (
          <button
            key={r.projectId + r.id}
            className={'pin priority-' + priorityFilter(r)}
            style={{left: x / 10 + '%', top: project(x, z) / 4.4 + '%'}}
            onClick={() => inspect(r)}
            title={r.message}
            aria-label={'Inspect ' + r.message}
          >
            <span>
              {r.eventCount.toLocaleString()} {r.eventCount === 1 ? 'event' : 'events'}
            </span>
          </button>
        );
      })}
    </div>
  );
}
