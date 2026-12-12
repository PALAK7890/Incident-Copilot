import {test,expect} from 'vitest';
import {relativeTime,spanText,whereSummary,topAppFrame,githubFileUrl,nominationLabel,statusLabel,
  strengthText,strengthHelp,needsAttention,headline,suspectsReason,modelReason,similarReason,eventFrames} from '../src/lib/plain';
import {incident,detail,suspect} from './fixtures';
import {now,checks,reviews,searches,internal} from './plain-cases';

const ago = seconds => new Date(now-seconds*1000).toISOString();
test('C1 relative time floors minutes, hours and days',()=>{
  for(const [seconds,text] of [[30,'just now'],[60,'1 minute ago'],[119,'1 minute ago'],[3599,'59 minutes ago'],
    [3600,'1 hour ago'],[7200,'2 hours ago'],[86399,'23 hours ago'],[86400,'1 day ago'],[172800,'2 days ago'],[-30,'just now']])
    expect(relativeTime(now,ago(seconds))).toBe(text);
  expect(relativeTime(now,'x')).toBe('unknown time');
});
test('C2 event span uses complete units',()=>{
  for(const [seconds,text] of [[30,'under a minute'],[60,'1 minute'],[121,'2 minutes'],[3600,'1 hour'],
    [10800,'3 hours'],[90000,'1 day'],[176400,'2 days']]) expect(spanText(ago(seconds),ago(0))).toBe(text);
  expect(spanText('x',ago(0))).toBe('an unknown period');
});
const app={functionName:'charge',file:'src/app.ts',line:17,column:8,inApp:true};
const lib={...app,file:'node_modules/lib.js',inApp:false};
test('C3 location distinguishes named, unnamed and library frames',()=>{
  expect(whereSummary([lib,app])).toBe('charge in src/app.ts at line 17');
  expect(whereSummary([{...app,functionName:'<anonymous>'}])).toBe('an anonymous function in src/app.ts at line 17');
  expect(whereSummary([lib])).toBe('The stack trace has no application frames, so the failing code is inside a library or unknown.');
});
test('C4 frame selection accepts the real API shape and restores omitted library frames',()=>{
  expect(topAppFrame([lib,app])).toBe(app);expect(topAppFrame([lib])).toBeNull();
  expect(eventFrames(null)).toEqual([]);
  const stackTrace='TypeError: x\n at charge (node_modules/lib.js:17:8)\n at charge (/srv/src/app.ts:17:8)';
  expect(eventFrames({frames:[null,{}, {...app,inApp:undefined}],stackTrace})).toEqual([app,lib]);
  expect(eventFrames({frames:[lib,app],stackTrace})).toEqual([app,lib]);
  expect(eventFrames({frames:[],stackTrace:' at node:internal/task:7:8'})[0]).toMatchObject({inApp:false,functionName:'<anonymous>'});
});
test('C5 only repository paths pinned to a commit produce safe file links',()=>{
  const url=(file,line,release='a41f9c2',repo='PALAK7890/Incident-Copilot')=>githubFileUrl(repo,release,file,line);
  expect(url('demo/src/orders.js',4)).toBe('https://github.com/PALAK7890/Incident-Copilot/blob/a41f9c2/demo/src/orders.js#L4');
  expect(url('src/a b.js',0)).toMatch(/src\/a%20b.js$/);
  expect(url('a#b.js')).toMatch(/a%23b.js$/);
  for(const path of ['../etc/passwd','src/./a','/a','a/','x//y','x\\y','a\nb','a\u007fb'])expect(url(path)).toBeNull();
  for(const release of ['v1.2.0','123456','a'.repeat(41),null])expect(url('a',4,release)).toBeNull();
  expect(url('a',4,'a41f9c2','not a repo')).toBeNull();
  expect(url('a',1.5)).not.toContain('#L');
});
test('C6 plain status and commit descriptions',()=>{
  expect(['stack_match','risk_file','other'].map(nominationLabel)).toEqual(['Changed the failing code','Changed config or dependencies','Possible cause']);
  expect(['open','investigating','resolved'].map(statusLabel)).toEqual(['Open','Being investigated','Resolved']);
});
test('C7 match is not a probability',()=>{
  expect(strengthText(.864)).toBe('86% match');
  expect(strengthHelp).toContain('not the chance that this commit caused the error');
});
const row=(id,eventCount,age=0)=>incident(id,{eventCount,lastSeen:ago(age)});
const rows=[row('a',3),row('c',200,5),row('b',200),row('d',30),row('e',240),row('aa',200),incident('z',{status:'resolved',eventCount:900})];
test('C8 unresolved rows sort by priority, volume, recency and id',()=>{
  expect(needsAttention(rows).map(i=>i.id)).toEqual(['e','aa','b']);
  expect(needsAttention(rows,10).map(i=>i.id)).toEqual(['e','aa','b','c','d','a']);
});
test('C9 headline counts urgent and unresolved incidents',()=>{
  expect(headline([rows.at(-1)])).toBe('Nothing needs attention.');
  expect(headline([rows[0]])).toBe('1 unresolved incident.');
  expect(headline([rows[0],rows[1],rows[3]])).toBe('3 unresolved incidents, 1 urgent.');
});
const withCause=fields=>detail(incident(),{suspects:[suspect()],...fields});
test('C10 commit check explanations include the exact two minute boundary',()=>{
  for(const [fields,text] of checks)expect(suspectsReason(detail(incident(),fields),now)).toMatchObject({kind:expect.any(String),text});
  expect(suspectsReason(withCause(),now)).toBeNull();
});
test('C11 model and search messages cover pending, failed, skipped and complete states',()=>{
  for(const [fields,text] of reviews)expect(modelReason(withCause(fields))).toBe(text);
  for(const [fields,text] of searches)expect(similarReason(detail(incident(),fields))).toBe(text);
  expect(modelReason(withCause({llmStatus:'done'}))).toBeNull();
  expect(modelReason(detail())).toBeNull();
  expect(similarReason(withCause({similar:[{}],embeddingStatus:'done'}))).toBeNull();
});
test('C12 explanations never display implementation vocabulary',()=>{
  const labels=[...checks.map(([f])=>suspectsReason(detail(incident(),f),now).text),
    ...reviews.map(([f])=>modelReason(withCause(f))),...searches.map(([f])=>similarReason(withCause(f))),
    nominationLabel('risk_file'),nominationLabel('stack_match'),strengthHelp,whereSummary([lib])];
  expect(labels.join(' ')).not.toMatch(internal);
});
