import zlib from 'node:zlib';
import { AppError } from '../utils/AppError.js';
import { csvToText } from './embed.js';

// Reads text out of uploaded files without any outside package:
//   PDF (text-based, not scanned), Excel .xlsx, Word .docx, and plain text / CSV.
// Returns [{ title, text, format }] - one entry per Excel sheet, one for everything else.
// Every reader is defensive: sizes are capped and broken files give a clear error, never a crash.

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_ENTRY = 30 * 1024 * 1024; // largest single file allowed inside a zip (zip-bomb guard)
const MAX_ROWS = 50_000;
const MAX_COLS = 200;
const MAX_SHEETS = 20;
const MAX_PAGES = 400;

const bad = (msg) => new AppError(msg, 400, 'UNREADABLE_FILE');

// ------------------------------------------------------------------ helpers
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
  if (e[0] === '#') {
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  }
  return ENT[e.toLowerCase()] ?? '';
});
const attr = (tag, name) => {
  const m = new RegExp(`(?:^|[\\s])${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unxml(m[2] ?? m[3]) : null;
};
const clean = (t) => t.normalize('NFKC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f‎‏]/g, '')
  .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// ------------------------------------------------------------------ zip
function readZip(buf) {
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  }
  if (e < 0) throw bad('This file is damaged (not a valid Office file).');
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const entries = new Map();
  for (let i = 0; i < count && i < 5000; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    entries.set(buf.toString('utf8', p + 46, p + 46 + nlen), { method, csize, usize, lho });
    p += 46 + nlen + elen + clen;
  }
  return {
    has: (n) => entries.has(n),
    names: () => [...entries.keys()],
    text(name) {
      const en = entries.get(name);
      if (!en) return null;
      if (en.usize > MAX_ENTRY) throw bad('A part of this file is too large to read.');
      const nlen = buf.readUInt16LE(en.lho + 26);
      const elen = buf.readUInt16LE(en.lho + 28);
      const start = en.lho + 30 + nlen + elen;
      const raw = buf.subarray(start, start + en.csize);
      try {
        const out = en.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY });
        return out.toString('utf8').replace(/^﻿/, '');
      } catch { throw bad('This file is damaged or uses an unsupported compression.'); }
    },
  };
}

// ------------------------------------------------------------------ xlsx
const colIndex = (ref) => {
  let n = 0;
  for (const ch of /^[A-Z]+/i.exec(ref)?.[0] ?? 'A') n = n * 26 + ch.toUpperCase().charCodeAt(0) - 64;
  return n - 1;
};
const csvLine = (cells) => cells.map((c) => (/[",\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(',');
const textOf = (xml) => unxml([...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));

function readXlsx(zip, base) {
  const wb = zip.text('xl/workbook.xml');
  if (!wb) throw bad('This Excel file has no workbook.');
  const rels = zip.text('xl/_rels/workbook.xml.rels') ?? '';
  const target = new Map();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    let t = attr(m[0], 'Target') ?? '';
    t = t.startsWith('/') ? t.slice(1) : `xl/${t}`;
    target.set(id, t);
  }
  const shared = [];
  const ss = zip.text('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));

  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    if (sheets.length >= MAX_SHEETS) break;
    const name = attr(m[0], 'name') ?? `Sheet${sheets.length + 1}`;
    const file = target.get(attr(m[0], 'r:id'));
    const xml = file ? zip.text(file) : null;
    if (!xml) continue;
    const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      if (rows.length >= MAX_ROWS) break;
      const cells = [];
      for (const c of (r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ci = colIndex(attr(c[1], 'r') ?? 'A1');
        if (ci >= MAX_COLS) continue;
        const type = attr(c[1], 't');
        const inner = c[2] ?? '';
        const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let val = '';
        if (type === 's') val = shared[Number(v)] ?? '';
        else if (type === 'inlineStr') val = textOf(inner);
        else if (type === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'e') val = '';
        else if (v !== undefined) val = unxml(v);
        while (cells.length < ci) cells.push('');
        cells[ci] = val.trim();
      }
      if (cells.some((x) => x !== '')) rows.push(cells);
    }
    if (rows.length === 0) continue;
    const width = Math.max(...rows.map((x) => x.length));
    const csv = rows.map((x) => csvLine(Array.from({ length: width }, (_, i) => x[i] ?? ''))).join('\n');
    sheets.push({ name, text: csvToText(csv) });
  }
  if (sheets.length === 0) throw bad('This Excel file has no data in it.');
  return sheets.map((s) => ({ title: sheets.length === 1 ? base : `${base} - ${s.name}`, text: s.text, format: 'xlsx' }));
}

// ------------------------------------------------------------------ docx
function readDocx(zip, base) {
  const xml = zip.text('word/document.xml');
  if (!xml) throw bad('This Word file has no text body.');
  const paras = [];
  for (const p of xml.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)) {
    let line = '';
    for (const t of p[0].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g)) {
      line += t[1] !== undefined ? unxml(t[1]) : t[0].startsWith('<w:tab') ? '\t' : '\n';
    }
    paras.push(line);
  }
  return [{ title: base, text: clean(paras.join('\n')), format: 'docx' }];
}

// ------------------------------------------------------------------ pdf
// A small PDF text reader: handles normal text PDFs (compressed streams, object streams, ToUnicode maps).
// It does NOT do OCR, so scanned pages give no text.
const latin = (b) => b.toString('latin1');

function inflate(data) {
  try { return zlib.inflateSync(data, { maxOutputLength: MAX_ENTRY, finishFlush: zlib.constants.Z_SYNC_FLUSH }); } catch { return null; }
}

function balanced(s, i, open, close) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '(' ) { // skip literal strings inside dictionaries
      let d = 1; j++;
      while (j < s.length && d > 0) { if (s[j] === '\\') j++; else if (s[j] === '(') d++; else if (s[j] === ')') d--; j++; }
      j--; continue;
    }
    if (s.startsWith(open, j)) { depth++; j += open.length - 1; } else if (s.startsWith(close, j)) { depth--; j += close.length - 1; if (depth === 0) return s.slice(i, j + 1); }
  }
  return s.slice(i);
}
function valueOf(dict, key) {
  const m = new RegExp(`/${key}(?![A-Za-z0-9_.#-])\\s*`).exec(dict);
  if (!m) return null;
  let i = m.index + m[0].length;
  if (dict.startsWith('<<', i)) return balanced(dict, i, '<<', '>>');
  if (dict[i] === '[') return balanced(dict, i, '[', ']');
  const t = /^(\d+\s+\d+\s+R|\/[^\s/<>[\]()]+|[^\s/<>[\]()]+)/.exec(dict.slice(i, i + 80));
  return t ? t[1] : null;
}
const refOf = (v) => /^(\d+)\s+\d+\s+R$/.exec(v ?? '')?.[1] ?? null;
const refsIn = (v) => [...(v ?? '').matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => m[1]);

function ascii85(buf) {
  const t = latin(buf).replace(/\s+/g, '').replace(/^<~/, '').replace(/~>.*$/s, '');
  const out = [];
  let group = [];
  for (const ch of t) {
    if (ch === 'z' && group.length === 0) { out.push(0, 0, 0, 0); continue; }
    group.push(ch.charCodeAt(0) - 33);
    if (group.length === 5) {
      let v = 0; for (const g of group) v = v * 85 + g;
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); group = [];
    }
  }
  if (group.length > 1) {
    const n = group.length; while (group.length < 5) group.push(84);
    let v = 0; for (const g of group) v = v * 85 + g;
    const b = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    out.push(...b.slice(0, n - 1));
  }
  return Buffer.from(out);
}
const asciiHex = (buf) => Buffer.from(latin(buf).replace(/>.*$/s, '').replace(/[^0-9a-fA-F]/g, '').replace(/(.)$/, (m, c, o, str) => (str.length % 2 ? `${c}0` : m)), 'hex');

// Applies /Filter in order. Returns null for anything that is not text-like data (images, LZW, ...).
function decodeFilters(data, filterValue) {
  const names = [...filterValue.matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1]);
  let d = data;
  for (const f of names) {
    if (d === null) return null;
    if (f === 'FlateDecode' || f === 'Fl') d = inflate(d);
    else if (f === 'ASCII85Decode' || f === 'A85') d = ascii85(d);
    else if (f === 'ASCIIHexDecode' || f === 'AHx') d = asciiHex(d);
    else return null;
  }
  return d;
}

function pdfObjects(buf) {
  const s = latin(buf);
  const objs = new Map();
  const heads = [...s.matchAll(/(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g)];
  for (let k = 0; k < heads.length; k++) {
    const num = heads[k][1];
    const from = heads[k].index + heads[k][0].length;
    const to = k + 1 < heads.length ? heads[k + 1].index : s.length;
    const body = s.slice(from, to);
    const si = body.search(/stream\r?\n|stream\r/);
    let dict = si >= 0 ? body.slice(0, si) : body.replace(/endobj[\s\S]*$/, '');
    let data = null;
    if (si >= 0) {
      const start = from + si + /stream(\r\n|\n|\r)/.exec(body.slice(si))[0].length;
      const lenv = valueOf(dict, 'Length');
      let end = lenv && /^\d+$/.test(lenv) ? start + Number(lenv) : -1;
      if (end < 0 || s.slice(end, end + 12).replace(/^[\r\n]+/, '').slice(0, 9) !== 'endstream') end = s.indexOf('endstream', start);
      if (end < 0) end = to;
      data = buf.subarray(start, end);
      data = decodeFilters(data, valueOf(dict, 'Filter') ?? '');
    }
    objs.set(num, { dict, data });
    if (data && /\/Type\s*\/ObjStm/.test(dict)) {
      const n = Number(valueOf(dict, 'N'));
      const first = Number(valueOf(dict, 'First'));
      const t = latin(data);
      const nums = t.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i < n && i < 100_000; i++) {
        const on = nums[2 * i]; const off = nums[2 * i + 1];
        const nxt = i + 1 < n ? nums[2 * i + 3] : t.length - first;
        if (Number.isFinite(on)) objs.set(String(on), { dict: t.slice(first + off, first + nxt), data: null });
      }
    }
  }
  return { s, objs };
}

function hexToStr(h) { // <0041> -> "A" (UTF-16BE)
  let out = '';
  for (let i = 0; i + 3 < h.length + 1 && i < h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4).padEnd(4, '0'), 16));
  return out;
}
function parseCMap(text) {
  const map = new Map();
  let byteLen = 1;
  for (const m of text.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
    const h = /<([0-9a-fA-F]+)>/.exec(m[1])?.[1];
    if (h) byteLen = Math.max(byteLen, h.length / 2);
  }
  for (const m of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of m[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) { map.set(parseInt(p[1], 16), hexToStr(p[2])); byteLen = Math.max(byteLen, p[1].length / 2); }
  }
  for (const m of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const p of m[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F]+>)/g)) {
      const lo = parseInt(p[1], 16); const hi = Math.min(parseInt(p[2], 16), lo + 65_535);
      byteLen = Math.max(byteLen, p[1].length / 2);
      if (p[3][0] === '[') {
        const items = [...p[3].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => hexToStr(x[1]));
        for (let c = lo; c <= hi && c - lo < items.length; c++) map.set(c, items[c - lo]);
      } else {
        const dst = hexToStr(p[3].slice(1, -1));
        const base = dst.codePointAt(dst.length - 1) ?? 0;
        for (let c = lo; c <= hi; c++) map.set(c, dst.slice(0, -1) + String.fromCodePoint(base + (c - lo)));
      }
    }
  }
  return { map, byteLen };
}

