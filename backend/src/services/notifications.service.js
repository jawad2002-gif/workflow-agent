import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { logger } from '../utils/logger.js';
import { ROLES, permissionsOf } from '../access/permissions.js';
import { sendMail } from './mail.service.js';

const oneLine = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const MAX_RECIPIENTS = 50;

// Kinds of email a person can switch on or off (all on by default). notifyEmail is the master switch.
export const EVENTS = ['approval_pending', 'approval_assigned', 'task_assigned', 'mention'];
const EVENT_OF_KIND = { 'approval.pending': 'approval_pending', 'approval.assigned': 'approval_assigned', 'task.assigned': 'task_assigned', mention: 'mention' };
const shape = (row) => ({
  notifyEmail: row?.notifyEmail ?? true,
  events: Object.fromEntries(EVENTS.map((e) => [e, row?.prefs?.[e] !== false])),
});

export async function getPrefs(userId) {
  const { rows } = await query('SELECT notify_email AS "notifyEmail", notify_prefs AS prefs FROM users WHERE id = $1', [userId]);
  return shape(rows[0]);
}
export async function setPrefs(userId, { notifyEmail, events }) {
  const cur = await getPrefs(userId);
  const next = { ...cur.events, ...(events ?? {}) };
  const { rows } = await query(
    'UPDATE users SET notify_email = $2, notify_prefs = $3 WHERE id = $1 RETURNING notify_email AS "notifyEmail", notify_prefs AS prefs',
    [userId, notifyEmail ?? cur.notifyEmail, JSON.stringify(next)],
  );
  return shape(rows[0]);
}

export async function listLog({ userId = null, limit = 50 }) {
  const { rows } = await query(
    `SELECT id, to_email AS "to", kind, entity_id AS "entityId", subject, status, provider, error, created_at AS "createdAt"
       FROM notification_log WHERE ($1::uuid IS NULL OR user_id = $1)
      ORDER BY created_at DESC LIMIT $2`,
    [userId, limit],
  );
  return rows;
}

