import express, { Router } from 'express';
import { AppError } from '../utils/AppError.js';
import { extractText, MAX_UPLOAD_BYTES } from '../memory/extract.js';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requirePermission } from '../middleware/auth.js';
import {
  MAX_DOC_CHARS, listDocs, getDoc, addDoc, deleteDoc, searchKnowledge,
  listMemories, addNote, deleteMemory, searchMemories,
} from '../services/knowledge.service.js';

const router = Router();
const idParam = z.object({ id: z.string().uuid() });
const manage = requirePermission('knowledge.manage');
const searchBody = z.object({ q: z.string().trim().min(2).max(300), limit: z.number().int().min(1).max(10).default(5) }).strict();

router.get('/docs', asyncHandler(async (_req, res) => res.json({ data: await listDocs() })));

router.get('/docs/:id', asyncHandler(async (req, res) => {
  res.json({ data: await getDoc(idParam.parse(req.params).id) });
}));

router.post('/docs', manage, asyncHandler(async (req, res) => {
  const body = z.object({
    title: z.string().trim().min(1).max(120),
    text: z.string().min(1).max(MAX_DOC_CHARS),
    format: z.enum(['text', 'csv']).default('text'),
    source: z.string().trim().max(200).optional(),
  }).strict().parse(req.body);
  res.status(201).json({ data: await addDoc(body, req.user) });
}));

// Upload a file (PDF, Excel, Word, CSV, text). The file itself is the request body; its name is in ?name=.
router.post('/upload', manage, express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }), asyncHandler(async (req, res) => {
  const q = z.object({ name: z.string().trim().min(1).max(200), title: z.string().trim().min(1).max(120).optional() }).parse(req.query);
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new AppError('Send the file as the request body', 400, 'NO_FILE');
  const parts = extractText({ name: q.name, buffer: req.body });
  for (const p of parts) {
    if (p.text.length > MAX_DOC_CHARS) throw new AppError(`"${p.title}" has too much text (${p.text.length.toLocaleString('en')} characters; the limit is ${MAX_DOC_CHARS.toLocaleString('en')}). Split it into smaller files.`, 400, 'TOO_LONG');
  }
  const docs = [];
  for (const p of parts) {
    docs.push(await addDoc({ title: parts.length === 1 && q.title ? q.title : p.title, text: p.text, format: p.format, source: q.name }, req.user));
  }
  res.status(201).json({ data: { docs, pieces: docs.reduce((n, d) => n + d.pieces, 0) } });
}));

router.delete('/docs/:id', manage, asyncHandler(async (req, res) => {
  res.json({ data: await deleteDoc(idParam.parse(req.params).id, req.user) });
}));

router.post('/search', asyncHandler(async (req, res) => {
  const { q, limit } = searchBody.parse(req.body);
  res.json({ data: await searchKnowledge(q, limit) });
}));

router.get('/memory', asyncHandler(async (req, res) => {
  const { kind } = z.object({ kind: z.enum(['note', 'run_summary']).optional() }).parse(req.query);
  res.json({ data: await listMemories({ kind }) });
}));

router.post('/memory', manage, asyncHandler(async (req, res) => {
  const { text } = z.object({ text: z.string().trim().min(1).max(2000) }).strict().parse(req.body);
  res.status(201).json({ data: await addNote(text, req.user) });
}));

router.delete('/memory/:id', manage, asyncHandler(async (req, res) => {
  res.json({ data: await deleteMemory(idParam.parse(req.params).id, req.user) });
}));

router.post('/memory/search', asyncHandler(async (req, res) => {
  const { q, limit } = searchBody.parse(req.body);
  res.json({ data: await searchMemories(q, limit) });
}));

export default router;