import { maxFiles, maxPatch, windowSize, type MinedCase } from '../../src/eval/mined/schema.js';
import { clean } from './trace.js';

export type RunGit = (...args: string[]) => string;
export type Range = {path:string; start:number; end:number};
export const isBulkCommit = (fileCount:number) => fileCount > 50;
export function isTestOrDocPath(path:string) {
  return /(?:^|[./_-])(?:tests?|__tests__|spec|docs|examples|fixtures|node_modules|dist|build)(?:[./_-]|$)/i.test(path);
}
const source = (file:string) => /\.(?:[cm]?js|jsx|tsx?)$/.test(file) && !isTestOrDocPath(file);
export function selectFixLines(unifiedDiff:string, filters = {source, maxLines:40}) {
  const ranges: Range[] = [];
  let file = '', old = 0, sawSource = false, deleted = 0, inHunk = false;
  for (const line of unifiedDiff.split('\n')) {
    if (line.startsWith('diff --git ')) { inHunk = false; file = ''; }
    if (!inHunk && /^(--- a|\+\+\+ b)\//.test(line)) {
      file = line.slice(6).split('\t')[0]!;
      sawSource ||= filters.source(file);
    }
    const header = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(line);
    if (header) { old = Number(header[1]); inHunk = true; continue; }
    if (!inHunk || !filters.source(file)) continue;
    if (line.startsWith('-')) {
      const prev = ranges.at(-1);
      if (prev && prev.path === file && prev.end + 1 === old) prev.end++;
      else ranges.push({path:file,start:old,end:old});
      deleted++;
    }
    if (/^[ -]/.test(line)) old++;
  }
  const reason = !sawSource ? 'no_source_lines' : !deleted ? 'no_deleted_lines' :
    deleted > filters.maxLines ? 'too_many_lines' : null;
  return {ranges,deleted,reason} as const;
}

export function isWhitespaceOnly(diff:string) {
  const parts = [[],[]] as [string[],string[]];
  let hunk = false;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) hunk = false;
    if (line.startsWith('@@ ')) hunk = true;
    if (!hunk || !/^[+-]/.test(line)) continue;
    parts[line[0] === '-' ? 0 : 1].push(line.slice(1));
  }
  const code = (lines:string[]) => lines.join('\n').replace(/\/\*[\s\S]*?\*\//g,'')
    .replace(/^\s*\*.*$/gm,'').replace(/\/\/.*$/gm,'').replace(/\s+/g,'');
  return code(parts[0]) === code(parts[1]);
}

const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const parents = (git:RunGit, sha:string) => git('rev-list','-1','--parents',sha).trim().split(' ').slice(1);
const changes = (git:RunGit, base:string, sha:string) =>
  git('diff','--no-renames','--name-status','-z',base,sha).split('\0').slice(0,-1);
export const diffOf = (git:RunGit, base:string, sha:string, ...paths:string[]) =>
  git('diff','--no-renames','--no-ext-diff','--no-textconv','--no-color','--unified=3',base,sha,'--',...paths);

export function szzBlame(runGit:RunGit, parentSha:string, ranges:Range[]) {
  const counts = new Map<string,number>();
  for (const r of ranges) {
    const blame = runGit('blame','-w','-C','-M','--porcelain','-L',r.start+','+r.end,parentSha,'--',r.path);
    for (const [,sha] of blame.matchAll(/^([a-f0-9]{40}) \d+ \d+(?: \d+)?$/gm))
      counts.set(sha!, (counts.get(sha!) ?? 0) + 1);
  }
  for (const sha of counts.keys()) {
    const ps = parents(runGit,sha);
    const base = ps[0] ?? emptyTree;
    if (ps.length > 1 || isBulkCommit(changes(runGit,base,sha).length/2) ||
        isWhitespaceOnly(diffOf(runGit,base,sha))) counts.delete(sha);
  }
  return counts;
}

export function pickCulprit(counts: ReadonlyMap<string,number>, {minShare} = {minShare:0.6}) {
  const total = [...counts.values()].reduce((sum,n) => sum+n,0);
  const winner = [...counts].sort((a,b) => b[1]-a[1])[0];
  if (!winner || !total) return {reason:'no_eligible_blame'} as const;
  if (winner[1]/total < minShare) return {reason:'ambiguous_culprit'} as const;
  return {reason:null,culpritSha:winner[0],blamedLines:winner[1],culpritShare:winner[1]/total} as const;
}

export function windowOf(runGit:RunGit, parentSha:string, n = windowSize) {
  return runGit('rev-list','--first-parent','-n',String(n),parentSha).trim().split('\n').filter(Boolean);
}

export function locateCulprit(git:RunGit, parent:string, fix:string) {
  const selected = selectFixLines(diffOf(git,parent,fix));
  if (selected.reason) return {reason:selected.reason};
  const choice = pickCulprit(szzBlame(git,parent,selected.ranges));
  if (choice.reason) return {reason:choice.reason};
  const window = windowOf(git,parent);
  const culpritDistance = window.indexOf(choice.culpritSha);
  if (culpritDistance < 0) return {reason:'out_of_window'} as const;
  return {...choice,window,culpritDistance};
}

export function capFiles(files:{filename:string;status:string;patch:string}[], fileCount=files.length) {
  const capped = files.slice(0,maxFiles).map(file => file.patch.length <= maxPatch ? file :
    {...file,patch:file.patch.slice(0,maxPatch),truncated:true as const,originalLength:file.patch.length});
  return {files:capped,fileCount,...(fileCount > maxFiles || capped.some(f => 'truncated' in f) ? {truncated:true as const} : {})};
}

export function readCommit(git:RunGit, sha:string):MinedCase['commits'][number] {
  const [committedAt,subject,author,committer] = git('show','-s','--format=%cI%x00%s%x00%an%x00%cn',sha).trimEnd().split('\0');
  const scrub = (value:string) => [author,committer].reduce<string>((s,name) =>
    name ? s.replaceAll(name,'[author]') : s,clean(value));
  const firstParent = parents(git,sha)[0] ?? null;
  const base = firstParent ?? emptyTree;
  const list = changes(git,base,sha);
  const paths:string[] = [];
  for (let i=1;i<list.length && paths.length<maxFiles;i+=2) paths.push(list[i]!);
  const patches = paths.length ? diffOf(git,base,sha,...paths).split(/^diff --git /m).slice(1) : [];
  const files = paths.map((filename,i) => {
    const diff = patches[i] ?? '';
    const start = diff.search(/^@@ /m);
    const code = list[i*2];
    return {filename:scrub(filename),status:code==='A'?'added':code==='D'?'removed':'modified',
      patch:start<0?'':scrub(diff.slice(start))};
  });
  return {sha,firstParent,committedAt:committedAt!,message:scrub(subject || '(empty subject)'),...capFiles(files,list.length/2)};
}
