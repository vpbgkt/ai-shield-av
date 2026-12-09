'use strict';

/**
 * engine/signed-feed.js — Ed25519-signed JSON envelopes.
 *
 * Used for data the app downloads and must be able to trust even if the server
 * or the network is compromised:
 *   - the cloud whitelist (type 'whitelist', signed by the backend)
 *   - release information for the update check (type 'release', signed at release time)
 *
 * Envelope (what goes over the wire):
 *   {
 *     "format":    "aishield-signed/1",
 *     "keyId":     "whitelist-2026-1",
 *     "payload":   "<base64 of the UTF-8 JSON payload>",
 *     "signature": "<base64 Ed25519 signature over the decoded payload bytes>"
 *   }
 * Payload: { "type": "...", "issuedAt": "<ISO time>", ...data }
 *
 * Public keys are base64 DER (SPKI); private keys are PEM (PKCS#8).
 * Generate a key pair with: node scripts/generate-signing-key.js <name>
 */

const crypto = require('crypto');

const FORMAT = 'aishield-signed/1';

/**
 * Sign a payload object.
 *
 * @param {object} payload           must include `type`; `issuedAt` is added when missing
 * @param {string} privateKeyPem     Ed25519 private key (PKCS#8 PEM)
 * @param {string} keyId             identifies which public key verifies it
 * @returns {{ format: string, keyId: string, payload: string, signature: string }}
 */
function signEnvelope(payload, privateKeyPem, keyId) {
  if (!payload || typeof payload.type !== 'string') throw new Error('payload.type is required');
  const body = Buffer.from(JSON.stringify({ issuedAt: new Date().toISOString(), ...payload }), 'utf8');
  const key = crypto.createPrivateKey(privateKeyPem);
  const signature = crypto.sign(null, body, key);
  return { format: FORMAT, keyId, payload: body.toString('base64'), signature: signature.toString('base64') };
}

/**
 * Verify an envelope and return its payload.
 *
 * @param {object} envelope
 * @param {Record<string, string>} trustedKeys  keyId → base64 DER (SPKI) public key
 * @param {object} [opts]
 * @param {string} [opts.type]       required payload.type
 * @returns {object} the verified payload
 * @throws {Error} on any format, key or signature problem (never returns unverified data)
 */
function verifyEnvelope(envelope, trustedKeys, opts = {}) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    throw new Error('Not a signed envelope (unsigned data is rejected)');
  }
  if (envelope.format !== FORMAT) throw new Error(`Unsupported envelope format: ${envelope.format}`);
  const { keyId, payload, signature } = envelope;
  if (typeof keyId !== 'string' || typeof payload !== 'string' || typeof signature !== 'string') {
    throw new Error('Malformed envelope');
  }

  const keys = trustedKeys || {};
  if (!Object.prototype.hasOwnProperty.call(keys, keyId) || !keys[keyId]) {
    throw new Error(`Untrusted signing key: ${keyId}`);
  }

  const publicKey = crypto.createPublicKey({ key: Buffer.from(keys[keyId], 'base64'), format: 'der', type: 'spki' });
  if (publicKey.asymmetricKeyType !== 'ed25519') throw new Error(`Key ${keyId} is not an Ed25519 key`);

  const body = Buffer.from(payload, 'base64');
  const ok = crypto.verify(null, body, publicKey, Buffer.from(signature, 'base64'));
  if (!ok) throw new Error('Signature verification failed');

  let data;
  try {
    data = JSON.parse(body.toString('utf8'));
  } catch (_) {
    throw new Error('Signed payload is not valid JSON');
  }
  if (!data || typeof data !== 'object') throw new Error('Signed payload is not an object');
  if (opts.type && data.type !== opts.type) throw new Error(`Expected a "${opts.type}" payload, got "${data.type}"`);
  if (typeof data.issuedAt !== 'string' || Number.isNaN(Date.parse(data.issuedAt))) {
    throw new Error('Signed payload has no valid issuedAt');
  }
  return data;
}

/**
 * Create a new Ed25519 key pair.
 * @returns {{ publicKey: string, privateKeyPem: string }} base64 DER public key + PEM private key
 */
function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }),
  };
}

module.exports = { signEnvelope, verifyEnvelope, generateKeyPair, FORMAT };
