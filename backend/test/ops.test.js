// Step 9: reports and exports, inventory, tasks, record queries and safe external API calls.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { toCsv, toXlsx } from '../src/services/export.service.js';
import { isPrivateIp, checkBaseUrl, callIntegration } from '../src/services/integrations.service.js';
import { queryRecords } from '../src/services/ops.service.js';
import { pool } from '../src/db/pool.js';

const BASE = (process.env.API_URL ?? 'http://localhost:4000') + '/api';
async function call(path, { method = 'GET', token, body, raw = false } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (raw) return res;
  return { status: res.status, json: await res.json().catch(() => null) };
}
const login = async (e, p) => (await call('/auth/login', { method: 'POST', body: { email: e, password: p } })).json.data.token;
const admin = () => login('admin@example.com', 'Admin123!');
const operator = () => login('operator@example.com', 'Operator123!');
const viewer = () => login('viewer@example.com', 'Viewer123!');
const stamp = Date.now();
const cleanup = [];

after(async () => {
  const t = await admin();
  for (const fn of cleanup) await fn(t);
  await pool.query("DELETE FROM api_keys WHERE service LIKE $1", [`ops-${stamp}%`]);
  await pool.end();
});

// ---------- files ----------
test('CSV: quotes, commas and spreadsheet formulas are made safe', () => {
  const csv = toCsv([{ key: 'a', label: 'Name' }, { key: 'b', label: 'Note' }], [{ a: 'Smith, John', b: '=HYPERLINK("http://x")' }, { a: 'He said "hi"', b: 5 }]);
  assert.match(csv, /"Smith, John"/);
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /"He said ""hi"""/);
});

function unzip(buf) {
  const files = {};
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const size = buf.readUInt32LE(p + 18); const nl = buf.readUInt16LE(p + 26); const xl = buf.readUInt16LE(p + 28);
    const name = buf.toString('utf8', p + 30, p + 30 + nl);
    files[name] = zlib.inflateRawSync(buf.subarray(p + 30 + nl + xl, p + 30 + nl + xl + size)).toString('utf8');
    p += 30 + nl + xl + size;
  }
  return files;
}
test('Excel: a real .xlsx package with the right parts, numbers and Arabic text', () => {
  const buf = toXlsx([{ key: 'n', label: 'اسم' }, { key: 'v', label: 'Value' }], [{ n: 'أحمد <&>', v: 12.5 }, { n: '-cmd', v: 3 }], 'Sheet: one');
  const f = unzip(buf);
  assert.deepEqual(Object.keys(f).sort(), ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
  assert.match(f['xl/worksheets/sheet1.xml'], /أحمد &lt;&amp;&gt;/);
  assert.match(f['xl/worksheets/sheet1.xml'], /<v>12.5<\/v>/);
  assert.match(f['xl/worksheets/sheet1.xml'], /&apos;-cmd/);
});

// ---------- network safety ----------
test('Address safety: private networks and bad addresses are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1']) assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700::1111']) assert.equal(isPrivateIp(ip), false, ip);
  for (const bad of ['http://example.com', 'https://user:pw@example.com', 'https://localhost/x', 'https://10.0.0.5', 'https://x.internal', 'ftp://example.com', 'nonsense', 'https://example.com/?a=1']) {
    assert.throws(() => checkBaseUrl(bad), /address|allowed|valid|Private|user name/i, bad);
  }
  assert.equal(checkBaseUrl('https://api.example.com/v1').hostname, 'api.example.com');
});

