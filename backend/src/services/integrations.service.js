import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from './audit.service.js';
import { getServiceKey } from './access.service.js';

// External APIs the agents may READ from. Safety rules, all enforced here:
//  - https only, no user:password in the address, no redirects followed
//  - the server name must resolve to public internet addresses (blocks localhost, private networks, cloud metadata)
//  - GET only, 8 second limit, 200 KB limit
//  - the API key (if any) comes from the encrypted key store and is never returned
const TIMEOUT_MS = 8000;
const MAX_BYTES = 200 * 1024;

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0);
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
  }
  return true;
}

export function checkBaseUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new AppError('That is not a valid web address', 400, 'BAD_URL'); }
  if (u.protocol !== 'https:') throw new AppError('Only https:// addresses are allowed', 400, 'BAD_URL');
  if (u.username || u.password) throw new AppError('Do not put a user name or password in the address', 400, 'BAD_URL');
  if (u.search || u.hash) throw new AppError('The base address cannot contain ? or #', 400, 'BAD_URL');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateIp(host)) throw new AppError('Private or local addresses are not allowed', 400, 'BAD_URL');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new AppError('Private or local addresses are not allowed', 400, 'BAD_URL');
  }
  return u;
}

const PUBLIC = `id, name, base_url AS "baseUrl", service, header_name AS "headerName", enabled, allow_write AS "allowWrite", created_at AS "createdAt"`;

export async function listIntegrations() {
  const { rows } = await query(`SELECT ${PUBLIC} FROM integrations ORDER BY name`);
  return rows;
}

export async function addIntegration({ name, baseUrl, service = null, headerName = 'Authorization' }, user) {
  const u = checkBaseUrl(baseUrl);
  const clean = u.toString().replace(/\/+$/, '');
  try {
    const { rows } = await query(
      `INSERT INTO integrations (name, base_url, service, header_name) VALUES ($1, $2, $3, $4) RETURNING ${PUBLIC}`,
      [name, clean, service, headerName],
    );
    await recordAudit(null, { user, action: 'ops.integration_created', entityType: 'integration', entityId: rows[0].id, details: { name, host: u.hostname } });
    return rows[0];
  } catch (e) {
    if (e.code === '23505') throw new AppError('An integration with this name already exists', 409, 'INTEGRATION_EXISTS');
    throw e;
  }
}

export async function setIntegrationEnabled(id, enabled, user) {
  const { rows } = await query(`UPDATE integrations SET enabled = $2 WHERE id = $1 RETURNING ${PUBLIC}`, [id, enabled]);
  if (!rows[0]) throw new AppError('Integration not found', 404, 'INTEGRATION_NOT_FOUND');
  await recordAudit(null, { user, action: 'ops.integration_toggled', entityType: 'integration', entityId: id, details: { name: rows[0].name, enabled } });
  return rows[0];
}

/** An admin decides whether agents may SEND to this system (reading is always allowed while it is on). */
export async function setIntegrationWrite(id, allowWrite, user) {
  const { rows } = await query(`UPDATE integrations SET allow_write = $2 WHERE id = $1 RETURNING ${PUBLIC}`, [id, allowWrite]);
  if (!rows[0]) throw new AppError('Integration not found', 404, 'INTEGRATION_NOT_FOUND');
  await recordAudit(null, { user, action: 'ops.integration_write_toggled', entityType: 'integration', entityId: id, details: { name: rows[0].name, allowWrite } });
  return rows[0];
}

export async function deleteIntegration(id, user) {
  const { rows } = await query('DELETE FROM integrations WHERE id = $1 RETURNING name', [id]);
  if (!rows[0]) throw new AppError('Integration not found', 404, 'INTEGRATION_NOT_FOUND');
  await recordAudit(null, { user, action: 'ops.integration_deleted', entityType: 'integration', entityId: id, details: { name: rows[0].name } });
  return { deleted: true };
}

