import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { recordAudit } from './audit.service.js';
import { publish } from '../live/bus.js';
import { resolveMentions } from './mentions.js';
import { notifyMentionsInBackground } from './notifications.service.js';

const TABLE = { run: 'agent_runs', task: 'tasks' };

async function mustExist(type, id) {
  const table = TABLE[type];
  if (!table) throw new AppError('Comments are supported on runs and tasks', 400, 'BAD_ENTITY');
  const { rowCount } = await query(`SELECT 1 FROM ${table} WHERE id = $1`, [id]);
  if (!rowCount) throw new AppError('Nothing to comment on', 404, 'NOT_FOUND');
}

export async function listComments(type, id) {
  await mustExist(type, id);
  const { rows } = await query(
    `SELECT id, author_id AS "authorId", author_email AS "authorEmail", author_name AS "authorName", body, mentions, created_at AS "createdAt"
       FROM comments WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at, id`,
    [type, id],
  );
  return rows;
}

export async function addComment(type, id, body, actor) {
  await mustExist(type, id);
  const people = await resolveMentions(body);
  const mentions = people.map((p) => ({ id: p.id, name: p.name, handle: p.handle }));
  const { rows } = await query(
    `INSERT INTO comments (entity_type, entity_id, author_id, author_email, author_name, body, mentions)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, author_id AS "authorId", author_email AS "authorEmail", author_name AS "authorName", body, mentions, created_at AS "createdAt"`,
    [type, id, actor.id, actor.email, actor.name ?? actor.email, body, JSON.stringify(mentions)],
  );
  const c = rows[0];
  await recordAudit(null, { user: actor, action: 'comment.added', entityType: type, entityId: id, details: { commentId: c.id, mentions: mentions.map((m) => m.handle) } });
  publish({ type: 'comment', entityType: type, entityId: id });
  if (people.length) notifyMentionsInBackground({ people, commentId: c.id, author: actor, where: type, body });
  return c;
}

export async function deleteComment(commentId, actor) {
  const { rows } = await query('SELECT id, author_id, entity_type, entity_id FROM comments WHERE id = $1', [commentId]);
  const c = rows[0];
  if (!c) throw new AppError('Comment not found', 404, 'NOT_FOUND');
  if (c.author_id !== actor.id && actor.role !== 'admin') throw new AppError('Only the author or an admin can delete a comment', 403, 'FORBIDDEN');
  await query('DELETE FROM comments WHERE id = $1', [commentId]);
  await recordAudit(null, { user: actor, action: 'comment.deleted', entityType: c.entity_type, entityId: c.entity_id, details: { commentId } });
  publish({ type: 'comment', entityType: c.entity_type, entityId: c.entity_id });
  return { deleted: true };
}