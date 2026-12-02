export function truncatePatch(patch: string, maxChars: number): string {
  if (patch.length <= maxChars) return patch;
  return patch.slice(0, maxChars) + '\n... [truncated ' + (patch.length - maxChars) + ' chars]';
}
