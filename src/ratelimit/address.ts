import { isIP } from 'node:net';

export function normalizeIp(ip?: string) {
  const address = ip?.toLowerCase().split('%')[0] ?? '';
  if (isIP(address) === 4) return address;
  if (isIP(address) !== 6) return 'unknown';

  // The URL parser canonicalizes embedded dotted IPv4 and all valid IPv6 spellings.
  const canonical = new URL('http://[' + address + ']').hostname.slice(1, -1);
  const [prefix, suffix = ''] = canonical.split('::');
  const left = prefix ? prefix.split(':') : [];
  const right = suffix ? suffix.split(':') : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    const bytes = groups.slice(6).flatMap(group => {
      const pair = parseInt(group, 16);
      return [pair >> 8, pair & 255];
    });
    return bytes.join('.');
  }
  return groups.slice(0, 4).join(':');
}

export function secondsUntilNextUtcMidnight(now: number) {
  const next = new Date(now);
  next.setUTCHours(24, 0, 0, 0);
  return Math.max(1, Math.ceil((next.getTime() - now) / 1000));
}
