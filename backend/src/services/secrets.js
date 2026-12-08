import crypto from 'node:crypto';

// Keys are encrypted with AES-256-GCM. The encryption key comes from SECRETS_KEY (or, if that is
// not set, from the JWT secret). In production set SECRETS_KEY to a long random value.
function masterKey() {
  const base = process.env.SECRETS_KEY || process.env.JWT_SECRET || 'dev-only-secret-change-me-please-32chars';
  return crypto.createHash('sha256').update(base).digest();
}

export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}

export function decryptSecret(stored) {
  const [iv, tag, enc] = stored.split('.').map((x) => Buffer.from(x, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', masterKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}