// Reads the operators of one content stream. Returns lines; each line is a list of glyph strings in left-to-right (visual) order.
function contentText(src, fonts) {
  let i = 0;
  const n = src.length;
  let font = null;
  let stack = [];
  let lm = { a: 1, d: 1, e: 0, f: 0 };
  let leading = 0;
  let size = 1;
  let fresh = true;
  let cur = null;
  const frags = [];
  const units = (str) => {
    if (!font) return [...str];
    if (font.map) {
      const bl = font.byteLen || 1;
      const u = [];
      for (let k = 0; k + bl <= str.length; k += bl) {
        let code = 0;
        for (let b = 0; b < bl; b++) code = code * 256 + str.charCodeAt(k + b);
        const ch = font.map.get(code);
        if (ch !== undefined) u.push(ch); else if (bl === 1 && code >= 32) u.push(String.fromCharCode(code));
      }
      return u;
    }
    return font.twoByte ? [] : [...str];
  };
  const show = (str) => {
    const u = units(str);
    if (u.length === 0) return;
    if (fresh || !cur) { cur = { x: lm.e, y: lm.f, size: Math.max(1, size * Math.abs(lm.d)), units: [] }; frags.push(cur); fresh = false; }
    cur.units.push(...u);
  };
  const space = () => { if (cur && cur.units.length && cur.units.at(-1) !== ' ') cur.units.push(' '); };
  const down = () => { lm = { ...lm, f: lm.f - leading * lm.d }; fresh = true; };
  const readString = () => { // at '('
    let d = 1; let r = ''; i++;
    while (i < n && d > 0) {
      const ch = src[i];
      if (ch === '\\') {
        const nx = src[i + 1];
        if (/[0-7]/.test(nx)) { const o = /^[0-7]{1,3}/.exec(src.slice(i + 1, i + 4))[0]; r += String.fromCharCode(parseInt(o, 8) & 255); i += 1 + o.length; continue; }
        const map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
        if (nx === '\r' || nx === '\n') { i += nx === '\r' && src[i + 2] === '\n' ? 3 : 2; continue; }
        r += map[nx] ?? nx; i += 2; continue;
      }
      if (ch === '(') d++;
      if (ch === ')') { d--; if (d === 0) { i++; break; } }
      r += ch; i++;
    }
    return r;
  };
  const readHex = () => { // at '<'
    const j = src.indexOf('>', i);
    const h = src.slice(i + 1, j < 0 ? n : j).replace(/\s+/g, '');
    i = j < 0 ? n : j + 1;
    let r = '';
    for (let k = 0; k < h.length; k += 2) r += String.fromCharCode(parseInt(h.slice(k, k + 2).padEnd(2, '0'), 16));
    return r;
  };
  let guard = 0;
  while (i < n && guard++ < 3_000_000) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '%') { while (i < n && src[i] !== '\n' && src[i] !== '\r') i++; continue; }
    if (ch === '(') { stack.push({ s: readString() }); continue; }
    if (ch === '<' && src[i + 1] === '<') { i += balanced(src.slice(i, i + 20_000), 0, '<<', '>>').length || 2; stack.push({}); continue; }
    if (ch === '<') { stack.push({ s: readHex() }); continue; }
    if (ch === '[') {
      i++;
      const arr = [];
      while (i < n && src[i] !== ']') {
        if (/\s/.test(src[i])) { i++; continue; }
        if (src[i] === '(') arr.push({ s: readString() });
        else if (src[i] === '<') arr.push({ s: readHex() });
        else { const m = /^[-+.\d]+/.exec(src.slice(i, i + 24)); if (m) { arr.push({ n: parseFloat(m[0]) }); i += m[0].length; } else i++; }
      }
      i++;
      stack.push({ a: arr });
      continue;
    }
    if (ch === '/') { const m = /^\/[^\s/<>[\]()]*/.exec(src.slice(i, i + 200)); stack.push({ name: m[0].slice(1) }); i += m[0].length; continue; }
    const m = /^[^\s/<>[\]()%]+/.exec(src.slice(i, i + 40));
    if (!m) { i++; continue; }
    i += m[0].length;
    const tok = m[0];
    if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(tok)) { stack.push({ n: parseFloat(tok) }); continue; }
    const top = stack.at(-1);
    switch (tok) {
      case 'BT': lm = { a: 1, d: 1, e: 0, f: 0 }; fresh = true; break;
      case 'Tf': font = fonts[stack[stack.length - 2]?.name] ?? null; size = Math.abs(top?.n ?? 1); break;
      case 'TL': leading = top?.n ?? 0; break;
      case 'Tj': if (top?.s !== undefined) show(top.s); break;
      case "'": down(); if (top?.s !== undefined) show(top.s); break;
      case '"': down(); if (top?.s !== undefined) show(top.s); break;
      case 'TJ': for (const it of top?.a ?? []) { if (it.s !== undefined) show(it.s); else if (it.n < -220) space(); } break;
      case 'Td': case 'TD': {
        const ty = top?.n ?? 0; const tx = stack.at(-2)?.n ?? 0;
        if (tok === 'TD') leading = -ty;
        lm = { ...lm, e: lm.e + tx * lm.a, f: lm.f + ty * lm.d };
        fresh = true;
        break;
      }
      case 'T*': down(); break;
      case 'Tm': {
        const v = stack.slice(-6).map((x) => x.n ?? 0);
        if (v.length === 6) lm = { a: v[0], d: v[3], e: v[4], f: v[5] };
        fresh = true;
        break;
      }
      case 'BI': { const e = src.indexOf('\nEI', i); i = e < 0 ? n : e + 3; break; }
      default: break;
    }
    stack = [];
  }
  // Group fragments into lines: neighbours (in reading order) at the same height are one line, ordered by position.
  const lines = [];
  for (const f of frags) {
    const last = lines.at(-1);
    // small marks (accents, dots) sit a little above or below the line, so allow about half a line of height
    if (last && Math.abs(last.y - f.y) <= Math.max(2, 0.55 * Math.min(last.size, f.size))) last.frags.push(f); else lines.push({ y: f.y, size: f.size, frags: [f] });
  }
  return lines.map((l) => {
    const sorted = [...l.frags].sort((a, b) => a.x - b.x);
    const u = [];
    sorted.forEach((f, k) => { if (k) u.push(' '); u.push(...f.units); });
    return u;
  });
}

