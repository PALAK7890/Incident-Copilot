import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRiskFile, expandCandidates, expansionScore, hasDependencyFrames, type RankedSuspect } from '../src/analysis/expansion.js';
import { rankSuspects } from '../src/analysis/scoring.js';
import { parseAnalysisFrames } from '../src/fingerprint.js';
import type { GitHubCommit } from '../src/github/types.js';
import { buildPrompt } from '../src/llm/prompt.js';
import { promptKey } from '../src/ranking/review.js';

for (const [label, kind, paths] of [
  ['R1 dependency manifests','dependency_manifest',['package.json','server/package.json','config/package.json','yarn.lock','pnpm-lock.yaml','package-lock.json','npm-shrinkwrap.json']],
  ['R2 environment and config directories','config_file',['.env','.env.production','config/default.json','src/config/db.ts','configs/settings.json']],
  ['R3 configuration formats','config_file',['app.yml','app.yaml','settings.toml','server.ini','site.conf','tsconfig.build.json','jest.config.ts']],
  ['R4 unrelated paths',null,['src/payment.ts','data/users.json','README.md','src/configure.ts','src/configuration.ts']],
] as const) test(label, () => {
  for (const path of paths) assert.equal(classifyRiskFile(path), kind, path);
});

const frames = parseAnalysisFrames('Error\n at dep (/srv/node_modules/example/lib/a.js:12:3)\n at app (src/app.ts:30:2)');
const commit = (sha: string, ...paths: string[]): GitHubCommit => ({
  sha, committedAt: '2026-01-01T00:00:00Z', message: 'case', author: null, htmlUrl: null,
  files: paths.map(filename => ({filename, status:'modified'})),
});
const stack = rankSuspects([commit('a','src/app.ts'),commit('b','src/app.ts')],frames,{topN:5});
const risks = [commit('c','app.yaml'),commit('d','package.json'),commit('e','.env.test'),commit('f','yarn.lock')];
const expand = (matched: RankedSuspect[], commits: GitHubCommit[], topN = 5) => expandCandidates({matched, commits, frames, topN});

test('R5 scores depend only on the kind and dependency frames', () => {
  assert.equal(expansionScore('dependency_manifest', true),0.1);
  assert.equal(expansionScore('dependency_manifest', false),0.06);
  for (const flag of [true,false]) assert.equal(expansionScore('config_file',flag),0.05);
});
test('R6 recognizes only external dependency frames', () => {
  assert.equal(hasDependencyFrames(frames), true);
  assert.equal(hasDependencyFrames(frames.filter(f => f.inApp)), false);
  assert.equal(hasDependencyFrames([{...frames[0]!, inApp:true}]), false);
});
test('R7 multiple kinds use the manifest score and group file evidence', () => {
  const [s] = expand([], [commit('mixed','.env','package.json','server/package.json','.env')]);
  assert.equal(s!.score,0.10);
  assert.deepEqual(s!.evidence,[{reason:'config_file',files:['.env']},{reason:'dependency_manifest',files:['package.json','server/package.json']}]);
});
test('R8 matched suspects keep their rank and three open slots get filled', () => {
  const result = expand(stack, risks);
  assert.equal(result.length,5);
  assert.deepEqual(result.slice(0,2),stack);
  assert.deepEqual(result.map(s => s.rank),[1,2,3,4,5]);
});
test('R9 a full or oversized matched shortlist is preserved', () => {
  for (const n of [1,2]) assert.deepEqual(expand(stack,risks,n),stack);
});
test('R10 score precedes recency and equal scores prefer newer commits', () => {
  const recent = {...risks[3]!,committedAt:'2026-02-01T00:00:00Z'};
  assert.deepEqual(expand([], [risks[0]!,risks[1]!,recent]).map(s=>s.sha),['f','d','c']);
});
test('R11 matched shas are excluded and unrelated commits never fill a slot', () => {
  assert.deepEqual(expand(stack,[commit('a','package.json'),commit('other','README.md')]),stack);
});
test('R12 no evidence leaves the shortlist empty', () => {
  assert.deepEqual(expand([], [commit('other','src/unrelated.ts')]),[]);
});
test('R13 nomination and deterministic score describe each candidate', () => {
  const result = expand(stack,[risks[0]!]);
  assert.deepEqual(result.map(s => [s.nomination,s.deterministicScore]),[['stack_match',0.4],['stack_match',0.4],['risk_file',0.05]]);
  assert.deepEqual(result.at(-1)!.evidence,[{reason:'config_file',files:['app.yaml']}]);
});
test('R14 a risk hint and attribute appear only for visible risk nominations', () => {
  const sample = {sha:'a', message:'case', author:null, committedAt:null, deterministicScore:0.4, files:[]};
  const input = {incident:{title:'example',message:'failure',errorType:'Error'},frames:[],candidates:[sample]};
  const budget = {maxChars:24000};
  const original = buildPrompt(input,budget);
  // Frozen from the pre-expansion production prompt.
  assert.equal(promptKey(original),'addc85d4bb2b22ecefb55c1973a17d9f0cb556c330ab014bfcecd91ca2be732d');
  const mixed = {...input,candidates:[{...sample,nomination:'stack_match' as const},
    {...sample,sha:'b',nomination:'risk_file' as const,deterministicScore:0.1}]};
  const prompt = buildPrompt(mixed,budget);
  assert.ok(prompt.user.includes('<commit sha="a" deterministic_score="0.4">'));
  assert.ok(prompt.user.includes('<commit sha="b" deterministic_score="0.1" nomination="risk_file">'));
  assert.equal(prompt.system,original.system + '\nA commit with nomination="risk_file" was nominated only because it changed configuration or dependency files, not because it touched the failing code; judge it on whether its change plausibly explains the error.');
  assert.deepEqual(buildPrompt(mixed,{maxChars:original.system.length + original.user.length}),original);
});
