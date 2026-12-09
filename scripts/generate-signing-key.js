/**
 * scripts/generate-signing-key.js — create an Ed25519 signing key pair.
 *
 *   node scripts/generate-signing-key.js <keyId> [--out <file.pem>]
 *
 * Prints the PUBLIC key to paste into config/signing-keys.js under <keyId>.
 * The PRIVATE key is written to --out (default: <keyId>.pem in your home
 * folder, NOT the repository). Store it in a password manager or secrets store
 * and delete the file afterwards; anyone with it can sign whitelists or updates
 * that every AI Shield installation will trust.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateKeyPair } = require('../engine/signed-feed');

const args = process.argv.slice(2);
const keyId = args.find((a) => !a.startsWith('--'));
if (!keyId || !/^[a-z0-9][a-z0-9._-]{2,63}$/i.test(keyId)) {
  console.error('Usage: node scripts/generate-signing-key.js <keyId> [--out <file.pem>]');
  console.error('  keyId example: whitelist-2026-1 or release-2026-1');
  process.exit(2);
}
const outIdx = args.indexOf('--out');
const outFile = path.resolve(outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : path.join(os.homedir(), `${keyId}.pem`));

const repoRoot = path.resolve(__dirname, '..');
if (outFile.toLowerCase().startsWith(repoRoot.toLowerCase() + path.sep)) {
  console.error('Refusing to write a private key inside the repository. Use --out with a path outside it.');
  process.exit(1);
}
if (fs.existsSync(outFile)) {
  console.error(`${outFile} already exists; not overwriting a key.`);
  process.exit(1);
}

const { publicKey, privateKeyPem } = generateKeyPair();
fs.writeFileSync(outFile, privateKeyPem, { mode: 0o600, flag: 'wx' });

console.log(`Private key written to: ${outFile}`);
console.log('  Keep it secret: move it into a password manager / secrets store, then delete the file.');
console.log('');
console.log(`Public key for config/signing-keys.js:`);
console.log(`  '${keyId}': '${publicKey}',`);
