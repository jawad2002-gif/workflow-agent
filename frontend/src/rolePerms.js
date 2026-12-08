// Fallback permission lists, used only until the server sends the real ones (the server is the authority).
export const ROLE_PERMS = {
  admin: ['view', 'run.start', 'workflow.run', 'workflow.design', 'approval.decide', 'policy.edit', 'audit.read', 'users.manage', 'apikeys.manage', 'knowledge.manage', 'ops.manage'],
  manager: ['view', 'run.start', 'workflow.run', 'workflow.design', 'approval.decide', 'knowledge.manage', 'ops.manage'],
  designer: ['view', 'run.start', 'workflow.run', 'workflow.design', 'knowledge.manage', 'ops.manage'],
  operator: ['view', 'run.start', 'workflow.run', 'ops.manage'],
  reviewer: ['view', 'run.start', 'workflow.run', 'approval.decide'],
  viewer: ['view'],
};