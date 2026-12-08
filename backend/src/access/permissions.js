// One place that says what each role may do. Routes ask for a permission, not for a role name.
export const PERMISSIONS = [
  'view',            // see dashboards, runs, history
  'run.start',       // start an agent run
  'workflow.run',    // run a saved workflow
  'workflow.design', // create, edit, delete workflows
  'approval.decide', // approve, reject, assign, ask
  'policy.edit',     // change the risk approval rules
  'audit.read',      // read and export the audit log
  'users.manage',    // manage users and roles
  'apikeys.manage',  // store and revoke API keys
  'knowledge.manage', // add and remove documents and memory notes
  'ops.manage',      // tasks and stock levels
];

export const ROLES = ['admin', 'manager', 'designer', 'operator', 'reviewer', 'viewer'];

export const ROLE_PERMISSIONS = {
  admin:    [...PERMISSIONS],
  manager:  ['view', 'run.start', 'workflow.run', 'workflow.design', 'approval.decide', 'knowledge.manage', 'ops.manage'],
  designer: ['view', 'run.start', 'workflow.run', 'workflow.design', 'knowledge.manage', 'ops.manage'],
  operator: ['view', 'run.start', 'workflow.run', 'ops.manage'],
  reviewer: ['view', 'run.start', 'workflow.run', 'approval.decide'],
  viewer:   ['view'],
};

export const permissionsOf = (role) => ROLE_PERMISSIONS[role] ?? [];
export const can = (role, permission) => permissionsOf(role).includes(permission);