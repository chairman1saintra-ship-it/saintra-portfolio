// حدّ بسيط لعدد الطلبات لكل زائر خلال نافذة زمنية (في الذاكرة).
export function rateLimiter({ max, windowMs }) {
  const hits = new Map();
  const timer = setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset <= now) hits.delete(k); }, windowMs);
  timer.unref?.();
  return key => {
    const now = Date.now(); let h = hits.get(key);
    if (!h || h.reset <= now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
    h.n++;
    return { ok: h.n <= max, retryAfter: Math.ceil((h.reset - now) / 1000) };
  };
}
