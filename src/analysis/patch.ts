export function parsePatchHunks(patch?: string): Array<{ start: number; end: number }> {
  const ranges = [];
  for (const match of patch?.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@(?: .*)?$/gm) ?? []) {
    const start = Number(match[1]);
    const count = Number(match[2] ?? 1);
    ranges.push({ start, end: start + Math.max(0, count - 1) });
  }
  return ranges;
}
