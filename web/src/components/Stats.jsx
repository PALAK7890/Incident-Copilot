import React from 'react';

export function Stats({projects, incidents}) {
  const stats = [
    [projects === 1 ? 'Project' : 'Projects', projects],
    ['Total events', incidents.reduce((sum, i) => sum + i.eventCount, 0)],
    ['Open', incidents.filter(i => i.status === 'open').length],
    ['Being investigated', incidents.filter(i => i.status === 'investigating').length],
    ['Resolved', incidents.filter(i => i.status === 'resolved').length],
  ];
  return <dl className="stats">{stats.map(([name, value]) =>
    <div key={name}><dt>{name}</dt><dd>{value.toLocaleString()}</dd></div>)}</dl>;
}
