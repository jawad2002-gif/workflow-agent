import { useEffect, useRef, useState } from 'react';
import { getToken } from './api.js';

// Live updates. One connection to /api/live is shared by the whole app. The server announces "something changed"
// (ids only); screens react by asking the API again. If the connection drops it reconnects by itself,
// and the screens keep their normal refresh as a safety net.
const subs = new Set();
const statusSubs = new Set();
let status = 'off';
let ctrl = null;
let timer = 0;
let retry = 0;

const setStatus = (s) => { status = s; statusSubs.forEach((f) => f(s)); };

async function connect() {
  const token = getToken();
  if (!token || subs.size === 0) return;
  ctrl = new AbortController();
  try {
    const res = await fetch('/api/live', { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error('live unavailable');
    retry = 0;
    setStatus('on');
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (ev === 'change' && data) {
          try { const msg = JSON.parse(data); subs.forEach((f) => f(msg)); } catch { /* ignore a broken message */ }
        }
      }
    }
  } catch {
    /* dropped or aborted: handled below */
  }
  setStatus('off');
  if (subs.size > 0 && !ctrl?.signal.aborted) {
    retry = Math.min(retry + 1, 5);
    timer = setTimeout(connect, 1000 * 2 ** retry);
  }
}

function subscribe(fn) {
  subs.add(fn);
  if (subs.size === 1) { clearTimeout(timer); retry = 0; connect(); }
  return () => {
    subs.delete(fn);
    if (subs.size === 0) { clearTimeout(timer); ctrl?.abort(); setStatus('off'); }
  };
}

/** Calls handler() shortly after matching changes arrive (batched, so a burst causes one refresh). */
export function useLive(handler, { filter, delay = 300 } = {}) {
  const h = useRef(handler);
  const f = useRef(filter);
  h.current = handler;
  f.current = filter;
  useEffect(() => {
    let t = 0;
    const off = subscribe((msg) => {
      if (f.current && !f.current(msg)) return;
      clearTimeout(t);
      t = setTimeout(() => h.current(msg), delay);
    });
    return () => { clearTimeout(t); off(); };
  }, [delay]);
}

export function useLiveStatus() {
  const [s, setS] = useState(status);
  useEffect(() => { statusSubs.add(setS); setS(status); return () => statusSubs.delete(setS); }, []);
  return s;
}