// Live updates: a tiny in-memory "announcement board". Code calls publish(); every open browser
// connection (see routes/live.routes.js) receives the announcement. Announcements carry only ids and
// types, never data: the browser then asks the normal API (which checks permissions) for the details.
// This works for one server process. To run several servers, replace this file with Redis pub/sub.
const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function publish(event) {
  const message = { ...event, at: Date.now() };
  for (const fn of listeners) {
    try { fn(message); } catch { /* one broken connection must not stop the others */ }
  }
}

export const listenerCount = () => listeners.size;