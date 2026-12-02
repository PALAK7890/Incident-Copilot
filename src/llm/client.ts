import { z } from 'zod';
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

const content = z.object({
  usage: z.object({ input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative() }).optional(),
  content: z.array(z.object({ type: z.string(), text: z.unknown().optional() })),
});

export function createLlmClient(options: {
  apiKey: string; model: string; maxTokens: number; timeoutMs: number; fetch?: typeof fetch;
}): LlmClient {
  return {
    async complete({ system, user }, onUsage) {
      try {
        const response = await (options.fetch ?? fetch)('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': options.apiKey,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: options.model, max_tokens: options.maxTokens, system,
            messages: [{ role: 'user', content: user }],
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(options.timeoutMs),
        });
        if (!response.ok) throw LlmError.fromStatus(response.status);

        const data = content.parse(await response.json());
        if (data.usage) onUsage?.({ inputTokens: data.usage.input_tokens, outputTokens: data.usage.output_tokens });
        const text = data.content.flatMap((block) =>
          block.type === 'text' && typeof block.text === 'string' ? [block.text] : [],
        ).join('\n');
        if (!text.trim()) throw new LlmError('empty_response');
        return options.apiKey ? text.replaceAll(options.apiKey, '[REDACTED]') : text;
      } catch (error) {
        if (error instanceof LlmError) throw new LlmError(error.code);
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new LlmError('timeout');
        }
        throw new LlmError('http_error');
      }
    },
  };
}