test('Integrations: safe calls work, unsafe ones are blocked, keys are sent but never shown', async () => {
  const t = await admin();
  const name = `ops-${stamp}`;
  const created = await call('/ops/integrations', { method: 'POST', token: t, body: { name, baseUrl: 'https://api.example.com/v1', service: `ops-${stamp}-svc` } });
  assert.equal(created.status, 201);
  const id = created.json.data.id;
  cleanup.push((tok) => call(`/ops/integrations/${id}`, { method: 'DELETE', token: tok }));
  assert.equal(JSON.stringify(created.json).includes('key'), false);

  const pub = async () => [{ address: '93.184.216.34' }];
  const ok = (body, status = 200, type = 'application/json') => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });

  // no key stored yet
  await assert.rejects(callIntegration({ name, path: '/rates' }, { lookup: pub, fetch: ok({}) }), /No active API key/);
  // store a key through the real API, then call
  const k = await call('/access/api-keys', { method: 'POST', token: t, body: { service: `ops-${stamp}-svc`, name: 'test', secret: 'sk-test-12345678' } });
  assert.equal(k.status, 201, JSON.stringify(k.json));
  let seen;
  const r = await callIntegration({ name, path: '/rates', params: { base: 'USD' } }, { lookup: pub, fetch: async (url, opts) => { seen = { url: String(url), opts }; return ok({ usd: 1 })(); } });
  assert.deepEqual(r.data, { usd: 1 });
  assert.equal(seen.url, 'https://api.example.com/v1/rates?base=USD');
  assert.equal(seen.opts.method, 'GET');
  assert.equal(seen.opts.headers.Authorization, 'Bearer sk-test-12345678');
  assert.equal(seen.opts.redirect, 'manual');

  // blocked cases
  await assert.rejects(callIntegration({ name, path: '/x' }, { lookup: async () => [{ address: '10.0.0.7' }], fetch: ok({}) }), /private address/);
  await assert.rejects(callIntegration({ name, path: '/x' }, { lookup: pub, fetch: ok('', 302) }), /redirect/);
  await assert.rejects(callIntegration({ name, path: '/x' }, { lookup: pub, fetch: ok({}, 500) }), /answered 500/);
  await assert.rejects(callIntegration({ name, path: '/x' }, { lookup: pub, fetch: ok('x'.repeat(300 * 1024), 200, 'text/plain') }), /larger than 200 KB/);
  for (const bad of ['../admin', '//evil.com/x', 'rates', '/a@b', '/a b']) {
    await assert.rejects(callIntegration({ name, path: bad }, { lookup: pub, fetch: ok({}) }), /path/i, bad);
  }
  await assert.rejects(callIntegration({ name: 'nope-' + stamp }, { lookup: pub, fetch: ok({}) }), /no integration/);
  // switched off
  await call(`/ops/integrations/${id}`, { method: 'PATCH', token: t, body: { enabled: false } });
  await assert.rejects(callIntegration({ name, path: '/x' }, { lookup: pub, fetch: ok({}) }), /switched off/);
});

test('Integrations API: only admins change them, and bad addresses are rejected', async () => {
  const body = { name: `bad-${stamp}`, baseUrl: 'https://example.com' };
  assert.equal((await call('/ops/integrations', { method: 'POST', token: await operator(), body })).status, 403);
  assert.equal((await call('/ops/integrations', { method: 'POST', token: await viewer(), body })).status, 403);
  const t = await admin();
  for (const baseUrl of ['http://example.com', 'https://127.0.0.1', 'https://localhost:3000']) {
    const r = await call('/ops/integrations', { method: 'POST', token: t, body: { ...body, baseUrl } });
    assert.equal(r.status, 400, baseUrl);
  }
  assert.equal((await call('/ops/integrations', { token: await viewer() })).status, 200);
});

// ---------- reports ----------
test('Reports: list, JSON, CSV and Excel downloads for everyone signed in, and each export is logged', async () => {
  const t = await viewer();
  const list = await call('/ops/reports', { token: t });
  assert.deepEqual(list.json.data.map((r) => r.name).sort(), ['customers', 'inventory', 'orders', 'tasks', 'tickets', 'unpaid']);
  const j = await call('/ops/reports/unpaid', { token: t });
  assert.equal(j.status, 200);
  assert.ok(j.json.data.rows.length > 0);
  const csv = await call('/ops/reports/orders?format=csv', { token: t, raw: true });
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /orders\.csv/);
  const bytes = Buffer.from(await csv.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // BOM so Excel shows Arabic correctly
  assert.match(bytes.toString('utf8').slice(1), /^Order,Customer,Email,Status,Total,Payment,Created/);
  const x = await call('/ops/reports/inventory?format=xlsx', { token: t, raw: true });
  assert.match(x.headers.get('content-type'), /spreadsheetml/);
  const files = unzip(Buffer.from(await x.arrayBuffer()));
  assert.match(files['xl/worksheets/sheet1.xml'], /MN-270/);
  assert.equal((await call('/ops/reports/nope', { token: t })).status, 404);
  assert.equal((await call('/ops/reports/orders')).status, 401);
  const audit = await call('/audit?limit=50', { token: await admin() });
  assert.ok(audit.json.data.some((a) => a.action === 'ops.report_exported'));
});

test('Invoice: one order becomes an invoice file', async () => {
  const t = await viewer();
  const orders = await call('/orders?limit=1', { token: t });
  const orderId = orders.json.data[0].id;
  const r = await call(`/ops/reports/invoice/${orderId}?format=csv`, { token: t, raw: true });
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.match(text, /Invoice number,INV-[0-9A-F]{8}/);
  assert.equal((await call('/ops/reports/invoice/00000000-0000-4000-8000-000000000000', { token: t })).status, 404);
  assert.equal((await call('/ops/reports/invoice/not-a-uuid', { token: t })).status, 400);
});

