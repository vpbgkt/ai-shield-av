'use strict';

/**
 * whitelist/checker.js
 *
 * Pre-scan whitelist gate: check if a file is whitelisted before invoking ClamAV.
 *
 * Exported function:
 *   isWhitelisted(filePath) → Promise<boolean>
 *
 * Returns true if the file's SHA-256 hash exists in the whitelist database.
 * Returns false on any file-read errors (ENOENT, EACCES, etc.) to allow the
 * scan to proceed — we never block a scan due to whitelist check failures.
 */

const { hashFile } = require('./hasher');
const { entryExists, getEntry } = require('./db');

/**
 * Check whether a file is whitelisted.
 *
 * @param {string} filePath - Absolute or relative path to the file
 * @returns {Promise<boolean>} Resolves to true if hash exists in whitelist, false otherwise
 */
async function isWhitelisted(filePath) {
  try {
    const hash = await hashFile(filePath);
    return entryExists(hash);
  } catch (err) {
    // File-read errors (ENOENT, EACCES, etc.) should not block the scan
    // Return false to allow the scan to proceed normally
    return false;
  }
}

/**
 * Look up a file's whitelist entry.
 *
 * Used AFTER a detection (engine/detection-handler.js) so the policy can tell
 * who trusted the file. Never throws: unreadable files have no entry.
 *
 * @param {string} filePath
 * @returns {Promise<{ hash: string|null, entry: object|null }>}
 */
async function getWhitelistEntry(filePath) {
  let hash = null;
  try {
    hash = await hashFile(filePath);
    return { hash, entry: getEntry(hash) };
  } catch (_) {
    return { hash, entry: null };
  }
}

module.exports = { isWhitelisted, getWhitelistEntry };
