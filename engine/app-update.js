'use strict';

/**
 * engine/app-update.js — find, download and verify a newer AI Shield release.
 *
 * Trust model: nothing from the network is trusted until verified.
 *   1. List releases (config/update.js) and fetch each release's signed
 *      `release-<version>.json` envelope.
 *   2. Verify it with the RELEASE public keys (config/signing-keys.js). The
 *      signed payload says which version it is and the installer's SHA-256.
 *   3. Download the installer over HTTPS and compare its SHA-256 with the
 *      signed value before it is ever run.
 * So a compromised GitHub account or network can at most withhold updates; it
 * cannot make the app run a different installer.
 *
 * Channels: a beta build is offered betas and stable releases; a stable build
 * only stable releases. Only versions newer than the running one are offered.
 */

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const { URL } = require('url');

const { verifyEnvelope } = require('./signed-feed');
const semver = require('./semver');

const HASH_RE = /^[0-9a-f]{64}$/;
const USER_AGENT = 'AI-Shield-AV-Updater';

// ─── HTTPS helpers (default network implementation) ──────────────────────────

/**
 * GET an HTTPS URL, following up to 5 redirects (HTTPS only), and resolve with
 * the response stream.
 *
 * @param {string} url
 * @param {object} [headers]
 * @returns {Promise<import('http').IncomingMessage>}
 */