async function readLimited(res) {
  const reader = res.body?.getReader?.();
  if (!reader) return (await res.text()).slice(0, MAX_BYTES);
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) { await reader.cancel(); throw new AppError('The answer is larger than 200 KB', 502, 'INTEGRATION_TOO_BIG'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Reads one path from an integration. `deps` lets tests replace the network.
 */
export async function callIntegration({ name, path = '/', params = {} }, deps = {}) {
  const lookup = deps.lookup ?? ((h) => dns.lookup(h, { all: true }));
  const doFetch = deps.fetch ?? fetch;
  const { rows } = await query(`SELECT ${PUBLIC} FROM integrations WHERE name = $1`, [name]);
  const it = rows[0];
  if (!it) throw new AppError(`There is no integration called "${name}"`, 404, 'INTEGRATION_NOT_FOUND');
  if (!it.enabled) throw new AppError(`The integration "${name}" is switched off`, 409, 'INTEGRATION_OFF');

  const base = checkBaseUrl(it.baseUrl);
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('..') || path.includes('@') || /[\s\\]/.test(path)) {
    throw new AppError('The path must start with a single / and cannot contain .., @ or spaces', 400, 'BAD_PATH');
  }
  const url = new URL(base.toString().replace(/\/+$/, '') + path);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname.replace(/\/+$/, '') + '/') && url.pathname !== base.pathname.replace(/\/+$/, '')) {
    throw new AppError('That path leaves the integration address', 400, 'BAD_PATH');
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));

  const host = base.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host);
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
    throw new AppError('This server name points to a private address, so the call was blocked', 400, 'BLOCKED_ADDRESS');
  }

  const headers = { Accept: 'application/json, text/plain;q=0.8', 'User-Agent': 'workflow-agent/1.0' };
  if (it.service) {
    const key = await getServiceKey(it.service);
    if (!key) throw new AppError(`No active API key is stored for "${it.service}"`, 409, 'NO_API_KEY');
    headers[it.headerName] = it.headerName.toLowerCase() === 'authorization' ? `Bearer ${key}` : key;
  }

  let res;
  try {
    res = await doFetch(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(e?.name === 'TimeoutError' ? 'The external service did not answer in time' : 'The external service could not be reached', 502, 'INTEGRATION_FAILED');
  }
  if (res.status >= 300 && res.status < 400) throw new AppError('The service tried to redirect; redirects are not followed', 502, 'INTEGRATION_REDIRECT');
  const raw = await readLimited(res);
  let data = raw;
  if ((res.headers.get('content-type') ?? '').includes('json')) { try { data = JSON.parse(raw); } catch { /* keep text */ } }
  if (typeof data === 'string') data = data.slice(0, 4000);
  if (!res.ok) throw new AppError(`The external service answered ${res.status}`, 502, 'INTEGRATION_ERROR');
  return { integration: name, status: res.status, data };
}

// ---------------------------------------------------------------------------------------------
// SENDING to an outside system (a webhook). Only the tool `send_to_system` calls this, and only
// AFTER a person approved the exact request. Rules enforced here, on top of everything above:
//  - the integration must be switched on AND an admin must have allowed sending to it
//  - the body is JSON, at most 20 KB; the same safe-address, no-redirect and time-limit rules apply
//  - every request carries an Idempotency-Key (one per approval), so the receiver can ignore repeats,
//    and a request that was already delivered is never sent a second time
//  - when the system has an API key, the body is signed (HMAC-SHA256 over "timestamp.body")
//  - temporary failures (network, timeout, 429, 5xx) are tried again up to 3 times; 4xx answers are not
//  - every attempt result is written to the delivery log, success or failure
// ---------------------------------------------------------------------------------------------
const SEND_ATTEMPTS = 3;
const MAX_BODY_BYTES = 20 * 1024;

