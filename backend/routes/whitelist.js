/**
 * backend/routes/whitelist.js
 *
 * GET /whitelist — returns all verified entries from cloud_whitelist.
 *
 * Auth:    Authorization: Bearer <API_KEY> header required.
 *          Validates against process.env.API_KEY (constant-time comparison).
 *          Returns 401 if header is missing or the key does not match.
 *
 * Query:   SELECT hash, name, vendor
 *          FROM cloud_whitelist
 *          WHERE status = 'verified'
 *          ORDER BY name
 *
 * Success: 200 — signed envelope (feed-signer.js) whose payload is
 *          { type: 'whitelist', issuedAt, entries: [{ hash, name, vendor }] }.
 *          The app verifies the signature and rejects unsigned or older feeds.
 * Not configured: 503 — { error: 'signing_not_configured' } (fail closed: an
 *          unsigned list would be rejected by every client anyway)
 * DB error: 500 — { error: 'Database error' }
 *
 * Requirements: 24.1, 24.2, 25.1
 */

'use strict';

const { Router } = require('express');
const { pool }   = require('../db');
const { isAuthorized } = require('../auth');
const { loadWhitelistKey, signEnvelope } = require('../feed-signer');

const router = Router();

// ---------------------------------------------------------------------------
// GET /whitelist
// ---------------------------------------------------------------------------

router.get('/', async (req, res) => {
  if (!isAuthorized(req)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  let signer;
  try {
    signer = loadWhitelistKey();
  } catch (err) {
    console.error('[whitelist] Invalid WHITELIST_SIGNING_KEY:', err.message);
    signer = null;
  }
  if (!signer) {
    return res.status(503).json({ error: 'signing_not_configured' });
  }

  // --- Database query ---
  const sql = `
    SELECT hash, name, vendor
    FROM cloud_whitelist
    WHERE status = $1
    ORDER BY name
  `;

  try {
    const result = await pool.query(sql, ['verified']);
    const entries = result.rows.map((r) => ({ hash: r.hash, name: r.name, vendor: r.vendor || '' }));
    return res.status(200).json(signEnvelope({ type: 'whitelist', entries }, signer));
  } catch (err) {
    console.error('[whitelist] Database error on GET /whitelist:', err);
    return res.status(500).json({ error: 'Database error' });
  }
});

module.exports = router;
