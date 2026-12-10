'use strict';

/**
 * engine/signature-db.js — the ClamAV signature database on disk.
 *
 * Location: <resources>/clamav (Program Files when installed; assets/clamav in a
 * dev checkout). It is updated in place by freshclam (engine/updater.js):
 *   - Program Files is writable only by Administrators/SYSTEM. AI Shield runs
 *     elevated and its service runs as SYSTEM, so both can update it, while
 *     ordinary-user malware cannot drop files into it. ClamAV loads every
 *     database file in this folder (including allow-lists), so it must not be
 *     moved to a user-writable place such as %ProgramData% without locked ACLs.
 *   - freshclam stores incremental updates as <name>.cld and removes the .cvd,
 *     so a database counts as present in either format.
 *
 * Every .cvd/.cld starts with a 512-byte header:
 *   ClamAV-VDB:<build time>:<version>:<signatures>:<functionality level>:...
 */

const fs = require('fs');
const path = require('path');

const DATABASES = Object.freeze(['main', 'daily', 'bytecode']);
const REQUIRED = Object.freeze(['main', 'daily']);

/** Folder holding the ClamAV executables and signature database. */
function databaseDir() {
  const resourcesPath = process.resourcesPath || path.join(__dirname, '..', 'assets');
  return path.join(resourcesPath, 'clamav');
}

/**
 * Parse a .cvd/.cld header.
 * @returns {{ version: number, signatures: number, builtAt: string } | null}
 */
function readHeader(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(512);
    const n = fs.readSync(fd, buf, 0, 512, 0);
    const text = buf.subarray(0, n).toString('latin1');
    if (!text.startsWith('ClamAV-VDB:')) return null;
    const f = text.split(':');
    const version = parseInt(f[2], 10);
    if (!Number.isFinite(version)) return null;
    return { version, signatures: parseInt(f[3], 10) || 0, builtAt: (f[1] || '').trim() };
  } catch (_) {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/**
 * The current file for a database (.cld or .cvd; the newer if both exist).
 * @returns {{ file: string, version: number, signatures: number, builtAt: string, size: number } | null}
 */
function findDatabase(name, dir = databaseDir()) {
  let best = null;
  for (const ext of ['.cld', '.cvd']) {
    const file = path.join(dir, name + ext);
    let size = 0;
    try { size = fs.statSync(file).size; } catch (_) { continue; }
    if (size === 0) continue;
    const h = readHeader(file);
    if (!h) continue;
    if (!best || h.version > best.version) best = { file, size, ...h };
  }
  return best;
}

/**
 * Are the required databases present and readable?
 * @returns {{ ok: boolean, detail: string, main: object|null, daily: object|null, bytecode: object|null, dir: string }}
 */
function status(dir = databaseDir()) {
  const s = { dir };
  for (const name of DATABASES) s[name] = findDatabase(name, dir);
  const missing = REQUIRED.filter((n) => !s[n]);
  s.ok = missing.length === 0;
  s.detail = s.ok
    ? `main ${s.main.version}, daily ${s.daily.version}${s.bytecode ? `, bytecode ${s.bytecode.version}` : ''}`
    : `Missing or unreadable virus definitions (${missing.map((n) => `${n}.cvd/.cld`).join(', ')}) in ${dir}`;
  return s;
}

/**
 * Remove the older file when a database exists as both .cvd and .cld.
 *
 * Happens after an app update: the installer copies the bundled (build-day)
 * main/daily.cvd next to the newer .cld freshclam left behind. Keeping both
 * risks ClamAV loading the same signatures twice, or the stale copy.
 *
 * @returns {string[]} files removed
 */
function removeDuplicates(dir = databaseDir()) {
  const removed = [];
  for (const name of DATABASES) {
    const files = ['.cld', '.cvd']
      .map((ext) => path.join(dir, name + ext))
      .filter((f) => fs.existsSync(f))
      .map((f) => ({ f, h: readHeader(f) }));
    if (files.length < 2) continue;
    // keep the newest readable one; an unreadable file always loses
    files.sort((a, b) => (b.h ? b.h.version : -1) - (a.h ? a.h.version : -1));
    for (const { f } of files.slice(1)) {
      try {
        fs.unlinkSync(f);
        removed.push(f);
      } catch (err) {
        console.error(`[signature-db] could not remove stale ${f}: ${err.message}`);
      }
    }
  }
  return removed;
}

/**
 * Write freshclam.conf next to the database (freshclam refuses to run without one).
 * Must not contain the word "Example" (freshclam treats that as an unedited sample).
 *
 * @returns {string} config path
 */
function writeFreshclamConfig(dir = databaseDir()) {
  const conf = [
    '# Written by AI Shield AV (engine/signature-db.js); regenerated before every update.',
    `DatabaseDirectory ${dir}`,
    'DatabaseMirror database.clamav.net',
    `UpdateLogFile ${path.join(dir, 'freshclam.log')}`,
    'LogFileMaxSize 2M',
    'LogTime yes',
    'Bytecode yes',
    'ConnectTimeout 30',
    'ReceiveTimeout 300',
    '',
  ].join('\r\n');
  const file = path.join(dir, 'freshclam.conf');
  fs.writeFileSync(file, conf, 'utf8');
  return file;
}

module.exports = { DATABASES, databaseDir, readHeader, findDatabase, status, removeDuplicates, writeFreshclamConfig };
