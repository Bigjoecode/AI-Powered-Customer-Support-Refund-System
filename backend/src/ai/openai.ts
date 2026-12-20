import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import { createLlmProvider } from './llm.ts';
import type { AiProvider } from './types.ts';

export function createOpenAiProvider(options: { apiKey: string; model: string }): AiProvider {
  const client = new OpenAI({ apiKey: options.apiKey, timeout: 30_000, maxRetries: 1 });

  return createLlmProvider('openai', async (system, content, schema) => {
    const startedAt = Date.now();
    const response = await client.responses.parse({
      model: options.model,
      instructions: system,
      input: content,
      max_output_tokens: 8000,
      // Short classification and writing tasks: low effort keeps the chat responsive.
      reasoning: { effort: 'low' },
      text: { format: zodTextFormat(schema, 'result') },
      // Customer conversations should not be kept as stored responses.
      store: false,
    });
    // output_parsed is null when the model refuses.
    if (response.status !== 'completed' || response.output_parsed == null) {
      throw new Error(`OpenAI returned no usable output (status: ${response.status})`);
    }
    return {
      value: response.output_parsed,
      meta: {
        model: response.model,
        latencyMs: Date.now() - startedAt,
        inputTokens: response.usage?.input_tokens,
        outputTokens: response.usage?.output_tokens,
      },
    };
  });
}
