import { z } from 'zod';

export const licenses = ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC'] as const;
export const licenseAllowed = (value: unknown): value is typeof licenses[number] =>
  licenses.some(id => id === value);
export const maxPatch = 60_000;
export const maxFiles = 25;
export const windowSize = 30;
export const maxBytes = 15 * 1024 * 1024;
export const noise = 'Ground truth is derived automatically (SZZ) and is noisy; it has not been hand verified.';
export const repoName = /^[a-z0-9][\w.-]*\/[\w.-]+$/i;
export const sha = z.string().regex(/^[0-9a-f]{40}$/);
const text = z.string().min(1);
const positive = z.int().positive();

const file = z.strictObject({
  filename: text, status: text, patch: z.string().max(maxPatch), truncated: z.literal(true).optional(),
  originalLength: positive.optional(),
}).refine(f => f.truncated ? f.patch.length === maxPatch && (f.originalLength ?? 0) > maxPatch
  : f.originalLength === undefined, 'inconsistent patch truncation');

const commit = z.strictObject({
  sha, firstParent: sha.nullable(), message: text, committedAt: z.iso.datetime({offset:true}),
  files: z.array(file).max(maxFiles), fileCount: z.int().nonnegative(), truncated: z.literal(true).optional(),
}).refine(c => c.files.length === Math.min(maxFiles,c.fileCount) &&
  Boolean(c.truncated) === (c.fileCount > maxFiles || c.files.some(f => f.truncated)), 'inconsistent file cap');

export const minedSchema = z.strictObject({
  id: z.string().regex(/^[\w.-]+$/), title: text, tag: z.literal('mined'), bugClass: z.literal('mined'),
  incident: z.strictObject({title:text,errorType:text,message:text.max(300)}), stack:text, expectedCulprit:sha,
  commits:z.array(commit).min(1).max(windowSize),
  source:z.strictObject({
    repo:z.string().regex(repoName), license:z.enum(licenses), issueNumber:positive, fixSha:sha, culpritSha:sha,
    culpritDistance:z.int().min(0).lt(windowSize), blamedLines:positive.max(40), culpritShare:z.number().min(0.6).max(1),
  }),
}).refine(({source,commits,expectedCulprit}) => {
  const culprit = commits[source.culpritDistance];
  return source.culpritSha === expectedCulprit && culprit?.sha === expectedCulprit && !culprit.truncated &&
    new Set(commits.map(c => c.sha)).size === commits.length &&
    commits.every((c,i) => c.sha !== source.fixSha &&
      (i === commits.length-1 ? commits.length === windowSize || c.firstParent === null : c.firstParent === commits[i+1]!.sha));
}, 'invalid first-parent window or culprit');
export type MinedCase = z.infer<typeof minedSchema>;

export const dropReasons = [
  'not_bug', 'bot', 'no_trace', 'unlinked', 'unmerged', 'no_parent', 'no_source_lines',
  'no_deleted_lines', 'too_many_lines', 'no_eligible_blame', 'ambiguous_culprit', 'out_of_window',
  'no_mappable_frame', 'culprit_truncated',
] as const;
export type Drop = typeof dropReasons[number];
const count = z.int().nonnegative();
export const funnelSchema = z.object({
  date: z.iso.date(), queries:z.array(text), repositoriesExamined:count.max(40), repositoriesKept:count,
  repositories:z.array(z.object({repo:z.string().regex(repoName),license:z.enum(licenses),issuesSeen:count,
    kept:count,dropReason:text.nullable()})),
  issuesSeen:count, withTrace:count, withMergedFix:count, withDeletableSourceLines:count,
  kept:count.max(25), drops:z.record(z.enum(dropReasons),count),
}).refine(f => {
  const d = f.drops;
  const sum = (...keys:Drop[]) => keys.reduce((n,k) => n + d[k],0);
  return f.issuesSeen === f.kept + sum(...dropReasons) &&
    f.withTrace === f.issuesSeen - sum('not_bug','bot','no_trace') &&
    f.withMergedFix === f.withTrace - sum('unlinked','unmerged') &&
    f.withDeletableSourceLines === f.withMergedFix - sum('no_parent','no_source_lines','no_deleted_lines','too_many_lines') &&
    f.repositoriesExamined === f.repositories.length &&
    f.repositoriesKept === f.repositories.filter(r => r.kept > 0).length &&
    f.repositories.reduce((n,r) => n+r.kept,0) === f.kept &&
    f.repositories.reduce((n,r) => n+r.issuesSeen,0) === f.issuesSeen &&
    f.repositories.every(r => r.kept <= r.issuesSeen && (r.kept > 0) === (r.dropReason === null));
}, 'inconsistent mining funnel');
export type Funnel = z.infer<typeof funnelSchema>;
