import React from 'react';

export function Stats({projects, incidents}) {
  const stats = [
    ['Projects', projects], ['Open incidents', incidents.filter(i => i.status === 'open').length],
    ['Total events', incidents.reduce((sum, i) => sum + i.eventCount, 0)],
    ['Resolved', incidents.filter(i => i.status === 'resolved').length],
  ];
  return <dl className="stats">{stats.map(([name, value]) =>
    <div key={name}><dt>{name}</dt><dd>{value.toLocaleString()}</dd></div>)}</dl>;
}
