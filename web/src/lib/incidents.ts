import type { Incident, Status } from "./types";
const statusOrder: Record<Status, number> = {open: 0, investigating: 1, resolved: 2};

export function selectTowers(incidents: Incident[], max = 60) {
  return [...incidents].sort((a, b) => statusOrder[a.status] - statusOrder[b.status]
    || Date.parse(b.lastSeen) - Date.parse(a.lastSeen) || a.id.localeCompare(b.id)).slice(0, max);
}

export function mergeIncidents(prev: Incident[], next: Incident[]) {
  const previous = new Map(prev.map(item => [item.id, item]));
  const added: string[] = [], changed: string[] = [];
  const incidents = next.map(item => {
    const old = previous.get(item.id);
    if (!old) { added.push(item.id); return item; }
    previous.delete(item.id);
    if (old.message === item.message && old.status === item.status && old.eventCount === item.eventCount
      && old.service === item.service && old.release === item.release && old.environment === item.environment
      && old.resolvedAt === item.resolvedAt && JSON.stringify(old.dependencies) === JSON.stringify(item.dependencies)
      && JSON.stringify(old.samples) === JSON.stringify(item.samples)
      && old.fingerprint === item.fingerprint && old.firstSeen === item.firstSeen && old.lastSeen === item.lastSeen) return old;
    changed.push(item.id);
    return item;
  });
  return { incidents, added, removed: [...previous.keys()], changed };
}
