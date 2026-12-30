// Sample counts are exact per UTC minute. Rows predating the migration have
// only a last-seen count, so show them once at lastSeen rather than interpolate.
export function frames(rows) {
  return [
    ...new Set(
      rows
        .flatMap((r) => [
          ...(r.samples?.length ? r.samples.map((s) => Date.parse(s.at)) : [Date.parse(r.lastSeen)]),
          Date.parse(r.resolvedAt),
        ])
        .filter(Number.isFinite),
    ),
  ].sort((a, b) => a - b);
}
export function replay(rows, at) {
  if (at == null) return rows;
  return rows.flatMap((r) => {
    const points = r.samples ?? [];
    const count = points.length
      ? points.reduce((n, p) => n + (Date.parse(p.at) <= at ? p.count : 0), 0)
      : Date.parse(r.lastSeen) <= at
        ? r.eventCount
        : 0;
    if (!count) return [];
    const resolved = Date.parse(r.resolvedAt) <= at || (!r.resolvedAt && r.status === 'resolved');
    return [{ ...r, eventCount: count, status: resolved ? 'resolved' : 'open' }];
  });
}
export function graph(rows) {
  const nodes = new Map(),
    edges = [];
  for (const row of rows) {
    const label = row.service || row.message;
    const key = row.service || row.id;
    const item = nodes.get(key) ?? { key, label, rows: [], count: 0, dependencies: new Set() };
    item.rows.push(row);
    item.count += row.eventCount;
    for (const target of row.dependencies ?? []) if (target !== key) item.dependencies.add(target);
    nodes.set(key, item);
  }
  for (const node of nodes.values())
    for (const key of node.dependencies) {
      if (!nodes.has(key)) nodes.set(key, { key, label: key, rows: [], count: 0, dependencies: new Set() });
      edges.push([node, nodes.get(key)]);
    }
  return { nodes: [...nodes.values()], edges };
}
