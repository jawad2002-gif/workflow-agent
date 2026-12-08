// Risk-based approval: the Risk Agent's level decides who must approve.
//   low       -> approved automatically (if the rule allows it)
//   medium    -> one reviewer
//   high      -> a manager
//   critical  -> several different people, at least one manager
// The rules live in the approval_policy table and admins can change them.
// Each approval keeps a copy of the rule that was in force when it was created (or last edited).
import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';

export const ROLE_RANK = { viewer: 0, reviewer: 1, manager: 2, admin: 3 };
export const DECIDER_ROLES = ['admin', 'manager', 'reviewer'];
const rank = (role) => ROLE_RANK[role] ?? 0;

const toRule = (r) => ({
  level: r.level,
  autoApprove: r.auto_approve,
  approvalsNeeded: r.approvals_needed,
  minRole: r.min_role,
  needsManager: r.needs_manager,
  updatedBy: r.updated_by ?? null,
  updatedAt: r.updated_at ?? null,
});

// Used when the table is missing a level (should not happen): the strictest sensible rule.
const FALLBACK = { level: null, autoApprove: false, approvalsNeeded: 1, minRole: 'manager', needsManager: true };

// While an evaluation runs, nothing may run automatically: every action waits for a human, so the
// test runs can never send an email or issue a discount for real. (This process only.)
let holdEverything = false;
export const holdAllForHumans = (value) => { holdEverything = Boolean(value); };

export async function getRule(level, db = { query }) {
  const { rows } = await db.query('SELECT * FROM approval_policy WHERE level = $1', [level]);
  const rule = rows[0] ? toRule(rows[0]) : { ...FALLBACK, level };
  return holdEverything ? { ...rule, autoApprove: false } : rule;
}

export async function listRules() {
  const { rows } = await query(
    `SELECT * FROM approval_policy
      ORDER BY array_position(ARRAY['low', 'medium', 'high', 'critical'], level)`,
  );
  return rows.map(toRule);
}

/** Copy of a rule stored on an approval. */
export const snapshot = (rule) => ({
  level: rule.level,
  autoApprove: rule.autoApprove,
  approvalsNeeded: rule.approvalsNeeded,
  minRole: rule.minRole,
  needsManager: rule.needsManager,
});

export async function updateRule(level, changes, actor) {
  const current = await getRule(level);
  const next = { ...current, ...changes };
  // Safety limits: critical actions can never be automatic, and need at least 2 people and a manager.
  if (level === 'critical' && (next.autoApprove || next.approvalsNeeded < 2 || !next.needsManager)) {
    throw new AppError('Critical actions always need 2+ people including a manager, and never run automatically', 400, 'POLICY_TOO_WEAK');
  }
  if (level === 'high' && next.autoApprove) {
    throw new AppError('High-risk actions cannot be approved automatically', 400, 'POLICY_TOO_WEAK');
  }
  if (next.needsManager && next.approvalsNeeded === 1 && rank(next.minRole) < rank('manager')) {
    // One approver who must also be a manager: say it plainly.
    next.minRole = 'manager';
  }
  const { rows } = await query(
    `UPDATE approval_policy
        SET auto_approve = $2, approvals_needed = $3, min_role = $4, needs_manager = $5,
            updated_by = $6, updated_at = now()
      WHERE level = $1 RETURNING *`,
    [level, next.autoApprove, next.approvalsNeeded, next.minRole, next.needsManager, actor.email],
  );
  return { before: snapshot(current), after: toRule(rows[0]) };
}

/** Where a multi-person approval stands. */
export function progressOf(rule, votes) {
  const r = rule ?? FALLBACK;
  const approved = votes.length;
  const managerVoted = votes.some((v) => rank(v.role) >= rank('manager'));
  const complete = approved >= r.approvalsNeeded && (!r.needsManager || managerVoted);
  return {
    approved,
    needed: r.approvalsNeeded,
    needsManager: r.needsManager,
    managerVoted,
    complete,
    voters: votes.map((v) => ({ name: v.user_name ?? v.name ?? v.user_email, email: v.user_email ?? v.email, role: v.role, at: v.created_at ?? v.at })),
  };
}

/**
 * Throws if this person may not approve (or reject) under this rule.
 * forApprove = true also checks double votes and that the last slot is kept for a manager when one is needed.
 */
export function checkCanAct(actor, rule, votes, forApprove) {
  const r = rule ?? FALLBACK;
  if (rank(actor.role) < rank(r.minRole)) {
    throw new AppError(
      `This ${r.level ?? ''} risk action needs a ${r.minRole} or higher to decide it`,
      403,
      r.minRole === 'admin' ? 'NEEDS_ADMIN' : 'NEEDS_MANAGER',
    );
  }
  if (!forApprove) return;
  if (votes.some((v) => v.user_email === actor.email)) {
    throw new AppError('You already approved this. Another person must add the next approval.', 409, 'ALREADY_VOTED');
  }
  const { approved, managerVoted } = progressOf(r, votes);
  const lastSlot = approved + 1 >= r.approvalsNeeded;
  if (r.needsManager && !managerVoted && lastSlot && rank(actor.role) < rank('manager')) {
    throw new AppError('The final approval must come from a manager', 403, 'MANAGER_VOTE_REQUIRED');
  }
}