// Text in right-to-left languages is stored in visual (left-to-right) order; put each such line back in reading order.
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
function lineText(units) {
  const joined = units.join('');
  const letters = [...joined].filter((c) => /\p{L}/u.test(c));
  if (letters.length === 0 || letters.filter((c) => RTL.test(c)).length < letters.length / 2) return joined;
  // reverse whole glyphs (so a ligature such as lam-alef stays intact), then put numbers and Latin words back the right way round
  return [...units].reverse().join('').replace(/[A-Za-z0-9][A-Za-z0-9.,:/%@_-]*[A-Za-z0-9]|[A-Za-z0-9]/g, (r) => [...r].reverse().join(''));
}

function readPdf(buf, base) {
  const head = latin(buf.subarray(0, 1024));
  if (!head.includes('%PDF-')) throw bad('This file is not a valid PDF.');
  const { s, objs } = pdfObjects(buf);
  if (/\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(s.slice(-4096)) || /\/Encrypt\b/.test(latin(buf.subarray(Math.max(0, buf.length - 2048))))) {
    throw bad('This PDF is password-protected. Remove the protection and upload it again.');
  }
  const objDict = (num) => objs.get(num)?.dict ?? '';

  // page order from the page tree
  const pages = [];
  const visit = (num, inherited, depth) => {
    if (depth > 30 || pages.length >= MAX_PAGES) return;
    const d = objDict(num);
    const res = valueOf(d, 'Resources') ?? inherited;
    if (/\/Kids\b/.test(d)) { for (const k of refsIn(valueOf(d, 'Kids'))) visit(k, res, depth + 1); return; }
    pages.push({ contents: refsIn(valueOf(d, 'Contents')), resources: res });
  };
  const root = [...s.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)].pop()?.[1];
  const pagesRef = root ? refOf(valueOf(objDict(root), 'Pages')) : null;
  if (pagesRef) visit(pagesRef, null, 0);
  if (pages.length === 0) {
    for (const [num, o] of objs) if (/\/Type\s*\/Page(?![a-z])/i.test(o.dict) && !/\/Kids\b/.test(o.dict)) pages.push({ contents: refsIn(valueOf(objDict(num), 'Contents')), resources: valueOf(o.dict, 'Resources') });
  }

  const fontCache = new Map();
  const loadFont = (num) => {
    if (fontCache.has(num)) return fontCache.get(num);
    const d = objDict(num);
    const f = { map: null, byteLen: 1, twoByte: /\/Type0/.test(d) };
    const tu = refOf(valueOf(d, 'ToUnicode'));
    const data = tu ? objs.get(tu)?.data : null;
    if (data) { const c = parseCMap(latin(data)); if (c.map.size) { f.map = c.map; f.byteLen = c.byteLen; } }
    fontCache.set(num, f);
    return f;
  };
  const fontsOf = (resources) => {
    let r = resources ?? '';
    const rr = refOf(r); if (rr) r = objDict(rr);
    let fd = valueOf(r, 'Font') ?? '';
    const fr = refOf(fd); if (fr) fd = objDict(fr);
    const fonts = {};
    for (const m of fd.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) fonts[m[1]] = loadFont(m[2]);
    return fonts;
  };

  const out = [];
  for (const pg of pages) {
    const fonts = fontsOf(pg.resources);
    const text = pg.contents.map((c) => { const d = objs.get(c)?.data; return d ? latin(d) : ''; }).join('\n');
    const t = contentText(text, fonts).map(lineText).join('\n');
    if (t.trim()) out.push(t);
  }
  const text = clean(out.join('\n\n'));
  if (text.length < 5) throw bad('No readable text was found. If this PDF is a scan (a picture of a page), it needs OCR first.');
  return [{ title: base, text, format: 'pdf' }];
}

