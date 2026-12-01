import { createHash, randomBytes } from 'node:crypto';

export function hashKey(key: string) {
  return createHash('sha256').update(key).digest('hex');
}

export function createKey() {
  return 'ic_' + randomBytes(32).toString('hex');
}
