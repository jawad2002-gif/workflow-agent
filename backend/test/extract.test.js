// Step 12: reading PDF, Excel, Word and text files into the knowledge base (no outside packages).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { extractText, MAX_UPLOAD_BYTES } from '../src/memory/extract.js';
import { zip } from '../src/services/export.service.js';
import { SIMPLE_PDF, LIBREOFFICE_PDF, EXCEL_XLSX, SCANNED_PDF, ENCRYPTED_PDF } from './fixtures/files.js';

const BASE = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/api\/?$/, '') + '/api';
const tag = Date.now().toString(36);
async function login(email, password) {
  const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return (await r.json()).data.token;
}
async function upload(token, name, body, { type = 'application/octet-stream', title } = {}) {
  const res = await fetch(`${BASE}/knowledge/upload?name=${encodeURIComponent(name)}${title ? `&title=${encodeURIComponent(title)}` : ''}`, {
    method: 'POST', headers: { 'Content-Type': type, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const made = [];
after(async () => {
  const t = await login('admin@example.com', 'Admin123!');
  for (const id of made) await fetch(`${BASE}/knowledge/docs/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${t}` } });
});

const docx = (paragraphs) => zip([
  ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
  ['word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`],
]);

// ---------- PDF ----------
test('PDF: a simple text PDF is read page by page, in order', () => {
  const [d] = extractText({ name: 'Policies.pdf', buffer: SIMPLE_PDF });
  assert.equal(d.title, 'Policies');
  assert.equal(d.format, 'pdf');
  assert.match(d.text, /^Refund Policy\nCustomers may return unopened items within 14 days of delivery\./);
  assert.match(d.text, /fee: 10%\)\./);
  assert.match(d.text, /Shipping: orders over \$50 ship free\. Delays: contact support@example\.com\./);
  assert.ok(d.text.indexOf('Refund Policy') < d.text.indexOf('Shipping'), 'page 1 comes before page 2');
});

test('PDF: fonts with embedded subsets (ToUnicode), object streams, tables and Arabic', () => {
  const [d] = extractText({ name: 'proc.pdf', buffer: LIBREOFFICE_PDF });
  assert.match(d.text, /Escalation Procedure/);
  assert.match(d.text, /If an order is delayed more than 48 hours, call the customer before sending any email\./);
  assert.match(d.text, /Tier Response time/);
  assert.match(d.text, /VIP 2 hours/);
  assert.match(d.text, /سياسة الاسترجاع/); // Arabic comes out in reading order
  assert.match(d.text, /14/);
});

test('PDF: scanned and password-protected files give a clear message, broken ones never crash', () => {
  assert.throws(() => extractText({ name: 'scan.pdf', buffer: SCANNED_PDF }), /scan|OCR/i);
  assert.throws(() => extractText({ name: 'locked.pdf', buffer: ENCRYPTED_PDF }), /password/i);
  for (const junk of ['%PDF-1.4\nthis is not really a pdf', '%PDF-1.7\n1 0 obj\n<< /Length 99999 >>\nstream\nxx', `%PDF-1.4\n${'1 0 obj << /Kids [1 0 R] /Type /Pages >> endobj\n'.repeat(50)}`]) {
    assert.throws(() => extractText({ name: 'x.pdf', buffer: Buffer.from(junk) }), /readable|valid|scan/i);
  }
  const cut = SIMPLE_PDF.subarray(0, 700); // truncated file
  assert.doesNotThrow(() => { try { extractText({ name: 'cut.pdf', buffer: cut }); } catch (e) { if (e.code !== 'UNREADABLE_FILE') throw e; } });
});

// ---------- Excel ----------
test('Excel: every sheet becomes its own document, rows read as "column: value"', () => {
  const docs = extractText({ name: 'prices.xlsx', buffer: EXCEL_XLSX });
  assert.deepEqual(docs.map((d) => d.title), ['prices - Prices', 'prices - Suppliers']);
  assert.match(docs[0].text, /SKU: KB-100; Product: Wireless keyboard; Price: 39\.9; In stock: TRUE/);
  assert.match(docs[0].text, /Product: Mouse, ergonomic; Price: 24\.5; In stock: FALSE/);
  assert.match(docs[1].text, /Name: Acme & Co; Country: Lebanon/);
  assert.match(docs[1].text, /Name: شركة النور; Country: لبنان/);
  assert.ok(docs.every((d) => d.format === 'xlsx'));
});

// ---------- Word ----------
test('Word: paragraphs are read, special characters are decoded', () => {
  const [d] = extractText({ name: 'Guide.docx', buffer: docx(['Returns &amp; refunds', 'Within 14 days &lt;unopened&gt;', 'سياسة الشحن']) });
  assert.equal(d.text, 'Returns & refunds\nWithin 14 days <unopened>\nسياسة الشحن');
  assert.equal(d.format, 'docx');
});

// ---------- plain files and refusals ----------
test('Plain files: text, CSV, UTF-16, and refusals for binary or old Office formats', () => {
  const [t] = extractText({ name: 'notes.md', buffer: Buffer.from('﻿# Title\n\nSome   spaced    text') });
  assert.equal(t.format, 'text');
  assert.equal(t.text, '# Title\n\nSome spaced text');
  const [c] = extractText({ name: 'people.csv', buffer: Buffer.from('name,tier\nKarim,vip\n') });
  assert.equal(c.format, 'csv');
  assert.match(c.text, /^name,tier/);
  assert.equal(extractText({ name: 'u.txt', buffer: Buffer.from('﻿hello', 'utf16le') })[0].text, 'hello');
  assert.throws(() => extractText({ name: 'a.bin', buffer: Buffer.from([1, 2, 0, 0, 5]) }), /not supported/);
  assert.throws(() => extractText({ name: 'old.xls', buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0]) }), /\.xlsx/);
  assert.throws(() => extractText({ name: 'e.txt', buffer: Buffer.alloc(0) }), /empty/);
  assert.throws(() => extractText({ name: 'big.txt', buffer: Buffer.alloc(MAX_UPLOAD_BYTES + 1, 97) }), /8 MB/);
});

