/**
 * backend/auth.js — bearer-token check against API_KEY (constant-time).
 *
 * NOTE: every installed client carries the same API_KEY, so it only keeps out
 * casual traffic; it is not a secret. Integrity comes from the signed
 * whitelist feed (feed-signer.js); abuse is limited by rate-limit.js.
 * Per-device tokens are planned (docs/ROADMAP.md, Phase 2).
 */

'use strict';

const crypto = require('crypto');

/** @returns {boolean} */
function isAuthorized(req) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const expected = process.env.API_KEY || '';
  if (!token || !expected) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { isAuthorized };