// ------------------------------------------------------------------ entry point
const baseName = (name) => String(name ?? 'document').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim().slice(0, 100) || 'document';

export function extractText({ name, buffer }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw bad('The file is empty.');
  if (buffer.length > MAX_UPLOAD_BYTES) throw bad('The file is larger than 8 MB.');
  const base = baseName(name);
  const ext = /\.([A-Za-z0-9]+)$/.exec(name ?? '')?.[1]?.toLowerCase() ?? '';

  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-' || latin(buffer.subarray(0, 1024)).includes('%PDF-')) return readPdf(buffer, base);

  if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
    const zip = readZip(buffer);
    if (zip.has('xl/workbook.xml')) return readXlsx(zip, base);
    if (zip.has('word/document.xml')) return readDocx(zip, base);
    throw bad('This looks like an Office file of a type that is not supported. Use .xlsx, .docx or .pdf.');
  }
  if (['xls', 'doc', 'ppt', 'pptx'].includes(ext) || (buffer[0] === 0xd0 && buffer[1] === 0xcf)) {
    throw bad(`.${ext || 'doc'} files are not supported. Save it as .xlsx, .docx or .pdf and upload that.`);
  }

  // plain text
  let text;
  if (buffer[0] === 0xff && buffer[1] === 0xfe) text = buffer.toString('utf16le');
  else if (buffer.subarray(0, 4096).includes(0)) throw bad('This file type is not supported. Use .pdf, .xlsx, .docx, .csv, .txt or .md.');
  else text = buffer.toString('utf8');
  text = text.replace(/^﻿/, '');
  const isCsv = ext === 'csv' || ext === 'tsv';
  if (ext === 'tsv') text = text.replace(/\t/g, ',');
  return [{ title: base, text: isCsv ? text : clean(text), format: isCsv ? 'csv' : 'text' }];
}