export const signBody = (secret, timestamp, body) => `sha256=${crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;

export function checkPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('..') || path.includes('@') || /[\s\\?#]/.test(path)) {
    throw new AppError('The path must start with a single / and cannot contain .., @, ?, # or spaces', 400, 'BAD_PATH');
  }
  return path;
}

/** Checks (without sending) that agents could send to this system. Used by the tool before it asks for approval. */
export async function checkSendTarget(name, path = '/') {
  const { rows } = await query(`SELECT ${PUBLIC} FROM integrations WHERE name = $1`, [name]);
  const it = rows[0];
  if (!it) throw new AppError(`There is no integration called "${name}"`, 404, 'INTEGRATION_NOT_FOUND');
  if (!it.enabled) throw new AppError(`The integration "${name}" is switched off`, 409, 'INTEGRATION_OFF');
  if (!it.allowWrite) throw new AppError(`Sending to "${name}" is not allowed. An administrator must switch on "allow sending" for it first.`, 409, 'INTEGRATION_READ_ONLY');
  checkPath(path);
  const base = checkBaseUrl(it.baseUrl);
  return { integration: it, host: base.hostname, url: base.toString().replace(/\/+$/, '') + path };
}

const isTemporary = (status) => status === 429 || status === 408 || status >= 500;

/**
 * Sends one event. `deps` lets tests replace the network, the clock and the waiting time.
 * Returns { status, attempts, alreadySent }. Throws an AppError when it could not be delivered.
 */
export async function sendToIntegration({ name, path = '/', event, data, idempotencyKey, runId = null, approvalId = null }, deps = {}) {
  const lookup = deps.lookup ?? ((h) => dns.lookup(h, { all: true }));
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => new Date());
  const key = idempotencyKey ?? crypto.randomUUID();

  const target = await checkSendTarget(name, path);
  const it = target.integration;

  // Already delivered with this key? Then do nothing (a repeated approval, a retry, a crash after sending).
  const earlier = await query('SELECT status, http_status, attempts FROM integration_deliveries WHERE idempotency_key = $1', [key]);
  if (earlier.rows[0]?.status === 'sent') return { status: earlier.rows[0].http_status, attempts: earlier.rows[0].attempts, alreadySent: true };

  const sentAt = now().toISOString();
  const body = JSON.stringify({ event, data, sentAt, idempotencyKey: key });
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw new AppError('The data to send is larger than 20 KB', 400, 'PAYLOAD_TOO_BIG');

  const host = target.host.replace(/^\[|\]$/g, '');

  const timestamp = String(Math.floor(now().getTime() / 1000));
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain;q=0.8',
    'User-Agent': 'workflow-agent/1.0',
    'X-Event': event,
    'Idempotency-Key': key,
    'X-Timestamp': timestamp,
  };
  if (it.service) {
    const secret = await getServiceKey(it.service);
    if (!secret) throw new AppError(`No active API key is stored for "${it.service}"`, 409, 'NO_API_KEY');
    headers[it.headerName] = it.headerName.toLowerCase() === 'authorization' ? `Bearer ${secret}` : secret;
    headers['X-Signature'] = signBody(secret, timestamp, body);
  }

  const started = Date.now();
  let attempts = 0;
  let httpStatus = null;
  let error = null;
  let snippet = null;
  for (let i = 0; i < SEND_ATTEMPTS; i++) {
    attempts = i + 1;
    httpStatus = null; error = null; snippet = null;
    try {
      // The address is checked on every attempt, so a name that changes its answer cannot sneak in a private one.
      let addrs;
      try { addrs = net.isIP(host) ? [{ address: host }] : await lookup(host); } catch { throw Object.assign(new Error('name not found'), { name: 'LookupError' }); }
      if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
        throw new AppError('This server name points to a private address, so the call was blocked', 400, 'BLOCKED_ADDRESS');
      }
      const res = await doFetch(target.url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
      httpStatus = res.status;
      snippet = (await res.text().catch(() => '')).slice(0, 300);
      if (res.status >= 300 && res.status < 400) { error = 'The service tried to redirect; redirects are not followed'; break; }
      if (res.ok) break;
      error = `The external service answered ${res.status}`;
      if (!isTemporary(res.status)) break;
    } catch (e) {
      if (e instanceof AppError) throw e; // blocked address: never retried, nothing sent
      error = e?.name === 'TimeoutError' ? 'The external service did not answer in time' : 'The external service could not be reached';
    }
    if (i < SEND_ATTEMPTS - 1) await sleep(300 * 2 ** i);
  }
  const ok = httpStatus !== null && httpStatus >= 200 && httpStatus < 300;

  await query(
    `INSERT INTO integration_deliveries (integration_id, integration, run_id, approval_id, event, path, payload, idempotency_key, status, http_status, attempts, error, response, duration_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (idempotency_key) DO UPDATE SET status = EXCLUDED.status, http_status = EXCLUDED.http_status, attempts = EXCLUDED.attempts,
       error = EXCLUDED.error, response = EXCLUDED.response, duration_ms = EXCLUDED.duration_ms, created_at = now()`,
    [it.id, name, runId, approvalId, event, path, JSON.stringify(data), key, ok ? 'sent' : 'failed', httpStatus, attempts, ok ? null : error, snippet, Date.now() - started],
  );
  await recordAudit(null, { user: null, action: ok ? 'ops.webhook_sent' : 'ops.webhook_failed', entityType: 'integration', entityId: it.id, details: { name, event, attempts, httpStatus, runId, approvalId } });
  if (!ok) throw new AppError(`${error} (tried ${attempts} time${attempts === 1 ? '' : 's'})`, 502, 'WEBHOOK_FAILED');
  return { status: httpStatus, attempts, alreadySent: false };
}

export async function listDeliveries(limit = 30) {
  const { rows } = await query(
    `SELECT id, integration, run_id AS "runId", approval_id AS "approvalId", event, path, status, http_status AS "httpStatus",
            attempts, error, duration_ms AS "durationMs", created_at AS "createdAt"
       FROM integration_deliveries ORDER BY created_at DESC LIMIT $1`,
    [limit],
  );
  return rows;
}