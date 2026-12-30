import { normalizeEndpoint } from './api';
import type { Connection } from './types';

const storageKey = 'incident-copilot.connections';
export const maskKey = (key: string) => '••••' + (key.length > 4 ? key.slice(-4) : '');
function validated(input: Omit<Connection, 'id'>) {
  const label = input.label.trim(), apiKey = input.apiKey.trim();
  if (!label || !apiKey) throw new Error('Enter a project label, endpoint and key.');
  return {label, endpoint: normalizeEndpoint(input.endpoint), apiKey, ...(input.account === true && {account:true})};
}

export function readConnections(): Connection[] {
  try {
    const rows = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    if (!Array.isArray(rows) || rows.length > 6) return [];
    const connections: Connection[] = [];
    for (const row of rows) {
      if (!row || typeof row.id !== 'string' || !row.id) return [];
      const connection = {id: row.id, ...validated(row)};
      if (connections.some(c => c.id === row.id || c.endpoint === connection.endpoint && c.apiKey === connection.apiKey)) return [];
      connections.push(connection);
    }
    return connections;
  } catch { return []; }
}
export function addConnection(input: Omit<Connection, 'id'>) {
  const item = validated(input);
  const connections = readConnections();
  if (connections.some(c => c.endpoint === item.endpoint && c.apiKey === item.apiKey))
    throw new Error('This endpoint and project key are already connected.');
  if (connections.length >= 6) throw new Error('You can connect up to six projects.');
  const next = [...connections, {id: crypto.randomUUID(), ...item}];
  sessionStorage.setItem(storageKey, JSON.stringify(next));
  return next;
}
export function removeConnection(id: string) {
  const next = readConnections().filter(c => c.id !== id);
  if (next.length) sessionStorage.setItem(storageKey, JSON.stringify(next));
  else sessionStorage.removeItem(storageKey);
  return next;
}