// ---------- inventory and tasks ----------
test('Inventory: everyone reads, only people with ops permission change stock', async () => {
  const list = await call('/ops/inventory?low=1', { token: await viewer() });
  assert.equal(list.status, 200);
  const skus = list.json.data.map((p) => p.sku);
  assert.ok(skus.includes('MN-270') && skus.includes('HD-310'));
  assert.ok(!skus.includes('CB-020'));
  const p = (await call('/ops/inventory?search=CB-020', { token: await viewer() })).json.data[0];
  assert.equal((await call(`/ops/inventory/${p.id}`, { method: 'PATCH', token: await viewer(), body: { stock: 1 } })).status, 403);
  const t = await operator();
  const up = await call(`/ops/inventory/${p.id}`, { method: 'PATCH', token: t, body: { stock: 77 } });
  assert.equal(up.status, 200);
  assert.equal(up.json.data.stock, 77);
  assert.equal((await call(`/ops/inventory/${p.id}`, { method: 'PATCH', token: t, body: { stock: -1 } })).status, 400);
  assert.equal((await call(`/ops/inventory/${p.id}`, { method: 'PATCH', token: t, body: {} })).status, 400);
  await call(`/ops/inventory/${p.id}`, { method: 'PATCH', token: t, body: { stock: p.stock } });
});

test('Tasks: create, finish, and the viewer cannot', async () => {
  const title = `Call the customer ${stamp}`;
  assert.equal((await call('/ops/tasks', { method: 'POST', token: await viewer(), body: { title } })).status, 403);
  const t = await operator();
  const c = await call('/ops/tasks', { method: 'POST', token: t, body: { title, priority: 'high', dueDate: '2030-01-31' } });
  assert.equal(c.status, 201);
  assert.equal(c.json.data.status, 'open');
  assert.equal(c.json.data.dueDate, '2030-01-31');
  cleanup.push(() => pool.query('DELETE FROM tasks WHERE id = $1', [c.json.data.id]));
  const d = await call(`/ops/tasks/${c.json.data.id}`, { method: 'PATCH', token: t, body: { status: 'done' } });
  assert.equal(d.json.data.status, 'done');
  assert.ok(d.json.data.doneAt);
  const open = await call('/ops/tasks?status=open', { token: await viewer() });
  assert.ok(!open.json.data.some((x) => x.id === c.json.data.id));
  assert.equal((await call('/ops/tasks', { method: 'POST', token: t, body: { title: 'x' } })).status, 400);
});

// ---------- record lookup ----------
test('Record lookup: only fixed tables and filters, nothing can be injected', async () => {
  const vip = await queryRecords({ entity: 'customers', filters: { tier: 'vip' } });
  assert.ok(vip.length > 0 && vip.every((c) => c.tier === 'vip'));
  await assert.rejects(queryRecords({ entity: 'customers', filters: { password_hash: 'x' } }), /cannot filter/);
  await assert.rejects(queryRecords({ entity: 'users' }), /Unknown record type/);
  await assert.rejects(queryRecords({ entity: 'constructor' }), /Unknown record type/);
  const inj = await queryRecords({ entity: 'customers', search: "x'; DROP TABLE customers; --" });
  assert.deepEqual(inj, []);
  assert.ok((await queryRecords({ entity: 'customers', limit: 1 })).length === 1);
  assert.ok((await queryRecords({ entity: 'products', search: 'keyboard' })).some((p) => p.sku === 'KB-100'));
});

// ---------- agents use the new tools ----------
async function finishedRun(token, prompt) {
  const start = await call('/agent/runs', { method: 'POST', token, body: { prompt } });
  assert.equal(start.status, 202, JSON.stringify(start.json));
  const id = start.json.data.id;
  for (let i = 0; i < 80; i++) {
    const r = (await call(`/agent/runs/${id}`, { token })).json.data;
    if (r.status !== 'running') return r;
    await new Promise((x) => setTimeout(x, 250));
  }
  assert.fail('run did not finish');
}
test('Agents: stock question and report request', async () => {
  const t = await operator();
  const inv = await finishedRun(t, 'Which products are low on stock?');
  assert.equal(inv.status, 'completed');
  assert.match(inv.summary, /MN-270/);
  assert.match(inv.summary, /OUT OF STOCK/);
  const rep = await finishedRun(t, 'Export the unpaid orders report as CSV');
  assert.equal(rep.status, 'completed');
  assert.match(rep.summary, /\/api\/ops\/reports\/unpaid\?format=csv/);
  const hist = await call(`/audit/runs/${inv.id}/history`, { token: await admin() });
  if (hist.status === 200) assert.ok(JSON.stringify(hist.json).includes('inventory'));
});