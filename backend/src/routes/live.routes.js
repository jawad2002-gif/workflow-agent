import { Router } from 'express';
import { subscribe } from '../live/bus.js';

// Server-Sent Events: the browser opens this once and keeps it open.
// (Sent with the normal Authorization header, so the sign-in check applies as everywhere else.)
const router = Router();
const MAX_PER_USER = 5;
const byUser = new Map();

router.get('/', (req, res) => {
  const set = byUser.get(req.user.id) ?? new Set();
  byUser.set(req.user.id, set);
  if (set.size >= MAX_PER_USER) {
    const oldest = set.values().next().value;
    oldest.end();
    set.delete(oldest);
  }
  set.add(res);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\nevent: hello\ndata: {}\n\n');

  const off = subscribe((event) => res.write(`event: change\ndata: ${JSON.stringify(event)}\n\n`));
  const beat = setInterval(() => res.write(': ping\n\n'), 20_000);
  const close = () => {
    clearInterval(beat);
    off();
    set.delete(res);
    if (set.size === 0) byUser.delete(req.user.id);
  };
  req.on('close', close);
  res.on('error', close);
});

export default router;