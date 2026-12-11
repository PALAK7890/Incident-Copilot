import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { analysisConfig } from '../src/analysis/config.js';
import { parsePatchHunks } from '../src/analysis/patch.js';
import { prepare } from '../src/eval/runner.js';
import { loadScenarios, scenarioSchema } from '../src/eval/scenarios.js';
import { parseStack } from '../src/fingerprint.js';
import { redactSecrets } from '../src/redact.js';

const dir = 'eval/scenarios';
const scenarios = await loadScenarios(dir);
test('E17 nineteen valid scenarios have distinct identities', () => {
  assert.equal(scenarios.length, 19);
  assert.equal(new Set(scenarios.map(s => s.id)).size, 19);
});
test('E18 corpus has labeled difficult cases and null culprits', () => {
  assert.equal(scenarios.filter(s => s.expectedCulprit).length, 15);
  assert.equal(scenarios.filter(s => s.tag === 'unanswerable').length, 4);
  assert.ok(scenarios.filter(s => s.tag === 'easy').length >= 6);
  assert.ok(scenarios.filter(s => s.tag === 'hard').length >= 3);
});
test('E19 every window contains plausible alternatives', () => {
  for (const s of scenarios) {
    assert.ok(s.commits.length >= 4 && s.commits.length <= 8);
    assert.ok(s.commits.filter(c => c.sha !== s.expectedCulprit).length >= 2);
  }
});
test('E20 difficulty labels agree with the production shortlist', () => {
  for (const s of scenarios) {
    const { candidates } = prepare(s, analysisConfig({}));
    assert.equal(s.tag, !s.expectedCulprit ? 'unanswerable' : candidates[0]?.commitSha === s.expectedCulprit ? 'easy' : 'hard', s.id);
  }
});
test('E21 every diff parses and declares the correct old and new line counts', () => {
  for (const s of scenarios) for (const c of s.commits) for (const {patch} of c.files) {
    assert.ok(parsePatchHunks(patch).length > 0);
    const [header, ...lines] = patch.split('\n');
    const match = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(header!);
    assert.ok(match);
    assert.equal(lines.filter(l => /^[ -]/.test(l)).length, Number(match[1] ?? 1));
    assert.equal(lines.filter(l => /^[ +]/.test(l)).length, Number(match[2] ?? 1));
  }
});
test('E22 rejects bad shas duplicates missing culprits and empty windows', () => {
  const s = scenarios[0]!;
  for (const changed of [
    {expectedCulprit:'f'.repeat(40)}, {commits:[...s.commits,s.commits[0]]},
    {commits:[{...s.commits[0],sha:'bad'}]}, {commits:[]},
  ]) assert.equal(scenarioSchema.safeParse({...s,...changed}).success, false);
});
test('E23 fixtures contain no recognized credentials', async () => {
  for (const name of await readdir(dir)) {
    const raw = await readFile(dir + '/' + name,'utf8');
    assert.equal(redactSecrets(raw),raw);
  }
});
test('E24 every trace has application context', () => {
  for (const s of scenarios) assert.ok(parseStack(s.stack).length, s.id);
});
