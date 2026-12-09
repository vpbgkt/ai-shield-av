/**
 * backend/feed-signer.js — sign responses the app must be able to trust.
 *
 * Same envelope as the app's engine/signed-feed.js (kept separate because the
 * backend is deployed on its own):
 *   { format: 'aishield-signed/1', keyId, payload: base64(JSON), signature: base64(Ed25519) }
 *
 * Configuration (environment):
 *   WHITELIST_SIGNING_KEY     Ed25519 private key, PEM (PKCS#8). Newlines may be written as \n.
 *   WHITELIST_SIGNING_KEY_ID  key id the app knows, e.g. whitelist-2026-1 (config/signing-keys.js)
 *
 * Create a key pair in the app repo: node scripts/generate-signing-key.js whitelist-2026-1
 */

'use strict';

const crypto = require('crypto');

const FORMAT = 'aishield-signed/1';

/** @returns {{ key: crypto.KeyObject, keyId: string } | null} null when not configured */
function loadWhitelistKey() {
  const pem = (process.env.WHITELIST_SIGNING_KEY || '').replace(/\\n/g, '\n').trim();
  const keyId = (process.env.WHITELIST_SIGNING_KEY_ID || '').trim();
  if (!pem || !keyId) return null;
  const key = crypto.createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('WHITELIST_SIGNING_KEY is not an Ed25519 key');
  return { key, keyId };
}

/**
 * @param {object} payload  must include `type`
 * @param {{ key: crypto.KeyObject, keyId: string }} signer
 */
function signEnvelope(payload, signer) {
  const body = Buffer.from(JSON.stringify({ issuedAt: new Date().toISOString(), ...payload }), 'utf8');
  return {
    format: FORMAT,
    keyId: signer.keyId,
    payload: body.toString('base64'),
    signature: crypto.sign(null, body, signer.key).toString('base64'),
  };
}

module.exports = { loadWhitelistKey, signEnvelope, FORMAT };
