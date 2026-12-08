import { query, withTransaction } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { recordAudit } from './audit.service.js';
import { embed, cosine, chunkText, csvToText, MIN_SCORE } from '../memory/embed.js';

export const MAX_DOC_CHARS = 200_000;
const MAX_CHUNKS = 500;
const clip = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

// ---------------------------------------------------------------- knowledge base (RAG)

const DOC_COLS = `d.id, d.title, d.source, d.format, d.char_count AS "chars", d.created_by AS "createdBy",
  d.created_at AS "createdAt", (SELECT count(*)::int FROM knowledge_chunks c WHERE c.doc_id = d.id) AS chunks`;

export async function listDocs() {
  const { rows } = await query(`SELECT ${DOC_COLS} FROM knowledge_docs d ORDER BY d.created_at DESC`);
  return rows;
}

export async function getDoc(id) {
  const { rows } = await query(`SELECT ${DOC_COLS} FROM knowledge_docs d WHERE d.id = $1`, [id]);
  if (!rows[0]) throw new AppError('Document not found', 404, 'NOT_FOUND');
  const parts = await query('SELECT idx, text FROM knowledge_chunks WHERE doc_id = $1 ORDER BY idx LIMIT 200', [id]);
  return { ...rows[0], pieces: parts.rows };
}

export async function addDoc({ title, text, format = 'text', source = null }, user) {
  const body = format === 'csv' ? csvToText(text) : text;
  const chunks = chunkText(body);
  if (chunks.length === 0) throw new AppError('The document has no text', 400, 'EMPTY_DOCUMENT');
  if (chunks.length > MAX_CHUNKS) throw new AppError(`Too long: at most ${MAX_CHUNKS} pieces per document`, 400, 'TOO_LONG');
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      'INSERT INTO knowledge_docs (title, source, format, char_count, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [title, source, format, text.length, user?.email ?? null],
    );
    const id = rows[0].id;
    for (let i = 0; i < chunks.length; i++) {
      await client.query('INSERT INTO knowledge_chunks (doc_id, idx, text, embedding) VALUES ($1, $2, $3, $4)', [
        id, i, chunks[i], JSON.stringify(embed(`${title}\n${chunks[i]}`)),
      ]);
    }
    await recordAudit(client, { user, action: 'knowledge.added', entityType: 'knowledge_doc', entityId: id, details: { title, pieces: chunks.length, format } });
    return { id, title, pieces: chunks.length };
  });
}

export async function deleteDoc(id, user) {
  return withTransaction(async (client) => {
    const { rows } = await client.query('DELETE FROM knowledge_docs WHERE id = $1 RETURNING title', [id]);
    if (!rows[0]) throw new AppError('Document not found', 404, 'NOT_FOUND');
    await recordAudit(client, { user, action: 'knowledge.removed', entityType: 'knowledge_doc', entityId: id, details: { title: rows[0].title } });
    return { ok: true };
  });
}

/** The pieces of documents that best match the question (the "retrieval" step of RAG). */
export async function searchKnowledge(q, limit = 4) {
  const qv = embed(q);
  const { rows } = await query(
    `SELECT c.doc_id, c.idx, c.text, c.embedding, d.title
       FROM knowledge_chunks c JOIN knowledge_docs d ON d.id = c.doc_id`,
  );
  return rows
    .map((r) => ({ docId: r.doc_id, title: r.title, piece: r.idx, text: r.text, score: cosine(qv, r.embedding) }))
    .filter((r) => r.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => ({ ...r, score: Math.round(r.score * 1000) / 1000 }));
}

// ---------------------------------------------------------------- long-term memory

const MEM_COLS = 'id, kind, text, run_id AS "runId", created_by AS "createdBy", created_at AS "createdAt"';

export async function listMemories({ kind = null, limit = 100 } = {}) {
  const { rows } = await query(
    `SELECT ${MEM_COLS} FROM memories WHERE ($1::text IS NULL OR kind = $1) ORDER BY created_at DESC LIMIT $2`,
    [kind, limit],
  );
  return rows;
}

export async function addNote(text, user) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO memories (kind, text, embedding, created_by) VALUES ('note', $1, $2, $3) RETURNING ${MEM_COLS}`,
      [text, JSON.stringify(embed(text)), user?.email ?? null],
    );
    await recordAudit(client, { user, action: 'memory.added', entityType: 'memory', entityId: rows[0].id, details: { chars: text.length } });
    return rows[0];
  });
}

export async function deleteMemory(id, user) {
  return withTransaction(async (client) => {
    const { rows } = await client.query('DELETE FROM memories WHERE id = $1 RETURNING kind', [id]);
    if (!rows[0]) throw new AppError('Memory not found', 404, 'NOT_FOUND');
    await recordAudit(client, { user, action: 'memory.removed', entityType: 'memory', entityId: id, details: { kind: rows[0].kind } });
    return { ok: true };
  });
}

export async function searchMemories(q, limit = 4) {
  const qv = embed(q);
  const { rows } = await query(`SELECT ${MEM_COLS}, embedding FROM memories ORDER BY created_at DESC LIMIT 2000`);
  return rows
    .map(({ embedding, ...m }) => ({ ...m, score: cosine(qv, embedding) }))
    .filter((r) => r.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => ({ ...r, score: Math.round(r.score * 1000) / 1000 }));
}

/**
 * Summarisation: when a run ends, a short summary (request, outcome, what people decided) is stored
 * as a memory so later runs can recall it. Built from the records, not written by an AI, so it is
 * always faithful. Never throws: memory must not break a run.
 */
export async function rememberRun(runId) {
  try {
    const { rows } = await query('SELECT prompt, status, summary, workflow_id FROM agent_runs WHERE id = $1', [runId]);
    const run = rows[0];
    if (!run || !['completed', 'failed'].includes(run.status)) return;
    const ap = await query('SELECT status, count(*)::int AS n FROM approvals WHERE run_id = $1 GROUP BY status', [runId]);
    const by = Object.fromEntries(ap.rows.map((r) => [r.status, r.n]));
    const people = ap.rows.length
      ? ` Approvals: ${by.approved ?? 0} approved, ${by.rejected ?? 0} rejected, ${by.pending ?? 0} waiting.`
      : '';
    const text = clip(`Request: ${clip(run.prompt, 300)}\nOutcome: ${run.status}. ${clip(run.summary ?? 'No summary.', 500)}${people}`, 1900);
    await query(
      `INSERT INTO memories (kind, text, embedding, run_id, created_by) VALUES ('run_summary', $1, $2, $3, 'system')
       ON CONFLICT (run_id) WHERE kind = 'run_summary' AND run_id IS NOT NULL
       DO UPDATE SET text = EXCLUDED.text, embedding = EXCLUDED.embedding, created_at = now()`,
      [text, JSON.stringify(embed(text)), runId],
    );
  } catch (err) {
    logger.error({ err, runId }, 'Could not store the run memory');
  }
}