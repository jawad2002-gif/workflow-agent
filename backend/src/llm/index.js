import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { mockProvider } from './mock.js';
import { createAnthropicProvider } from './anthropic.js';
import { withResilience } from './resilient.js';

let provider;

export function getLLM() {
  if (!provider) {
    const base = env.LLM_PROVIDER === 'anthropic' ? createAnthropicProvider() : mockProvider;
    provider = withResilience(base, {
      timeoutMs: env.LLM_TIMEOUT_MS,
      retries: env.LLM_MAX_RETRIES,
      baseDelayMs: env.LLM_RETRY_BASE_MS,
      onRetry: (r) => logger.warn(r, 'AI provider call failed, trying again'),
    });
  }
  return provider;
}

/** For tests: use another provider (pass null to go back to the configured one). */
export function setLLM(p) {
  provider = p ?? undefined;
}