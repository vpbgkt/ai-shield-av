'use strict';

/**
 * electron/ipc/update-handlers.js — app updates (engine/app-update.js).
 *
 *   update:check     → { available, currentVersion, latest?, checkedAt, error? }
 *   update:download  → { success, error? }       pushes update:progress { received, total }
 *   update:install   → { success, error? }       re-verifies, starts the installer, quits
 *   update:status    → last check / download state (for the Settings page)
 *
 * Push: update:available { version, notesUrl } after an automatic check finds one.
 *
 * Automatic checks (setting auto_update_check, default on): 2 minutes after
 * start, then every 24 h. They only CHECK; downloading and installing always
 * need the user's click.
 */

const path = require('path');
const { spawn } = require('child_process');

function readSetting(db, key) {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : null;
  } catch (_) {
    return null;
  }
}

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {object} deps
 * @param {Electron.App} deps.app
 * @param {() => import('better-sqlite3').Database} deps.getDb
 * @param {() => Electron.BrowserWindow | null} deps.getMainWindow
 * @param {object} [deps.updater]      engine/app-update (tests inject)
 * @param {object} [deps.config]       config/update.js
 * @param {object} [deps.trustedKeys]  release public keys
 * @param {Function} [deps.spawnInstaller]  (path) => void
 * @returns {{ startAutoCheck: () => void, stop: () => void }}
 */
function register(ipcMain, deps) {
  const {
    app,
    getDb,
    getMainWindow,
    updater = require('../../engine/app-update'),
    config = require('../../config/update'),
    trustedKeys = require('../../config/signing-keys').release,
    spawnInstaller = (file) => spawn(file, [], { detached: true, stdio: 'ignore' }).unref(),
  } = deps;

  const state = { lastCheck: null, downloadedPath: null, downloading: false };
  let timers = [];

  const push = (channel, payload) => {
    const win = getMainWindow && getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  async function check() {
    try {
      const result = await updater.checkForUpdate({
        currentVersion: app.getVersion(),
        trustedKeys,
        config,
      });
      if (result.skipped && result.skipped.length) console.warn('[update] skipped:', result.skipped.join('; '));
      // A different (newer) release than the one downloaded invalidates the download.
      if (!result.available || !state.lastCheck?.latest || state.lastCheck.latest.version !== result.latest.version) {
        state.downloadedPath = null;
      }
      state.lastCheck = result;
      return result;
    } catch (err) {
      const result = { available: false, currentVersion: app.getVersion(), checkedAt: new Date().toISOString(), error: err.message };
      state.lastCheck = result;
      return result;
    }
  }

  const publicStatus = () => ({
    currentVersion: app.getVersion(),
    lastCheck: state.lastCheck,
    downloaded: !!state.downloadedPath,
    downloading: state.downloading,
  });

  ipcMain.handle('update:check', () => check());
  ipcMain.handle('update:status', () => publicStatus());

  ipcMain.handle('update:download', async () => {
    const latest = state.lastCheck && state.lastCheck.available && state.lastCheck.latest;
    if (!latest) return { success: false, error: 'No update to download. Check for updates first.' };
    if (state.downloading) return { success: false, error: 'A download is already running.' };
    state.downloading = true;
    try {
      const dir = path.join(app.getPath('temp'), 'AIShieldAV-update');
      state.downloadedPath = await updater.downloadUpdate(latest, dir, {
        maxBytes: config.maxInstallerBytes,
        onProgress: (p) => push('update:progress', p),
      });
      return { success: true };
    } catch (err) {
      state.downloadedPath = null;
      return { success: false, error: err.message };
    } finally {
      state.downloading = false;
    }
  });

  ipcMain.handle('update:install', async () => {
    const latest = state.lastCheck && state.lastCheck.latest;
    if (!state.downloadedPath || !latest) return { success: false, error: 'Download the update first.' };
    // The file sat on disk since the download: verify it again right before running it.
    if (!(await updater.verifyDownloadedFile(state.downloadedPath, latest))) {
      state.downloadedPath = null;
      return { success: false, error: 'The downloaded installer changed on disk and was not run. Download it again.' };
    }
    try {
      spawnInstaller(state.downloadedPath);
    } catch (err) {
      return { success: false, error: `Could not start the installer: ${err.message}` };
    }
    // The installer closes the app (Restart Manager) anyway; quitting first is cleaner.
    setTimeout(() => app.quit(), 1500);
    return { success: true };
  });

  function startAutoCheck() {
    const run = async () => {
      if (readSetting(getDb(), 'auto_update_check') === '0') return;
      const r = await check();
      if (r.available) push('update:available', { version: r.latest.version, notesUrl: r.latest.notesUrl });
    };
    const first = setTimeout(run, 2 * 60 * 1000);
    const every = setInterval(run, config.checkIntervalMs);
    for (const t of [first, every]) if (t.unref) t.unref();
    timers = [first, every];
  }

  function stop() {
    for (const t of timers) { clearTimeout(t); clearInterval(t); }
    timers = [];
  }

  return { startAutoCheck, stop, _check: check, _state: state };
}

module.exports = { register };
