import type { Incident } from './types';

export const MID_THRESHOLD = 20;
export const URGENT_THRESHOLD = 200;
export const priorities = ['urgent', 'mid', 'easy', 'resolved'] as const;
export type PriorityFilter = typeof priorities[number];

export function priority({status, eventCount}: Pick<Incident, 'status' | 'eventCount'>) {
  if (status === 'resolved') return null;
  if (eventCount >= URGENT_THRESHOLD) return 'urgent';
  return eventCount >= MID_THRESHOLD ? 'mid' : 'easy';
}

export const priorityFilter = (incident: Incident): PriorityFilter => priority(incident) ?? 'resolved';
