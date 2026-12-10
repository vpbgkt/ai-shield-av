'use strict';

/**
 * engine/updater.js — keep the ClamAV virus signatures current (freshclam).
 *
 *   updateDefinitions({ onProgress })  run freshclam once
 *   startAutoUpdate({ onResult })      1 minute after start, then every 4 hours
 *   stopAutoUpdate()
 *
 * The database lives next to the ClamAV executables (engine/signature-db.js)
 * and is updated in place. freshclam verifies ClamAV's digital signatures on
 * everything it downloads; we refuse to start a freshclam.exe that fails the
 * integrity check (engine/binary-integrity.js). After an update the warm clamd
 * daemon is told to RELOAD so new signatures apply at once.
 */

const { spawn } = require('child_process');
const path = require('path');

const signatureDb = require('./signature-db');

const AUTO_FIRST_DELAY_MS = 60 * 1000;
const AUTO_INTERVAL_MS = 4 * 60 * 60 * 1000;

/** @returns {string} Absolute path to freshclam.exe */
function resolveFreshclamPath() {
  return path.join(signatureDb.databaseDir(), 'freshclam.exe');
}

/** @returns {string} Folder holding the signature database */
function resolveDefinitionsPath() {
  return signatureDb.databaseDir();
}

/** True when the required databases (main, daily) are present and readable. */
function verifyDefinitions() {
  return signatureDb.status().ok;
}

const UNITS = { B: 1, KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, KB: 1000, MB: 1000 ** 2, GB: 1000 ** 3 };

/**
 * Turn one line of freshclam output into a progress update (or null).
 * freshclam 1.x prints e.g.
 *   "Time:    0.2s, ETA:  2m 26s [====      ]   24.02KiB/22.36MiB"
 *   "Testing database: '...daily.cvd' ..."
 *   "daily.cvd updated (version: 28206, sigs: 355835, ...)"
 *   "main.cvd database is up-to-date (version: 63, ...)"
 *
 * @returns {{ status: string, percent: number } | null}
 */
