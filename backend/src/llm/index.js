import { env } from '../config/env.js';
import { mockProvider } from './mock.js';
import { createAnthropicProvider } from './anthropic.js';

let provider;

export function getLLM() {
  if (!provider) {
    provider = env.LLM_PROVIDER === 'anthropic' ? createAnthropicProvider() : mockProvider;
  }
  return provider;
}
