import crypto from 'node:crypto';
import { query } from '../db/pool.js';

// Approval notes have numeric ids, but the notification log is keyed by UUID: derive a stable UUID from the note.
export function noteUuid(noteId) {
  const h = crypto.createHash('sha1').update(`approval-note:${noteId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// A mention is @handle, where the handle is the part of the email before the @ (manager@example.com -> @manager).
// If two people share a handle it is ambiguous, so nobody is mentioned (the screen only inserts handles that are unique).
const RE = /(?<![\w@.])@([a-z0-9][a-z0-9._-]{0,63})/gi;
const MAX = 10;

export const handleOf = (email) => String(email).split('@')[0].toLowerCase();

export function extractHandles(text) {
  const out = new Set();
  for (const m of String(text ?? '').matchAll(RE)) {
    out.add(m[1].toLowerCase().replace(/[._-]+$/, ''));
    if (out.size >= MAX) break;
  }
  return [...out];
}

export async function resolveMentions(text) {
  const handles = extractHandles(text);
  if (handles.length === 0) return [];
  const { rows } = await query(
    `SELECT id, name, email, lower(split_part(email, '@', 1)) AS handle
       FROM users WHERE active AND lower(split_part(email, '@', 1)) = ANY($1)`,
    [handles],
  );
  const count = new Map();
  for (const r of rows) count.set(r.handle, (count.get(r.handle) ?? 0) + 1);
  return rows.filter((r) => count.get(r.handle) === 1);
}

export async function listPeople() {
  const { rows } = await query(
    `SELECT id, name, email, role, lower(split_part(email, '@', 1)) AS handle
       FROM users WHERE active ORDER BY name`,
  );
  const count = new Map();
  for (const r of rows) count.set(r.handle, (count.get(r.handle) ?? 0) + 1);
  return rows.map((r) => ({ ...r, mentionable: count.get(r.handle) === 1 }));
}