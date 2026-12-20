import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { createLlmProvider } from './llm.ts';
import type { AiProvider } from './types.ts';

export function createClaudeProvider(options: { apiKey: string; model: string }): AiProvider {
  const client = new Anthropic({ apiKey: options.apiKey, timeout: 30_000, maxRetries: 1 });

  return createLlmProvider('claude', async (system, content, schema) => {
    const startedAt = Date.now();
    const response = await client.beta.messages.parse({
      model: options.model,
      max_tokens: 8000,
      // If a safety classifier declines the request, the API retries it on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: [{ role: 'user', content }],
      // Short classification and writing tasks: low effort keeps the chat responsive.
      output_config: { effort: 'low', format: betaZodOutputFormat(schema) },
    });
    if (response.stop_reason !== 'end_turn' || response.parsed_output == null) {
      throw new Error(`Claude returned no usable output (stop_reason: ${response.stop_reason})`);
    }
    return {
      value: response.parsed_output,
      meta: {
        model: response.model,
        latencyMs: Date.now() - startedAt,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      },
    };
  });
}
