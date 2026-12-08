// Risk-based approval rules, as the screens need them. The server enforces the same rules.
export const ROLE_RANK = { viewer: 0, reviewer: 1, manager: 2, admin: 3 };
const rank = (role) => ROLE_RANK[role] ?? 0;
const LEGACY = { level: null, autoApprove: false, approvalsNeeded: 1, minRole: 'reviewer', needsManager: false };

export const ruleOf = (approval) => approval?.policy ?? LEGACY;

/** One sentence describing the rule. */
export function ruleText(rule, t) {
  if (!rule?.level) return t('rule.legacy');
  if (rule.autoApprove) return t('rule.auto');
  if (rule.approvalsNeeded > 1) return t(rule.needsManager ? 'rule.multiMgr' : 'rule.multi', { n: rule.approvalsNeeded });
  if (rule.needsManager || rule.minRole === 'manager') return t('rule.manager');
  return t('rule.one', { role: t(`role.${rule.minRole}`) });
}

/** Short label for the table: who is needed. */
export function needLabel(rule, t) {
  if (rule?.autoApprove) return t('need.auto');
  if (rule?.approvalsNeeded > 1) return t('need.people', { n: rule.approvalsNeeded });
  return t(`need.${rule?.needsManager && rank(rule.minRole) < 2 ? 'manager' : rule?.minRole ?? 'reviewer'}`);
}

/** Why this user cannot approve right now (a text key), or null if they can. */
export function approveBlock(user, approval) {
  if (!user) return 'rule.cantRole';
  const rule = ruleOf(approval);
  const votes = approval.progress?.voters ?? [];
  if (rank(user.role) < rank(rule.minRole)) return 'rule.cantRole';
  if (votes.some((v) => v.email === user.email)) return 'rule.youVoted';
  const managerVoted = votes.some((v) => rank(v.role) >= 2);
  if (rule.needsManager && !managerVoted && votes.length + 1 >= rule.approvalsNeeded && rank(user.role) < 2) return 'rule.lastMgr';
  return null;
}

/** Can this user reject? (Same minimum role as approving.) */
export const canReject = (user, approval) => rank(user?.role) >= rank(ruleOf(approval).minRole);
