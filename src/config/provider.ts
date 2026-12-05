export const providers = {
  anthropic: { keyEnv: 'LLM_API_KEY', defaultModel: 'claude-sonnet-5-5' },
  groq: { keyEnv: 'GROQ_API_KEY', defaultModel: 'llama-3.3-70b-versatile' },
} as const;

export type LlmProvider = keyof typeof providers;

export function parseProvider(value: string | undefined): LlmProvider | undefined {
  if (value === undefined || value === 'anthropic') return 'anthropic';
  if (value === 'groq') return 'groq';
  return undefined;
}

export function keyMatchesProvider(provider: LlmProvider, key: string) {
  return provider === 'groq' ? !key.startsWith('sk-ant-') : !key.startsWith('gsk_');
}
