import { z } from 'zod';
import { logLevel } from '../config/operations.js';
import { keyMatchesProvider, type LlmProvider } from '../config/provider.js';
import { LlmError } from './error.js';

interface Prompt {
  system: string;
  user: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmClient {
  complete(prompt: Prompt, onUsage?: (usage: TokenUsage) => void): Promise<string>;
}

const tokens = z.number().int().nonnegative();
const anthropicMessage = z.object({
  usage: z.object({ input_tokens: tokens, output_tokens: tokens }).optional(),
  content: z.array(z.object({ type: z.string(), text: z.unknown().optional() })),
});
const groqCompletion = z.object({
  usage: z.object({ prompt_tokens: tokens, completion_tokens: tokens }).optional(),
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })),
});

function readReply(provider: LlmProvider, data: unknown, onUsage?: (usage: TokenUsage) => void) {
  if (provider === 'groq') {
    const { choices, usage } = groqCompletion.parse(data);
    if (usage) onUsage?.({ inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens });
    return choices[0]?.message.content ?? '';
  }
  const { content, usage } = anthropicMessage.parse(data);
  if (usage) onUsage?.({ inputTokens: usage.input_tokens, outputTokens: usage.output_tokens });
  return content.flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n');
}

export function createLlmClient(options: {
  provider?: LlmProvider; apiKey: string; model: string; maxTokens: number; timeoutMs: number; fetch?: typeof fetch;
}): LlmClient {
  const provider = options.provider ?? 'anthropic';
  const groq = provider === 'groq';
  if (!keyMatchesProvider(provider, options.apiKey))
    throw new Error('The API key does not match LLM_PROVIDER');

  const endpoint = groq ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://api.anthropic.com/v1/messages';
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (groq) {
    headers.authorization = 'Bearer ' + options.apiKey;
    headers['user-agent'] = 'Incident-Copilot/0.1';
  } else {
    headers['x-api-key'] = options.apiKey;
    headers['anthropic-version'] = '2023-06-01';
  }
  return {
    async complete({ system, user }, onUsage) {
      let response: Response | undefined;
      try {
        const body = groq ? {
          model: options.model, max_completion_tokens: options.maxTokens, response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        } : {
          model: options.model, max_tokens: options.maxTokens, system, messages: [{ role: 'user', content: user }],
        };
        response = await (options.fetch ?? fetch)(endpoint, {
          method: 'POST', headers, body: JSON.stringify(body),
          redirect: 'error', signal: AbortSignal.timeout(options.timeoutMs),
        });
        if (!response.ok) throw LlmError.fromStatus(response.status);
        const text = readReply(provider, await response.json(), onUsage);
        if (!text.trim()) throw new LlmError('empty_response');
        return options.apiKey ? text.replaceAll(options.apiKey, '[REDACTED]') : text;
      } catch (error) {
        // HTTP status and format distinguish edge blocks from provider errors.
        // Never log request data, exception messages or provider response bodies.
        if (process.env.NODE_ENV === 'production' && logLevel() !== 'silent') {
          console.warn(JSON.stringify({ level: 'warn', msg: 'model_request_failed', provider,
            status: response?.status ?? null, json: response?.headers.get('content-type')?.includes('json') ?? false,
            code: error instanceof LlmError ? error.code : response ? 'invalid_response' : 'transport' }));
        }
        if (error instanceof LlmError) throw new LlmError(error.code);
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
          throw new LlmError('timeout');
        throw new LlmError('http_error');
      }
    },
  };
}
