// Turning text into vectors, splitting documents into pieces, and comparing vectors.
//
// The vectors here are built on the server with no outside service ("hashed word vectors"): every
// word and word pair is mapped to a slot of a fixed-size list of numbers, then the list is scaled to
// length 1. Two texts that use similar words get similar vectors, so a search finds the pieces that
// talk about the same things. It does not understand synonyms the way a neural embedding model does.
// To upgrade later, replace embed() with a call to an embedding model; everything else stays the same.
export const DIMS = 512;
export const MIN_SCORE = 0.15;

const STOP = new Set(('a an and are as at be but by for from has have how i if in into is it its of on or our so that the their ' +
  'then there these this to was we were what when where which who will with you your do does did can should would about any all ' +
  'في من على إلى عن مع هو هي هذا هذه ذلك التي الذي أن إن كان كل ما لا').split(/\s+/));

function stem(w) {
  if (/^[a-z]+$/.test(w)) {
    if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
    if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
    if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
  }
  return w.length > 3 && w.startsWith('ال') ? w.slice(2) : w; // Arabic "the"
}

export function tokenize(text) {
  // A few words that mean "not X" are written out, so "unpaid" and "has not paid" look alike.
  const plain = String(text ?? '').normalize('NFKC').toLowerCase().replace(/\bunpaid\b/g, 'not paid').replace(/\bundelivered\b/g, 'not delivered');
  const words = plain.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function embed(text) {
  const tokens = tokenize(text);
  const counts = new Map();
  tokens.forEach((t, i) => {
    counts.set(t, (counts.get(t) ?? 0) + 1);
    if (i > 0) counts.set(`${tokens[i - 1]}_${t}`, (counts.get(`${tokens[i - 1]}_${t}`) ?? 0) + 0.5);
  });
  const v = new Array(DIMS).fill(0);
  for (const [feature, n] of counts) {
    const h = hash(feature);
    v[h % DIMS] += (h & 0x80000000 ? -1 : 1) * (1 + Math.log(n));
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return norm === 0 ? v : v.map((x) => Math.round((x / norm) * 10000) / 10000);
}

export function cosine(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

/** Splits a document into pieces of about `size` characters, breaking at paragraphs and sentences. */
export function chunkText(text, { size = 700, overlap = 100 } = {}) {
  const clean = String(text).replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  if (!clean) return [];
  const parts = [];
  for (const para of clean.split(/\n{2,}/)) {
    const p = para.trim();
    if (!p) continue;
    if (p.length <= size) {
      parts.push(p);
      continue;
    }
    let cur = '';
    for (const sentence of p.split(/(?<=[.!?؟])\s+|\n/)) {
      if (sentence.length > size) {
        if (cur) parts.push(cur);
        cur = '';
        for (let i = 0; i < sentence.length; i += size) parts.push(sentence.slice(i, i + size));
        continue;
      }
      if (cur && cur.length + sentence.length + 1 > size) {
        parts.push(cur);
        cur = '';
      }
      cur = cur ? `${cur} ${sentence}` : sentence;
    }
    if (cur) parts.push(cur);
  }
  // Merge small neighbours, and let each piece start with the end of the one before it.
  const chunks = [];
  let cur = '';
  for (const p of parts) {
    if (cur && cur.length + p.length + 2 > size) {
      chunks.push(cur);
      const tail = cur.length > overlap ? cur.slice(-overlap).replace(/^\S*\s/, '') : '';
      cur = tail ? `${tail} ${p}` : p;
    } else {
      cur = cur ? `${cur}\n\n${p}` : p;
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/** A small CSV reader (quotes and commas inside quotes work). */
export function parseCsv(text, maxRows = 2000) {
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      if (rows.length > maxRows) break;
    } else field += c;
  }
  if (field || row.length) { row.push(field); if (row.some((x) => x.trim())) rows.push(row); }
  return rows;
}

/** CSV -> one readable line per row ("name: Karim; tier: vip") so each row can be found by search. */
export function csvToText(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return rows.map((r) => r.join(' ')).join('\n');
  const [head, ...body] = rows;
  return body.slice(0, 2000).map((r) => head.map((h, i) => `${h.trim()}: ${(r[i] ?? '').trim()}`).join('; ')).join('\n');
}