test('Safety: broken zip files and zip bombs are refused', () => {
  assert.throws(() => extractText({ name: 'x.docx', buffer: Buffer.from('PK\x03\x04 not really a zip') }), /damaged/);
  const bomb = zip([['word/document.xml', `<w:document>${'a'.repeat(31 * 1024 * 1024)}</w:document>`]]);
  assert.ok(bomb.length < 1024 * 1024, 'the bomb is small on disk');
  assert.throws(() => extractText({ name: 'bomb.docx', buffer: bomb }), /too large/);
  assert.throws(() => extractText({ name: 'o.zip', buffer: zip([['hello.txt', 'hi']]) }), /not supported/);
});

// ---------- through the API ----------
test('Upload API: a PDF becomes a searchable document; viewers cannot upload', async () => {
  const manager = await login('manager@example.com', 'Manager123!');
  const viewer = await login('viewer@example.com', 'Viewer123!');
  assert.equal((await upload(null, 'a.pdf', SIMPLE_PDF)).status, 401);
  assert.equal((await upload(viewer, 'a.pdf', SIMPLE_PDF)).status, 403);
  const r = await upload(manager, 'returns.pdf', SIMPLE_PDF, { title: `Returns PDF ${tag}` });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  made.push(...r.json.data.docs.map((d) => d.id));
  assert.equal(r.json.data.docs[0].title, `Returns PDF ${tag}`);
  const s = await fetch(`${BASE}/knowledge/search`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${manager}` }, body: JSON.stringify({ q: 'How many days to return unopened items?' }) });
  const hits = (await s.json()).data;
  assert.ok(hits.some((h) => h.title === `Returns PDF ${tag}` && /14 days/.test(h.text)), 'found by its content');
});

test('Upload API: Excel makes one document per sheet; bad files get a clear 400', async () => {
  const manager = await login('manager@example.com', 'Manager123!');
  const r = await upload(manager, `sheet-${tag}.xlsx`, EXCEL_XLSX);
  assert.equal(r.status, 201);
  made.push(...r.json.data.docs.map((d) => d.id));
  assert.equal(r.json.data.docs.length, 2);
  const bad = await upload(manager, 'scan.pdf', SCANNED_PDF);
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'UNREADABLE_FILE');
  assert.equal((await upload(manager, 'empty.txt', Buffer.alloc(0))).status, 400);
  const big = await upload(manager, 'big.txt', Buffer.alloc(MAX_UPLOAD_BYTES + 1000, 97));
  assert.ok([400, 413].includes(big.status), `got ${big.status}`);
  const missing = await fetch(`${BASE}/knowledge/upload`, { method: 'POST', headers: { Authorization: `Bearer ${manager}` }, body: 'x' });
  assert.equal(missing.status, 400);
  const asJson = await upload(manager, 'x.pdf', JSON.stringify({ a: 1 }), { type: 'application/json' });
  assert.equal(asJson.status, 400);
});