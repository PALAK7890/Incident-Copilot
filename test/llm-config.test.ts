import assert from 'node:assert/strict';
import test from 'node:test';
import { analysisConfig } from '../src/analysis/config.js';

test('68: uses model defaults and accepts valid environment overrides', () => {
  const defaults = { model: 'claude-sonnet-5-5', timeoutMs: 30000, maxTokens: 1500, maxSuspects: 5, maxPromptChars: 24000 };
  assert.deepEqual(analysisConfig({}).llm, defaults);
  assert.deepEqual(analysisConfig({
    LLM_API_KEY: 'test-secret', LLM_MODEL: ' ', LLM_TIMEOUT_MS: '9999999999', LLM_MAX_TOKENS: '-1',
    LLM_MAX_SUSPECTS: '1.5', LLM_MAX_PROMPT_CHARS: 'none',
  }).llm, defaults);
  assert.deepEqual(analysisConfig({
    LLM_MODEL: 'model', LLM_TIMEOUT_MS: '1000', LLM_MAX_TOKENS: '42',
    LLM_MAX_SUSPECTS: '2', LLM_MAX_PROMPT_CHARS: '5000',
  }).llm, { model: 'model', timeoutMs: 1000, maxTokens: 42, maxSuspects: 2, maxPromptChars: 5000 });
});
