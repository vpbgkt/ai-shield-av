/**
 * backend/rate-limit.js — small fixed-window rate limiter (per client IP).
 *
 *   app.use('/submissions', rateLimit({ windowMs: 60_000, max: 10 }))
 *
 * In memory, so limits are per server instance; enough for one Railway
 * instance. Behind a proxy, set `app.set('trust proxy', 1)` so req.ip is the
 * real client address. Responds 429 with a Retry-After header when exceeded.
 */

'use strict';

/**
 * @param {object} opts
 * @param {number} opts.windowMs   window length in ms
 * @param {number} opts.max        requests allowed per window per IP
 * @param {() => number} [opts.now]  clock (tests)
 */
function rateLimit({ windowMs, max, now = Date.now }) {
  const hits = new Map(); // ip -> { count, resetAt }

  // Drop expired windows so the map cannot grow without bound.
  const sweep = setInterval(() => {
    const t = now();
    for (const [ip, w] of hits) if (w.resetAt <= t) hits.delete(ip);
  }, windowMs);
  if (sweep.unref) sweep.unref();

  return function rateLimitMiddleware(req, res, next) {
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    const t = now();
    let w = hits.get(ip);
    if (!w || w.resetAt <= t) {
      w = { count: 0, resetAt: t + windowMs };
      hits.set(ip, w);
    }
    w.count += 1;
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - w.count)));
    if (w.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((w.resetAt - t) / 1000)));
      return res.status(429).json({ error: 'Too many requests' });
    }
    return next();
  };
}

module.exports = { rateLimit };
