'use strict';

/**
 * config/signing-keys.js — PUBLIC keys the app trusts (engine/signed-feed.js).
 *
 * Only public keys belong here. The matching private keys must never be in
 * this repository (or in OneDrive): keep them in a password manager / secrets
 * store and give them only to the system that signs:
 *
 *   whitelist  → backend env WHITELIST_SIGNING_KEY (PEM) + WHITELIST_SIGNING_KEY_ID
 *   release    → env AISHIELD_RELEASE_SIGNING_KEY_FILE when running `npm run release`
 *
 * Create a key pair:   node scripts/generate-signing-key.js whitelist-2026-1
 * then paste the printed public key below under its key id.
 *
 * Fail-closed: while a list is empty, the app accepts NO data of that kind
 * (no cloud whitelist entries, no update offers). Add a new key next to the old
 * one to rotate; remove the old one once nothing is signed with it anymore.
 */

module.exports = Object.freeze({
  /** keyId → base64 DER (SPKI) Ed25519 public key */
  whitelist: Object.freeze({
    // 'whitelist-2026-1': 'MCowBQYDK2VwAyEA...',
  }),
  release: Object.freeze({
    // 'release-2026-1': 'MCowBQYDK2VwAyEA...',
  }),
});
