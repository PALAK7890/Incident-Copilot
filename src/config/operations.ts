import { validDailyLimit } from '../postmortem/config.js';

export function retentionDays(env = process.env) {
  const value = env.RETENTION_DAYS;
  return value !== undefined && validDailyLimit(value) ? Number(value) : 90;
}

export function logLevel(env = process.env): 'info' | 'silent' {
  return env.LOG_LEVEL === 'silent' ? 'silent' : 'info';
}
