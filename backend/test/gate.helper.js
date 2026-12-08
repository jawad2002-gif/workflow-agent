// Shared by the test files that check the approval gate: switches off automatic approval of
// low-risk actions while they run, so every action waits for a human. Restored afterwards.
// (Run tests one file at a time: npm test uses --test-concurrency=1.)
const ROOT = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/api\/?$/, '') + '/api';

async function adminToken() {
  const res = await fetch(`${ROOT}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@example.com', password: 'Admin123!' }),
  });
  return (await res.json()).data.token;
}

const LEVELS = ['low', 'medium', 'high', 'critical'];

async function setAuto(token, level, value) {
  await fetch(`${ROOT}/policy/${level}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ autoApprove: value }),
  });
}

/**
 * Turns automatic approval off for EVERY risk level, whatever the company has set on the Risk rules screen,
 * so every action waits for a person. Returns a function that puts each level back as it was.
 * (The name is kept from the first version, which only handled the low level.)
 */
export async function holdLowRisk() {
  const token = await adminToken();
  const rules = (await (await fetch(`${ROOT}/policy`, { headers: { Authorization: `Bearer ${token}` } })).json()).data;
  const previous = Object.fromEntries(LEVELS.map((l) => [l, rules.find((r) => r.level === l)?.autoApprove ?? false]));
  for (const level of LEVELS) if (previous[level]) await setAuto(token, level, false);
  return async () => {
    for (const level of LEVELS) if (previous[level]) await setAuto(token, level, true);
  };
}