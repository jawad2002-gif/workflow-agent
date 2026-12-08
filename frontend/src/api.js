const TOKEN_KEY = 'wa-token';

let token = null;
try {
  token = localStorage.getItem(TOKEN_KEY);
} catch {
  /* storage unavailable */
}
let onUnauthorized = () => {};

export function setToken(value) {
  token = value;
  try {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable */
  }
}
export const getToken = () => token;
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new Error('NETWORK');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token && path !== '/auth/login') onUnauthorized();
    if (!body) throw new Error('NETWORK');
    // The error code lets the UI show a message in the user's language.
    throw Object.assign(new Error(body?.error?.message || `HTTP ${res.status}`), { code: body?.error?.code });
  }
  return body;
}

export const api = {
  login: (email, password) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  me: () => request('/auth/me'),
  customer: (id) => request(`/customers/${id}/overview`),
  demo: () => request('/auth/demo', { method: 'POST', body: '{}' }),
  overview: () => request('/stats/overview'),
  runs: (limit = 10) => request(`/agent/runs?limit=${limit}`),
  trace: (id) => request(`/agent/runs/${id}/trace`),
  createRun: (prompt) => request('/agent/runs', { method: 'POST', body: JSON.stringify({ prompt }) }),
  approvals: () => request('/approvals?status=pending&limit=50'),
  // `reason` is stored with a rejection (and in the audit log).
  decide: (id, decision, reason) =>
    request(`/approvals/${id}/${decision}`, { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) }),
  approval: (id) => request(`/approvals/${id}`),
  editApproval: (id, changes) => request(`/approvals/${id}`, { method: 'PATCH', body: JSON.stringify(changes) }),
  askAgents: (id, question) => request(`/approvals/${id}/ask`, { method: 'POST', body: JSON.stringify({ question }) }),
  assignApproval: (id, userId, note) =>
    request(`/approvals/${id}/assign`, { method: 'POST', body: JSON.stringify({ userId, ...(note ? { note } : {}) }) }),
  commentApproval: (id, body) => request(`/approvals/${id}/comments`, { method: 'POST', body: JSON.stringify({ body }) }),
  assignees: () => request('/approvals/assignees'),
  policy: () => request('/policy'),
  updatePolicy: (level, changes) => request(`/policy/${level}`, { method: 'PUT', body: JSON.stringify(changes) }),
  workflows: () => request('/workflows'),
  workflow: (id) => request(`/workflows/${id}`),
  workflowTemplates: () => request('/workflows/templates'),
  previewWorkflow: (body) => request('/workflows/preview', { method: 'POST', body: JSON.stringify(body) }),
  createWorkflow: (body) => request('/workflows', { method: 'POST', body: JSON.stringify(body) }),
  updateWorkflow: (id, body) => request(`/workflows/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteWorkflow: (id) => request(`/workflows/${id}`, { method: 'DELETE' }),
  runWorkflow: (id) => request(`/workflows/${id}/run`, { method: 'POST' }),
  history: (params) => request(`/agent/history?${params}`),
  historyRun: (id) => request(`/agent/history/${id}`),
  auditSearch: (params) => request(`/audit?${params}`),
  auditCsv: async (params) => {
    const res = await fetch(`/api/audit/export.csv?${params}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  },
  audit: () => request('/audit?limit=50'),
  knowledgeDocs: () => request('/knowledge/docs'),
  knowledgeDoc: (id) => request(`/knowledge/docs/${id}`),
  addKnowledgeDoc: (body) => request('/knowledge/docs', { method: 'POST', body: JSON.stringify(body) }),
  deleteKnowledgeDoc: (id) => request(`/knowledge/docs/${id}`, { method: 'DELETE' }),
  knowledgeSearch: (q) => request('/knowledge/search', { method: 'POST', body: JSON.stringify({ q }) }),
  memoryList: (kind) => request(`/knowledge/memory${kind ? `?kind=${kind}` : ''}`),
  addMemory: (text) => request('/knowledge/memory', { method: 'POST', body: JSON.stringify({ text }) }),
  deleteMemory: (id) => request(`/knowledge/memory/${id}`, { method: 'DELETE' }),
  memorySearch: (q) => request('/knowledge/memory/search', { method: 'POST', body: JSON.stringify({ q }) }),
  opsReports: () => request('/ops/reports'),
  opsReport: (name) => request(`/ops/reports/${name}`),
  opsInventory: ({ low, search }) => request(`/ops/inventory?low=${low ? 1 : 0}&search=${encodeURIComponent(search || '')}`),
  opsAdjustStock: (id, body) => request(`/ops/inventory/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  opsTasks: (mine) => request(`/ops/tasks${mine ? '?assigned=me' : ''}`),
  opsUpdateTask: (id, body) => request(`/ops/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  people: () => request('/collab/people'),
  comments: (entityType, entityId) => request(`/collab/comments?entityType=${entityType}&entityId=${entityId}`),
  addComment: (body) => request('/collab/comments', { method: 'POST', body: JSON.stringify(body) }),
  deleteComment: (id) => request(`/collab/comments/${id}`, { method: 'DELETE' }),
  opsAddTask: (body) => request('/ops/tasks', { method: 'POST', body: JSON.stringify(body) }),
  opsSetTask: (id, status) => request(`/ops/tasks/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  opsIntegrations: () => request('/ops/integrations'),
  opsAddIntegration: (body) => request('/ops/integrations', { method: 'POST', body: JSON.stringify(body) }),
  opsToggleIntegration: (id, enabled) => request(`/ops/integrations/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
  opsSetIntegrationWrite: (id, allowWrite) => request(`/ops/integrations/${id}`, { method: 'PATCH', body: JSON.stringify({ allowWrite }) }),
  opsDeliveries: () => request('/ops/integrations/deliveries'),
  opsDeleteIntegration: (id) => request(`/ops/integrations/${id}`, { method: 'DELETE' }),
  opsTestIntegration: (name, path) => request('/ops/integrations/test', { method: 'POST', body: JSON.stringify({ name, path }) }),
  // Downloads a file (CSV / Excel) with the sign-in token and hands it to the browser.
  download: async (path, filename) => {
    let res;
    try { res = await fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }); } catch { throw new Error('NETWORK'); }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error?.message || `HTTP ${res.status}`);
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },
  notifPrefs: () => request('/notifications/prefs'),
  setNotifPrefs: (body) => request('/notifications/prefs', { method: 'PUT', body: JSON.stringify(body) }),
  notifLog: () => request('/notifications/log'),
  notifStatus: () => request('/notifications/status'),
  notifTest: () => request('/notifications/test', { method: 'POST', body: '{}' }),
  // Sends a PDF / Excel / Word file as the request body; the server reads the text out of it.
  uploadKnowledge: async (file, title) => {
    let res;
    try {
      res = await fetch(`/api/knowledge/upload?name=${encodeURIComponent(file.name)}${title ? `&title=${encodeURIComponent(title)}` : ''}`, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: file,
      });
    } catch { throw new Error('NETWORK'); }
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
    return body;
  },
  accessRoles: () => request('/access/roles'),
  accessUsers: () => request('/access/users'),
  accessCreateUser: (body) => request('/access/users', { method: 'POST', body: JSON.stringify(body) }),
  accessUpdateUser: (id, body) => request(`/access/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  accessResetPassword: (id, password) => request(`/access/users/${id}/password`, { method: 'POST', body: JSON.stringify({ password }) }),
  accessKeys: () => request('/access/api-keys'),
  accessCreateKey: (body) => request('/access/api-keys', { method: 'POST', body: JSON.stringify(body) }),
  accessRevokeKey: (id) => request(`/access/api-keys/${id}`, { method: 'DELETE' }),
  analytics: (days) => request(days ? `/analytics?days=${days}` : '/analytics'),
};