function httpsGetStream(url, headers = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (_) { return reject(new Error(`Invalid URL: ${url}`)); }
    if (u.protocol !== 'https:') return reject(new Error(`Refusing non-HTTPS URL: ${url}`));

    const req = https.get(u, { headers: { 'User-Agent': USER_AGENT, ...headers } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error('Too many redirects'));
        const next = new URL(res.headers.location, u).toString();
        return resolve(httpsGetStream(next, headers, redirects - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} for ${u.host}${u.pathname}`));
      }
      return resolve(res);
    });
    req.on('error', (err) => reject(new Error(`Network error: ${err.message}`)));
    req.setTimeout(30_000, () => req.destroy(new Error('Request timed out after 30s')));
  });
}

/** GET JSON over HTTPS (max 2 MB). */
async function httpsGetJson(url) {
  const res = await httpsGetStream(url, { Accept: 'application/json' });
  let body = '';
  res.setEncoding('utf8');
  for await (const chunk of res) {
    body += chunk;
    if (body.length > 2 * 1024 * 1024) throw new Error('Response too large');
  }
  return JSON.parse(body);
}

// ─── Manifest validation ─────────────────────────────────────────────────────

/**
 * Validate a verified release payload.
 * @returns {{ version: string, installer: { name: string, url: string, sha256: string, size: number }, notesUrl: string, issuedAt: string }}
 */
function validateRelease(p) {
  if (!semver.isValid(p.version)) throw new Error(`Invalid version in release manifest: ${p.version}`);
  const inst = p.installer || {};
  if (typeof inst.url !== 'string' || !inst.url.startsWith('https://')) throw new Error('Release installer URL must be HTTPS');
  if (typeof inst.sha256 !== 'string' || !HASH_RE.test(inst.sha256)) throw new Error('Release installer has no valid sha256');
  if (!Number.isSafeInteger(inst.size) || inst.size <= 0) throw new Error('Release installer has no valid size');
  const name = typeof inst.name === 'string' && /^[\w.-]+\.exe$/.test(inst.name) ? inst.name : `AIShieldAV-Setup-${p.version}.exe`;
  return {
    version: p.version,
    installer: { name, url: inst.url, sha256: inst.sha256, size: inst.size },
    notesUrl: typeof p.notesUrl === 'string' && p.notesUrl.startsWith('https://') ? p.notesUrl : '',
    issuedAt: p.issuedAt,
  };
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * @param {object} opts
 * @param {string} opts.currentVersion
 * @param {Record<string,string>} opts.trustedKeys    release public keys
 * @param {object} opts.config                         config/update.js
 * @param {(url: string) => Promise<any>} [opts.getJson]  network (tests inject)
 * @returns {Promise<{ available: boolean, currentVersion: string, latest?: object, checkedAt: string, skipped: string[] }>}
 */
async function checkForUpdate({ currentVersion, trustedKeys, config, getJson = httpsGetJson }) {
  const checkedAt = new Date().toISOString();
  const skipped = [];
  if (!trustedKeys || Object.keys(trustedKeys).length === 0) {
    // Fail closed: without a release key nothing can be verified.
    return { available: false, currentVersion, checkedAt, skipped: ['no release signing key configured'] };
  }
  const allowBeta = semver.isPrerelease(currentVersion);

  const releases = await getJson(config.releasesUrl);
  if (!Array.isArray(releases)) throw new Error('Unexpected releases listing');

  let best = null;
  for (const rel of releases.slice(0, 20)) {
    if (!rel || rel.draft) continue;
    const asset = (rel.assets || []).find((a) => a && config.manifestPattern.test(a.name || ''));
    if (!asset || typeof asset.browser_download_url !== 'string') continue;
    try {
      const payload = verifyEnvelope(await getJson(asset.browser_download_url), trustedKeys, { type: 'release' });
      const release = validateRelease(payload);
      if (semver.isPrerelease(release.version) && !allowBeta) continue;
      if (semver.compare(release.version, currentVersion) <= 0) continue;
      if (!best || semver.compare(release.version, best.version) > 0) best = release;
    } catch (err) {
      skipped.push(`${rel.tag_name || asset.name}: ${err.message}`);
    }
  }

  return best
    ? { available: true, currentVersion, latest: best, checkedAt, skipped }
    : { available: false, currentVersion, checkedAt, skipped };
}

/**
 * Download the installer of a verified release and check its SHA-256.
 *
 * @param {object} latest            `latest` from checkForUpdate()
 * @param {string} destDir           folder to save into
 * @param {object} [opts]
 * @param {(url: string) => Promise<NodeJS.ReadableStream>} [opts.getStream]  network (tests inject)
 * @param {(p: { received: number, total: number }) => void} [opts.onProgress]
 * @param {number} [opts.maxBytes]
 * @returns {Promise<string>} path of the verified installer
 */
async function downloadUpdate(latest, destDir, opts = {}) {
  const { getStream = (url) => httpsGetStream(url), onProgress, maxBytes = 1024 * 1024 * 1024 } = opts;
  const { installer } = latest;
  fs.mkdirSync(destDir, { recursive: true });
  const finalPath = path.join(destDir, installer.name);
  const partPath = `${finalPath}.part`;
  try { fs.unlinkSync(partPath); } catch (_) { /* none */ }

  const hash = crypto.createHash('sha256');
  let received = 0;
  // Synchronous handle: nothing stays pending if the download fails, so the
  // partial file is reliably removed (an async write stream can still be
  // opening the file after we have deleted it).
  let fd = fs.openSync(partPath, 'wx');
  try {
    const stream = await getStream(installer.url);
    for await (const chunk of stream) {
      received += chunk.length;
      if (received > Math.min(maxBytes, installer.size)) throw new Error('Download is larger than the signed size');
      hash.update(chunk);
      fs.writeSync(fd, chunk);
      if (onProgress) onProgress({ received, total: installer.size });
    }
    fs.closeSync(fd);
    fd = null;
  } catch (err) {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } }
    try { fs.unlinkSync(partPath); } catch (_) { /* ignore */ }
    throw err;
  }

  const digest = hash.digest('hex');
  if (received !== installer.size || digest !== installer.sha256) {
    try { fs.unlinkSync(partPath); } catch (_) { /* ignore */ }
    throw new Error('Downloaded installer does not match the signed release (size or SHA-256). Not installing it.');
  }
  try { fs.unlinkSync(finalPath); } catch (_) { /* none */ }
  fs.renameSync(partPath, finalPath);
  return finalPath;
}

/**
 * Re-check a downloaded file right before running it (it sat on disk meanwhile).
 * Streams the file: installers are hundreds of MB.
 * @returns {Promise<boolean>}
 */
async function verifyDownloadedFile(filePath, latest) {
  try {
    if (fs.statSync(filePath).size !== latest.installer.size) return false;
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
    return hash.digest('hex') === latest.installer.sha256;
  } catch (_) {
    return false;
  }
}

module.exports = { checkForUpdate, downloadUpdate, verifyDownloadedFile, validateRelease, httpsGetJson, httpsGetStream };
