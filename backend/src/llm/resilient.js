// Wraps an AI provider so that a slow or failing provider cannot hang or crash a run.
//  - every call has a time limit (the call is aborted when the signal is supported)
//  - temporary problems (timeouts, network errors, 429, 5xx, a broken reply) are retried with a growing delay
//  - permanent problems (bad key, bad request) are NOT retried: retrying cannot fix them
//  - when it still fails, the error says plainly that the AI provider is unavailable
import { AppError } from '../utils/AppError.js';

const RETRY_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
const RETRY_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);

class CallTimeout extends Error {
  constructor(ms) {
    super(`The AI provider did not answer within ${Math.round(ms / 1000)} seconds`);
    this.name = 'TimeoutError';
  }
}
class BadReply extends Error {
  constructor(why) {
    super(`The AI provider sent a reply that cannot be used (${why})`);
    this.name = 'BadReplyError';
  }
}

/** true when trying again could help. */
export function isTemporary(err) {
  if (!err) return false;
  if (err.name === 'TimeoutError' || err.name === 'AbortError' || err.name === 'BadReplyError') return true;
  if (typeof err.status === 'number') return RETRY_STATUS.has(err.status);
  if (RETRY_CODES.has(err.code) || RETRY_CODES.has(err.cause?.code)) return true;
  return /fetch failed|network|socket hang up|connection (?:error|reset)/i.test(String(err.message ?? ''));
}

/** A reply must be { stop_reason, content: [blocks] } with usable blocks. */
export function checkReply(res) {
  if (!res || typeof res !== 'object') throw new BadReply('empty');
  if (!Array.isArray(res.content)) throw new BadReply('no content list');
  for (const b of res.content) {
    if (!b || typeof b !== 'object') throw new BadReply('broken block');
    if (b.type === 'text' && typeof b.text !== 'string') throw new BadReply('text block without text');
    if (b.type === 'tool_use') {
      if (typeof b.name !== 'string' || !b.name) throw new BadReply('tool call without a name');
      // The model's arguments must be an object. Anything else is replaced by an empty object, which
      // the tool's own input check then rejects with a clear message the agent can read and fix.
      if (typeof b.id !== 'string' || !b.id) throw new BadReply('tool call without an id');
      if (b.input === null || typeof b.input !== 'object' || Array.isArray(b.input)) b.input = {};
    }
  }
  return res;
}

export function withResilience(provider, opts = {}) {
  const {
    timeoutMs = 60_000,
    retries = 2,
    baseDelayMs = 500,
    maxDelayMs = 8_000,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    random = Math.random,
    onRetry = () => {},
  } = opts;

  return {
    name: provider.name,
    async createMessage(args) {
      let last;
      for (let attempt = 0; attempt <= retries; attempt++) {
        const ctl = new AbortController();
        let timer;
        try {
          const limit = new Promise((_, reject) => {
            timer = setTimeout(() => { ctl.abort(); reject(new CallTimeout(timeoutMs)); }, timeoutMs);
          });
          const res = await Promise.race([provider.createMessage({ ...args, signal: ctl.signal }), limit]);
          return checkReply(res);
        } catch (err) {
          last = err;
          if (!isTemporary(err)) {
            throw new AppError(`The AI provider refused the request: ${String(err.message ?? err).slice(0, 200)}`, 502, 'LLM_REJECTED');
          }
          if (attempt === retries) break;
          // Exponential delay with a little randomness, so many runs do not retry at the same second.
          const wait = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt) * (0.75 + random() * 0.5);
          onRetry({ attempt: attempt + 1, of: retries + 1, waitMs: Math.round(wait), error: String(err.message ?? err) });
          await sleep(wait);
        } finally {
          clearTimeout(timer);
        }
      }
      throw new AppError(
        `The AI provider is unavailable (tried ${retries + 1} times): ${String(last?.message ?? last).slice(0, 200)}`,
        503,
        'LLM_UNAVAILABLE',
      );
    },
  };
}