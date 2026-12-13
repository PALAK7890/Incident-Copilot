import { redactSecrets } from '../../src/redact.js';
import type { StackFrame } from '../../src/fingerprint.js';

export function clean(text: string) {
  return redactSecrets(text)
    // Remove the assignment label too, so an escaped newline in serialized JSON cannot extend the match.
    .replace(/\b(?:password|passwd|secret|token|api[_-]?key)\b["']?\s*[:=]\s*\[REDACTED\]/gi,'[REDACTED]')
    .replace(/(?:[a-z]:)?[\\/]+(?:users|home)[\\/]+[^\\/\s:]+[\\/]*/gi, '')
    .replace(/(?<![\w.+%-])[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi,'[email]')
    .replace(/(^|[\s(])@[\w-]+(?![\w/-])/g,'$1[user]')
    .replace(/\b(?:co-authored-by|signed-off-by|reviewed-by|author)\s*:.*$/gim,'[author]');
}

export interface Trace { header: string; frames: StackFrame[] }
const location = /^\s*at\s+.+:\d+:\d+\)?\s*$/;
export function extractTraceBlock(markdown: string): Trace | null {
  const lines = markdown.replace(/\r\n?/g,'\n').split('\n').map(line => line.trim().replace(/^>\s?/, ''));
  for (let i=1; i<lines.length;) {
    const header = lines[i-1]!;
    if (!location.test(lines[i]!)) { i++; continue; }
    const frames: StackFrame[] = [];
    while (i < lines.length && location.test(lines[i]!)) {
      const m = /^at\s+(?:(.*?)\s+\()?(.+):(\d+):(\d+)\)?$/.exec(lines[i++]!);
      if (m) frames.push({functionName:clean(m[1] || '<anonymous>'), file:clean(m[2]!).replaceAll('\\','/'),
        line:Number(m[3]), column:Number(m[4])});
    }
    if (frames.length >= 3 && header && !/^(?:\x60{3}|~~~)/.test(header))
      return {header:clean(header),frames};
  }
  return null;
}

export function parseTraceHeader(block: Trace) {
  const [type,...rest] = clean(block.header).split(':');
  const errorType = type!.trim() || 'Error';
  const message = (rest.join(':').trim() || errorType).slice(0,300);
  return {errorType,message,title:rest.length ? errorType + ': ' + message : message};
}

export function mapFrames(frames: StackFrame[], options: {packageName:string; treePaths:ReadonlySet<string>}) {
  const {packageName,treePaths} = options;
  return frames.flatMap(frame => {
    const path = '/' + frame.file.replaceAll('\\','/');
    const marker = '/node_modules/' + packageName + '/';
    if (!packageName || !path.includes(marker)) return [];
    const relative = path.slice(path.lastIndexOf(marker)+marker.length);
    if (/(^|\/)(node_modules|\.\.?)(\/|$)/.test(relative)) return [];
    const source = relative.replace(/^(?:lib|dist|build|out)\//,'src/');
    const file = [relative,source,...[source,relative].flatMap(p =>
      ['.ts','.tsx'].map(ext => p.replace(/\.js$/,ext)))].find(p => treePaths.has(p));
    return file ? [{...frame,file,inApp:true as const}] : [];
  });
}
