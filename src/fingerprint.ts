import { createHash } from 'node:crypto';

export interface StackFrame {
  file: string;
  functionName: string;
  line: number;
  column: number;
}

export function parseStack(stack: string): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const line of stack.split('\n')) {
    const entry = line.trim();
    const match = /^at (?:(.*?) \()?(.+?):(\d+):(\d+)\)?$/.exec(entry);
    if (!match) continue;
    const [, functionName = '', rawFile = '', row, column] = match;
    const normalized = rawFile.replaceAll('\\', '/').replace(/^file:\/\//, '');
    if (normalized.startsWith('node:') || normalized.includes('/node_modules/')) continue;
    frames.push({
      file: normalized.replace(/^(.*?\/)?(?=(?:src|dist|app|lib)\/)/, ''),
      functionName,
      line: Number(row),
      column: Number(column),
    });
  }
  return frames;
}

export function fingerprint(message: string, stack: string): string {
  const frames = parseStack(stack).slice(0, 5);
  const errorType = /^(?:[\w.]*Error|[\w.]*Exception)(?=[:\s]|$)/.exec(stack.trim())?.[0];
  const normalizedMessage = message.trim().replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '#')
    .replace(/\b\d+\b/g, '#').replace(/\s+/g, ' ');
  const identity = [
    errorType ?? '',
    normalizedMessage,
    frames.map(({ file, functionName }) => [file, functionName]),
  ];
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}
