export function truncatePatch(patch: string, maxChars: number): string {
  if (patch.length <= maxChars) return patch;
  return patch.slice(0, maxChars) + '\n... [truncated ' + (patch.length - maxChars) + ' chars]';
}

// Deletions have no line number on the new side. A truncated fragment is not a complete diff line.
export function visibleNewLines(patch: string, cap: number): Set<number> {
  let visible = patch.slice(0, cap);
  if (patch.length > cap && patch[cap] !== '\n') {
    visible = visible.slice(0, visible.lastIndexOf('\n') + 1);
  }
  const lines = new Set<number>();
  let next = 0;
  let remaining = 0;
  for (const line of visible.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      next = Number(hunk[1]);
      remaining = Number(hunk[2] ?? 1);
    } else if (remaining > 0 && (line.startsWith(' ') || line.startsWith('+'))) {
      lines.add(next++);
      remaining--;
    }
  }
  return lines;
}
