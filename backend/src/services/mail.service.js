import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { getServiceKey } from './access.service.js';

// One place that sends email. Provider is chosen with EMAIL_PROVIDER:
//   simulated (default) - nothing leaves the server; used for demos and tests
//   resend              - real delivery through the Resend API (https://resend.com)
// The Resend key is read from the encrypted key store (service name "resend"), or RESEND_API_KEY as a fallback.
const RESEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

const oneLine = (s) => String(s).replace(/[\r\n]+/g, ' ').trim();

export async function mailStatus() {
  const stored = await getServiceKey('resend');
  return { provider: env.EMAIL_PROVIDER, from: env.EMAIL_FROM ?? null, keyReady: Boolean(stored || env.RESEND_API_KEY) };
}

/**
 * Sends one plain-text email. Returns { provider, id }.
 * `deps.fetch` / `deps.provider` let tests replace the network.
 */
export async function sendMail({ to, subject, text, idempotencyKey }, deps = {}) {
  const provider = deps.provider ?? env.EMAIL_PROVIDER;
  const safeSubject = oneLine(subject).slice(0, 200);
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to ?? '')) throw new AppError('The recipient address is not valid', 400, 'BAD_RECIPIENT');

  if (provider === 'simulated') return { provider: 'simulated', id: null };

  const key = deps.key !== undefined ? deps.key : (await getServiceKey('resend')) ?? env.RESEND_API_KEY;
  if (!key) throw new AppError('Email is set to Resend but no Resend key is stored. Add one on the Access page (service: resend).', 503, 'EMAIL_NOT_CONFIGURED');
  if (!env.EMAIL_FROM && !deps.from) throw new AppError('EMAIL_FROM is not set', 503, 'EMAIL_NOT_CONFIGURED');

  const doFetch = deps.fetch ?? fetch;
  let res;
  try {
    res = await doFetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey).slice(0, 256) } : {}),
      },
      body: JSON.stringify({ from: deps.from ?? env.EMAIL_FROM, to: [to], subject: safeSubject, text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new AppError(e?.name === 'TimeoutError' ? 'The email service did not answer in time' : 'The email service could not be reached', 502, 'EMAIL_FAILED');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // Show the provider's reason (for example an unverified domain) but never the key.
    const reason = String(body?.message ?? body?.error ?? `HTTP ${res.status}`).replaceAll(key, '***').slice(0, 300);
    throw new AppError(`Email was not sent: ${reason}`, 502, 'EMAIL_REJECTED');
  }
  return { provider: 'resend', id: body?.id ?? null };
}