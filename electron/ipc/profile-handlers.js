'use strict';

/**
 * electron/ipc/profile-handlers.js — user profile + "needs your decision" IPC.
 *
 *   profile:get        → { profile, defenderMode, profileSource, profiles: [{ id, label, description }] }
 *   profile:set        { profile, defenderMode? } → { success, profile, defenderMode, needsConsent?, restore? }
 *   detections:pending → detections waiting for the user (action 'ask')
 *   detections:recent  { limit? } → latest detections, any status
 *   detections:resolve { id, decision: 'allow'|'keep'|'delete' } → { success, whitelisted?, error? }
 *
 * Push: detections:pending-changed  whenever the pending queue changes.
 */

const fs = require('fs');
const path = require('path');
const { PROFILES, PROFILE_IDS, normalizeProfile } = require('../../engine/profiles');

const MAX_USER_ENTRIES_UNLICENSED = 10; // same cap as whitelist:add (Requirement 3.5)

function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function upsertSetting(db, key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

/**
 * The background service reads its profile from service-config.json (it runs
 * as SYSTEM and cannot read this user's settings). Keep both copies in step;
 * the service applies the change at its next start.
 */
function updateServiceConfigProfile(profile) {
  const candidates = [];
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') candidates.push(path.join(app.getPath('appData'), 'AIShieldAV'));
  } catch (_) { /* not in Electron */ }
  candidates.push(path.join(process.env.ProgramData || 'C:\\ProgramData', 'AIShieldAV'));

  for (const dir of candidates) {
    const file = path.join(dir, 'service-config.json');
    try {
      if (!fs.existsSync(file)) continue;
      const config = JSON.parse(fs.readFileSync(file, 'utf8'));
      config.userProfile = profile;
      fs.writeFileSync(file, JSON.stringify(config, null, 2), 'utf8');
    } catch (err) {
      console.error(`[profile] could not update ${file}: ${err.message}`);
    }
  }
}

function profileState(db) {
  return {
    profile: normalizeProfile(getSetting(db, 'user_profile')),
    defenderMode: getSetting(db, 'defender_mode') === 'replace' ? 'replace' : 'coexist',
    profileSource: getSetting(db, 'profile_source') || 'default',
    profiles: PROFILE_IDS.map((id) => ({ id, label: PROFILES[id].label, description: PROFILES[id].description })),
  };
}

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {object} deps
 * @param {() => import('better-sqlite3').Database} deps.getDb
 * @param {() => Electron.BrowserWindow | null} deps.getMainWindow
 * @param {() => object} deps.getLicense      license state ({ status })
 * @param {() => object} [deps.getDetectionHandler]  engine/detection-handler (injectable for tests)
 * @param {() => object} [deps.getDetectionLog]      engine/detection-log
 * @param {() => object} [deps.getFirstRun]          electron/first-run (restoreDefender)
 * @param {() => object} [deps.getWhitelistDb]       whitelist/db
 */
function register(ipcMain, deps) {
  const {
    getDb,
    getMainWindow,
    getLicense,
    getDetectionHandler = () => require('../../engine/detection-handler'),
    getDetectionLog = () => require('../../engine/detection-log'),
    getFirstRun = () => require('../first-run'),
    getWhitelistDb = () => require('../../whitelist/db'),
  } = deps;

  const pushPendingChanged = (reason) => {
    const win = getMainWindow && getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send('detections:pending-changed', { reason });
  };

  // ── profile:get ──────────────────────────────────────────────────────────
  ipcMain.handle('profile:get', () => profileState(getDb()));

  // ── profile:set ──────────────────────────────────────────────────────────
  // Replacing Defender is only possible for technicians and needs explicit
  // consent: the response says needsConsent, and the renderer shows the consent
  // dialog, which then runs defender:runSetup. Leaving "replace" restores Defender.
  ipcMain.handle('profile:set', async (_event, { profile, defenderMode } = {}) => {
    if (!PROFILE_IDS.includes(profile)) return { success: false, error: `Unknown profile: ${profile}` };

    const db = getDb();
    const before = profileState(db);
    let mode = defenderMode === 'replace' || defenderMode === 'coexist' ? defenderMode : before.defenderMode;
    if (profile !== 'technician') mode = 'coexist'; // only technicians may replace Defender

    upsertSetting(db, 'user_profile', profile);
    upsertSetting(db, 'defender_mode', mode);
    upsertSetting(db, 'profile_source', 'user');
    updateServiceConfigProfile(profile);

    const result = { success: true, profile, defenderMode: mode };

    if (before.defenderMode === 'replace' && mode === 'coexist') {
      // Turn Microsoft Defender back on.
      try {
        result.restore = await getFirstRun().restoreDefender();
      } catch (err) {
        result.restore = { success: false, detail: err.message };
      }
    } else if (before.defenderMode !== 'replace' && mode === 'replace') {
      upsertSetting(db, 'defender_consent', '0'); // must be (re)confirmed in the dialog
      upsertSetting(db, 'first_run_complete', '0'); // so setup runs after consent
      result.needsConsent = true;
    }
    return result;
  });

  // ── detections:pending / detections:recent ───────────────────────────────
  ipcMain.handle('detections:pending', () => {
    try { return getDetectionLog().listPending(); } catch (err) { console.error('[detections] pending:', err.message); return []; }
  });

  ipcMain.handle('detections:recent', (_event, { limit } = {}) => {
    try { return getDetectionLog().listRecent(Math.min(Math.max(Number(limit) || 100, 1), 1000)); } catch (err) {
      console.error('[detections] recent:', err.message);
      return [];
    }
  });

  // ── detections:resolve ───────────────────────────────────────────────────
  ipcMain.handle('detections:resolve', async (_event, { id, decision } = {}) => {
    if (!['allow', 'keep', 'delete'].includes(decision)) return { success: false, error: 'Unknown decision' };

    // "Allow" also trusts the file from now on (user whitelist), within the
    // same unlicensed cap as adding a whitelist entry by hand.
    let addToWhitelist = true;
    let capNote;
    if (decision === 'allow') {
      const licensed = (() => { try { return getLicense && getLicense()?.status === 'active'; } catch (_) { return false; } })();
      if (!licensed) {
        try {
          if (getWhitelistDb().countUserEntries() >= MAX_USER_ENTRIES_UNLICENSED) {
            addToWhitelist = false;
            capNote = `Restored, but not added to the whitelist (limit of ${MAX_USER_ENTRIES_UNLICENSED} without a license).`;
          }
        } catch (_) { /* count failure: try to whitelist anyway */ }
      }
    }

    const res = await getDetectionHandler().resolveDecision(Number(id), decision, { addToWhitelist });
    if (res.success) pushPendingChanged('resolved');
    return capNote && res.success ? { ...res, note: capNote } : res;
  });
}

module.exports = { register, MAX_USER_ENTRIES_UNLICENSED };
