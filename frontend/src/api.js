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
  audit: () => request('/audit?limit=50'),
  analytics: () => request('/analytics'),
};
