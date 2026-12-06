import { redactSecrets } from '../redact.js';
import { boundedText, cleanProse, type Content, type Prose } from './schema.js';

export interface Facts {
  incident: {title: string; project: string; eventCount: number; firstSeen: string; lastSeen: string;
    analyzedAt: string | null; resolvedAt: string | null; note: string | null; fixSha: string | null;
    summary: string | null; rootCause: string | null};
  firstEvent: {errorType: string; release: string | null; message: string; frames: string[]};
  suspects: {sha: string; score: number; message: string; reasoning: string | null}[];
  regressionOf: string | null;
}

export function duration({firstSeen, lastSeen}: Facts['incident']) {
  const minutes = Math.floor((Date.parse(lastSeen) - Date.parse(firstSeen)) / 60_000);
  return Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm';
}
export function buildTimeline({incident: i, firstEvent, suspects, regressionOf}: Facts): Content['timeline'] {
  const entries: Content['timeline'] = [];
  const add = (at: string, kind: string, text: string) =>
    entries.push({at: new Date(at).toISOString(), kind, text: boundedText(text,400)});
  add(i.firstSeen, 'first_seen', 'First error captured (' + firstEvent.errorType + '), release ' + (firstEvent.release || 'unknown'));
  if (regressionOf) add(i.firstSeen, 'regression', 'Recurrence of incident #' + regressionOf + ', previously resolved');
  if (Date.parse(i.lastSeen) > Date.parse(i.firstSeen)) add(i.lastSeen, 'last_seen', 'Most recent occurrence; ' + i.eventCount + ' events in total');
  const top = suspects[0];
  if (i.analyzedAt) add(i.analyzedAt, 'analysis', top ? 'Analysis ranked ' + suspects.length + ' suspect commits; top: ' +
    top.sha.slice(0,7) + ' (' + Math.round(top.score * 100) + '%)' : 'Analysis found no suspect commits');
  if (i.resolvedAt) add(i.resolvedAt, 'resolved', 'Marked resolved' + (i.fixSha ? '; fix commit ' + i.fixSha.slice(0,7) : ''));
  return entries.sort((a,b) => a.at.localeCompare(b.at));
}

export function templateDraft(facts: Facts): Content {
  const {incident: i, suspects: [top]} = facts;
  const fix = i.fixSha?.slice(0,7);
  const actionItems: Prose['actionItems'] = [];
  if (!fix) actionItems.push({title: 'Confirm the root cause and record the fix commit', priority: 'high', owner: null});
  if (facts.regressionOf && facts.firstEvent.frames[0]) actionItems.push({
    title: 'Add a regression test for ' + facts.firstEvent.frames[0], priority: 'medium', owner: null});
  if (!actionItems.length) actionItems.push({title: 'Review this incident and add follow-up actions', priority: 'low', owner: null});
  let rootCause = 'Undetermined.';
  if (i.note || fix) {
    rootCause = 'Recorded fix: ' + [i.note, fix && '(commit ' + fix + ')'].filter(Boolean).join(' ') + '.';
  } else if (top) {
    const prefix = 'Most likely related change: ' + top.sha.slice(0,7) + ' ';
    const qualification = ' (score ' + Math.round(top.score * 100) + '%). Not confirmed.';
    rootCause = prefix + boundedText(top.message, 1500 - prefix.length - qualification.length) + qualification;
  }
  return {...cleanProse({
    summary: redactSecrets(i.title).slice(0,700) + ' occurred ' + i.eventCount + ' times in ' + redactSecrets(i.project).slice(0,300) +
      ' between ' + i.firstSeen + ' and ' + i.lastSeen + (i.resolvedAt ? ' and was resolved at ' + i.resolvedAt : '. Resolution time was not recorded') + '.',
    impact: i.eventCount + ' error events were recorded over ' + duration(i) + '. User and revenue impact were not measured.',
    rootCause, contributingFactors: [], actionItems,
  }), timeline: buildTimeline(facts)};
}
