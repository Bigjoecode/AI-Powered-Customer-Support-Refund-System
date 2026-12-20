import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

/** Short, safe description of an AI failure for logs and the audit trail. */
export function describeAiError(error: unknown): string {
  for (const sdk of [OpenAI, Anthropic]) {
    if (error instanceof sdk.AuthenticationError) return 'The AI provider rejected the API key';
    if (error instanceof sdk.RateLimitError) return 'AI provider rate limit or quota reached';
    if (error instanceof sdk.APIConnectionTimeoutError) return 'The AI provider timed out';
    if (error instanceof sdk.APIConnectionError) return 'Could not reach the AI provider';
    if (error instanceof sdk.APIError) return `AI provider error (status ${error.status})`;
  }
  return error instanceof Error ? error.message.slice(0, 200) : 'Unknown AI error';
}
