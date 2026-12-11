import { createHash } from 'node:crypto';

export interface StackFrame {
  file: string;
  functionName: string;
  line: number;
  column: number;
}

export function parseAnalysisFrames(stack: string) {
  const frames: (StackFrame & {inApp: boolean})[] = [];
  for (const line of stack.split('\n')) {
    const entry = line.trim();
    const match = /^at (?:(.*?) \()?(.+?):(\d+):(\d+)\)?$/.exec(entry);
    if (!match) continue;
    const [, functionName = '', rawFile = '', row, column] = match;
    const normalized = rawFile.replaceAll('\\', '/').replace(/^file:\/\//, '');
    if (normalized.startsWith('node:')) continue;
    const inApp = !/(^|\/)node_modules\//.test(normalized);
    frames.push({
      inApp,
      file: !inApp ? normalized : normalized.replace(/^(.*?\/)?(?=(?:src|dist|app|lib)\/)/, ''),
      functionName,
      line: Number(row),
      column: Number(column),
    });
  }
  return frames;
}

export function parseStack(stack: string): StackFrame[] {
  return parseAnalysisFrames(stack).filter(frame => frame.inApp).map(({inApp: _inApp, ...frame}) => frame);
}

export function stackErrorType(stack: string) {
  return /^(?:[\w.]*Error|[\w.]*Exception)(?=[:\s]|$)/.exec(stack.trim())?.[0] ?? '';
}

export function normalizeMessage(message: string, marker = '<n>') {
  return message.trim().replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, marker)
    .replace(/\b\d+\b/g, marker).replace(/\s+/g, ' ');
}

export function fingerprint(message: string, stack: string, frames = parseStack(stack)): string {
  const errorType = stackErrorType(stack);
  const normalizedMessage = normalizeMessage(message, '#');
  const identity = [
    errorType,
    normalizedMessage,
    frames.slice(0, 5).map(({ file, functionName }) => [file, functionName]),
  ];
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}