async function deliver({ user, kind, entityId, subject, text }, deps) {
  // Respect the person's choices: the master switch and the switch for this kind of email.
  const prefs = await getPrefs(user.id);
  if (!prefs.notifyEmail || prefs.events[EVENT_OF_KIND[kind]] === false) return 'skipped';
  // Claim the notification first: the unique index means a second attempt for the same thing is skipped.
  const claim = await query(
    `INSERT INTO notification_log (user_id, to_email, kind, entity_id, subject)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
    [user.id, user.email, kind, entityId, subject.slice(0, 200)],
  );
  if (!claim.rows[0]) return null;
  const id = claim.rows[0].id;
  try {
    const r = await sendMail({ to: user.email, subject, text, idempotencyKey: `notify-${id}` }, deps);
    await query('UPDATE notification_log SET status = $2, provider = $3, provider_id = $4 WHERE id = $1', [id, r.provider === 'simulated' ? 'simulated' : 'sent', r.provider, r.id]);
    return 'ok';
  } catch (e) {
    await query("UPDATE notification_log SET status = 'failed', error = $2 WHERE id = $1", [id, String(e.message).slice(0, 300)]);
    return 'failed';
  }
}

/** Tells every reviewer who is allowed to decide (and has email turned on) that an approval is waiting. */
export async function notifyApprovalPending(approvalId, deps = {}) {
  const { rows } = await query(
    `SELECT a.id, a.payload, a.risk, r.prompt
       FROM approvals a JOIN agent_runs r ON r.id = a.run_id WHERE a.id = $1 AND a.status = 'pending'`,
    [approvalId],
  );
  const a = rows[0];
  if (!a) return { sent: 0 };
  const roles = ROLES.filter((r) => permissionsOf(r).includes('approval.decide'));
  const { rows: people } = await query(
    'SELECT id, email, name FROM users WHERE active AND notify_email AND role = ANY($1) ORDER BY email LIMIT $2',
    [roles, MAX_RECIPIENTS],
  );
  const description = oneLine(a.payload?.description ?? 'An action needs approval');
  const subject = `[Approval needed] ${description}`.slice(0, 150);
  const text = [
    'An agent action is waiting for a human decision.',
    '',
    `Action: ${description}`,
    `Risk: ${a.risk?.level ?? 'unknown'} (${a.risk?.score ?? '?'}/100)`,
    `Request: ${oneLine(a.prompt).slice(0, 160)}`,
    '',
    `Open the Approval Center: ${env.APP_URL}`,
    '',
    'You get this email because you can approve actions. You can turn it off on the Notifications page.',
  ].join('\n');
  let sent = 0;
  for (const user of people) {
    const r = await deliver({ user, kind: 'approval.pending', entityId: a.id, subject, text }, deps);
    if (r === 'ok') sent += 1;
  }
  return { sent, recipients: people.length };
}

// Called from the tool runner. Never throws: a mail problem must not break the agent.
// While an evaluation runs, no email may go out to real reviewers about its test approvals.
let muted = false;
export const muteApprovalNotifications = (value) => { muted = Boolean(value); };

export function notifyInBackground(approvalId) {
  if (muted) return;
  notifyApprovalPending(approvalId).catch((e) => logger.warn({ err: e.message }, 'Approval notification failed'));
}

/** Tells one person that an approval was assigned to them. */
export async function notifyApprovalAssigned(approvalId, userId, actor, deps = {}) {
  const { rows } = await query(
    `SELECT a.id, a.payload, a.risk, r.prompt, u.id AS uid, u.email, u.name
       FROM approvals a JOIN agent_runs r ON r.id = a.run_id JOIN users u ON u.id = $2
      WHERE a.id = $1 AND a.status = 'pending' AND u.active AND u.notify_email`,
    [approvalId, userId],
  );
  const a = rows[0];
  if (!a) return { sent: 0 };
  const description = oneLine(a.payload?.description ?? 'An action needs approval');
  const subject = `[Assigned to you] ${description}`.slice(0, 150);
  const text = [
    `${oneLine(actor?.name ?? actor?.email ?? 'A teammate')} assigned an approval to you.`,
    '',
    `Action: ${description}`,
    `Risk: ${a.risk?.level ?? 'unknown'} (${a.risk?.score ?? '?'}/100)`,
    '',
    `Open the Approval Center: ${env.APP_URL}`,
    '',
    'You can turn these emails off on the Notifications page.',
  ].join('\n');
  const r = await deliver({ user: { id: a.uid, email: a.email }, kind: 'approval.assigned', entityId: a.id, subject, text }, deps);
  return { sent: r === 'ok' ? 1 : 0 };
}

export function notifyAssignedInBackground(approvalId, userId, actor) {
  notifyApprovalAssigned(approvalId, userId, actor).catch((e) => logger.warn({ err: e.message }, 'Assignment notification failed'));
}

const snippet = (t) => oneLine(t).slice(0, 200);

/** Tells a person that a task was assigned to them. */
export async function notifyTaskAssigned(taskId, userId, actor, deps = {}) {
  const { rows } = await query(
    `SELECT t.id, t.title, t.priority, u.id AS uid, u.email FROM tasks t JOIN users u ON u.id = $2
      WHERE t.id = $1 AND t.status = 'open' AND u.active`,
    [taskId, userId],
  );
  const t = rows[0];
  if (!t) return { sent: 0 };
  const subject = `[Task assigned to you] ${oneLine(t.title)}`.slice(0, 150);
  const text = [
    `${oneLine(actor?.name ?? actor?.email ?? 'A teammate')} assigned a task to you.`, '',
    `Task: ${oneLine(t.title)}`, `Priority: ${t.priority}`, '',
    `Open the app: ${env.APP_URL}`, '', 'You can choose which emails you get on the Notifications page.',
  ].join('\n');
  const r = await deliver({ user: { id: t.uid, email: t.email }, kind: 'task.assigned', entityId: t.id, subject, text }, deps);
  return { sent: r === 'ok' ? 1 : 0 };
}
export function notifyTaskAssignedInBackground(taskId, userId, actor) {
  notifyTaskAssigned(taskId, userId, actor).catch((e) => logger.warn({ err: e.message }, 'Task notification failed'));
}

/** Emails everybody @mentioned in a comment (not the author). `where` is a short label such as "run" or "approval". */
export async function notifyMentions({ people, commentId, author, where, body }, deps = {}) {
  let sent = 0;
  for (const p of people) {
    if (p.id === author.id) continue;
    const subject = `[Mention] ${oneLine(author.name ?? author.email)} mentioned you on a ${where}`.slice(0, 150);
    const text = [
      `${oneLine(author.name ?? author.email)} mentioned you in a comment on a ${where}:`, '',
      `"${snippet(body)}"`, '', `Open the app: ${env.APP_URL}`, '', 'You can choose which emails you get on the Notifications page.',
    ].join('\n');
    const r = await deliver({ user: { id: p.id, email: p.email }, kind: 'mention', entityId: commentId, subject, text }, deps);
    if (r === 'ok') sent += 1;
  }
  return { sent };
}
export function notifyMentionsInBackground(args) {
  notifyMentions(args).catch((e) => logger.warn({ err: e.message }, 'Mention notification failed'));
}