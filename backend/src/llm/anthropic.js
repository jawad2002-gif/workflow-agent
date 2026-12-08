import { env } from '../config/env.js';

export function createAnthropicProvider() {
  let client;

  return {
    name: `anthropic:${env.ANTHROPIC_MODEL}`,

    async createMessage({ system, messages, tools, signal }) {
      if (!client) {
        const { default: Anthropic } = await import('@anthropic-ai/sdk');
        client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0 }) // retries are handled by withResilience;
      }

      const res = await client.messages.create({
        model: env.ANTHROPIC_MODEL,
        max_tokens: 2048,
        system,
        ...(tools?.length ? { tools } : {}),
        messages,
      }, signal ? { signal } : undefined);

      // Keep only the fields we need, so the stored conversation stays clean.
      const content = res.content
        .filter((b) => b.type === 'text' || b.type === 'tool_use')
        .map((b) =>
          b.type === 'text'
            ? { type: 'text', text: b.text }
            : { type: 'tool_use', id: b.id, name: b.name, input: b.input },
        );

      return { stop_reason: res.stop_reason, content };
    },
  };
}