function parseProgressLine(line) {
  const text = String(line || '').trim();
  if (!text) return null;

  const dl = /([\d.]+)\s*([KMG]?i?B)\s*\/\s*([\d.]+)\s*([KMG]?i?B)\s*$/i.exec(text);
  if (/^Time:/i.test(text) && dl) {
    const got = parseFloat(dl[1]) * (UNITS[dl[2].toUpperCase()] || 1);
    const total = parseFloat(dl[3]) * (UNITS[dl[4].toUpperCase()] || 1);
    const percent = total > 0 ? Math.min(99, Math.floor((got / total) * 100)) : 0;
    return { status: `Downloading signatures (${dl[3]}${dl[4]})`, percent };
  }
  if (/Downloading database patch/i.test(text)) return { status: 'Downloading signature updates', percent: 5 };
  if (/^Testing database/i.test(text)) return { status: 'Verifying definitions...', percent: 95 };
  const updated = /(\w+)\.c[lv]d updated \(version: (\d+)/i.exec(text);
  if (updated) return { status: `${updated[1]} updated to version ${updated[2]}`, percent: 100 };
  if (/up.?to.?date/i.test(text)) return { status: 'Definitions already up to date', percent: 100 };
  return null;
}

let _running = null; // one freshclam at a time (manual + scheduled share it)

/**
 * Run freshclam once.
 *
 * @param {object} [opts]
 * @param {(p: { status: string, percent: number }) => void} [opts.onProgress]
 * @param {object} [deps]  injectable for tests: spawn, verifyExecutable, getDb, reloadClamd, signatureDb
 * @returns {Promise<{ success: boolean, version?: string, date?: string, lastUpdate?: string, detail?: string, error?: string, integrityFailure?: boolean }>}
 */
function updateDefinitions({ onProgress } = {}, deps = {}) {
  if (_running) return _running;
  _running = runFreshclam({ onProgress }, deps).finally(() => { _running = null; });
  return _running;
}

function runFreshclam({ onProgress }, deps) {
  const {
    spawnFn = spawn,
    verifyExecutable = (p) => require('./binary-integrity').verifyExecutable(p),
    getDb = () => require('../database').getDb(),
    reloadClamd = () => require('./clamd-manager').reload(),
    sigDb = signatureDb,
  } = deps;

  return new Promise((resolve) => {
    const dir = sigDb.databaseDir();
    const freshclamPath = path.join(dir, 'freshclam.exe');

    // Refuse to run a tampered/infected freshclam.exe (see engine/binary-integrity.js)
    const integrity = verifyExecutable(freshclamPath);
    if (!integrity.ok) {
      console.error(`[updater] Refusing to start freshclam.exe: ${integrity.reason}`);
      resolve({ success: false, integrityFailure: true, error: `freshclam.exe failed integrity check: ${integrity.reason}` });
      return;
    }

    let configFile;
    try {
      if (sigDb.removeDuplicates) sigDb.removeDuplicates(dir);
      configFile = sigDb.writeFreshclamConfig(dir);
    } catch (err) {
      resolve({ success: false, error: `Cannot write freshclam.conf in ${dir}: ${err.message}` });
      return;
    }

    const before = sigDb.status(dir);
    let child;
    try {
      child = spawnFn(freshclamPath, ['--stdout', `--config-file=${configFile}`, `--datadir=${dir}`], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      resolve({ success: false, error: `Failed to start FreshClam: ${err.message}` });
      return;
    }

    // freshclam separates its progress-bar updates with \r, results with \n.
    let lastPercent = -1;
    let tail = '';
    let errors = '';
    const onText = (chunk) => {
      const parts = (tail + chunk.toString()).split(/\r\n|\r|\n/);
      tail = parts.pop();
      for (const line of parts) {
        if (/^ERROR:/i.test(line.trim())) errors += `${line.trim()}\n`;
        const p = parseProgressLine(line);
        if (p && onProgress && (p.percent !== lastPercent || p.percent >= 95)) {
          lastPercent = p.percent;
          onProgress(p);
        }
      }
    };
    if (child.stdout) child.stdout.on('data', onText);
    if (child.stderr) child.stderr.on('data', (c) => { errors += c.toString(); });

    child.on('error', (err) => {
      console.error(`[updater] Failed to spawn FreshClam: ${err.message}`);
      resolve({ success: false, error: `Failed to start FreshClam: ${err.message}` });
    });

    child.on('exit', (exitCode) => {
      if (tail) onText('\n');
      // freshclam: 0 = updated / up to date; anything else = failure (old files stay in place)
      if (exitCode !== 0) {
        console.error(`[updater] FreshClam exited with code ${exitCode}: ${errors.trim()}`);
        resolve({ success: false, error: errors.trim() || `FreshClam exited with code ${exitCode}` });
        return;
      }

      const after = sigDb.status(dir);
      if (!after.ok) {
        console.error('[updater] Definition verification failed after update');
        resolve({ success: false, error: 'Definition files verification failed. The downloaded files may be corrupted.' });
        return;
      }

      const now = new Date().toISOString();
      const version = String(after.daily.version);
      try {
        const db = getDb();
        const upsert = db.prepare(
          'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
        );
        upsert.run('definition_version', version);
        upsert.run('last_definition_update', now);
      } catch (err) {
        console.error(`[updater] Failed to update settings: ${err.message}`);
      }

      const changed = !before.ok || before.daily.version !== after.daily.version ||
        before.main.version !== after.main.version ||
        (before.bytecode && after.bytecode && before.bytecode.version !== after.bytecode.version);
      if (changed) {
        Promise.resolve()
          .then(() => reloadClamd())
          .catch((err) => console.error(`[updater] clamd reload failed: ${err.message}`));
      }

      console.log(`[updater] Definitions ${changed ? 'updated' : 'already current'}: ${after.detail}`);
      resolve({ success: true, version, date: now, lastUpdate: now, detail: after.detail, changed });
    });
  });
}

// ─── Automatic updates ────────────────────────────────────────────────────────

let _timers = [];

/**
 * Update signatures automatically: shortly after start, then every 4 hours.
 * @param {object} [opts]
 * @param {(result: object) => void} [opts.onResult]
 * @param {number} [opts.firstDelayMs]
 * @param {number} [opts.intervalMs]
 */
function startAutoUpdate({ onResult, firstDelayMs = AUTO_FIRST_DELAY_MS, intervalMs = AUTO_INTERVAL_MS } = {}, deps = {}) {
  stopAutoUpdate();
  const run = async () => {
    const result = await updateDefinitions({}, deps);
    if (!result.success) console.warn(`[updater] Automatic update failed: ${result.error}`);
    if (onResult) {
      try { onResult(result); } catch (_) { /* ignore */ }
    }
  };
  const first = setTimeout(run, firstDelayMs);
  const every = setInterval(run, intervalMs);
  for (const t of [first, every]) if (t.unref) t.unref();
  _timers = [first, every];
}

function stopAutoUpdate() {
  for (const t of _timers) { clearTimeout(t); clearInterval(t); }
  _timers = [];
}

module.exports = {
  resolveFreshclamPath,
  resolveDefinitionsPath,
  verifyDefinitions,
  updateDefinitions,
  startAutoUpdate,
  stopAutoUpdate,
  parseProgressLine,
};
