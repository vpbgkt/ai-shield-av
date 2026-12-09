'use strict';

/**
 * electron/preload.js — contextBridge IPC bridge
 *
 * Exposes a typed `window.electronAPI` object to the renderer process.
 * The renderer MUST NEVER use require('electron') directly; all IPC goes
 * through window.electronAPI.
 *
 * Requirements: 13.1, 13.2, 13.3, 13.4
 */

const { contextBridge, ipcRenderer } = require('electron');

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Wraps ipcRenderer.invoke so the renderer calls a plain async function.
 * @param {string} channel
 * @returns {(...args: any[]) => Promise<any>}
 */
function invoke(channel) {
  return (...args) => ipcRenderer.invoke(channel, ...args);
}

/**
 * Creates an `on*` listener registration function for a push channel.
 * The callback receives the event payload (event object is stripped).
 * @param {string} channel
 * @returns {(callback: Function) => void}
 */
function onPush(channel) {
  return (callback) => {
    ipcRenderer.on(channel, (_event, ...args) => callback(...args));
  };
}

/**
 * Creates an `off*` / removeListener function for a push channel.
 * Pass the same callback reference that was used with the on* method.
 * @param {string} channel
 * @returns {(callback: Function) => void}
 */
function offPush(channel) {
  return (callback) => {
    ipcRenderer.removeListener(channel, callback);
  };
}

// ─── API surface ──────────────────────────────────────────────────────────────

contextBridge.exposeInMainWorld('electronAPI', {

  // ── Scan — invoke channels ─────────────────────────────────────────────────
  // scan:start  { mode, targetPath? } → { scanId }
  scanStart:    invoke('scan:start'),
  // scan:cancel { scanId } → { success }
  scanCancel:   invoke('scan:cancel'),
  // scan:history { limit? } → ScanRecord[]
  scanHistory:  invoke('scan:history'),

  // ── Whitelist — invoke channels ────────────────────────────────────────────
  // whitelist:list { query? } → WhitelistEntry[]
  whitelistList:   invoke('whitelist:list'),
  // whitelist:add { filePath } → { success, duplicate? }
  whitelistAdd:    invoke('whitelist:add'),
  // whitelist:remove { hash } → { success, forbidden? }
  whitelistRemove: invoke('whitelist:remove'),
  // whitelist:sync — → { added, updated, timestamp }
  whitelistSync:   invoke('whitelist:sync'),
  // whitelist:submit { hash, name, vendor } → { success, error? }
  whitelistSubmit: invoke('whitelist:submit'),

  // ── Quarantine — invoke channels ───────────────────────────────────────────
  // quarantine:list — → QuarantineEntry[]
  quarantineList:      invoke('quarantine:list'),
  // quarantine:restore { id } → { success, needsPath? }
  quarantineRestore:   invoke('quarantine:restore'),
  // quarantine:restore-to { id, destPath } → { success }
  quarantineRestoreTo: invoke('quarantine:restore-to'),
  // quarantine:delete { id } → { success }
  quarantineDelete:    invoke('quarantine:delete'),

  // ── Settings — invoke channels ─────────────────────────────────────────────
  // settings:get — → SettingsMap
  settingsGet:              invoke('settings:get'),
  // settings:set { key, value } → { success }
  settingsSet:              invoke('settings:set'),
  // settings:addPath { path } → { success }
  settingsAddPath:          invoke('settings:addPath'),
  // settings:removePath { path } → { success }
  settingsRemovePath:       invoke('settings:removePath'),
  // settings:getDefinitionInfo — → { version, lastUpdate }
  settingsGetDefinitionInfo: invoke('settings:getDefinitionInfo'),

  // ── Definitions — invoke channel ───────────────────────────────────────────
  // definitions:update — → streams progress via push events
  definitionsUpdate: invoke('definitions:update'),

  // ── License — invoke channels ──────────────────────────────────────────────
  // license:status — → { status, expiresAt, fingerprint, gates }
  licenseStatus:     invoke('license:status'),
  // license:activate { key } → { success, error? }
  licenseActivate:   invoke('license:activate'),
  // license:deactivate — → { success }
  licenseDeactivate: invoke('license:deactivate'),

  // ── System — invoke channels ───────────────────────────────────────────────
  // defender:runSetup — → { success, steps }
  defenderRunSetup: invoke('defender:runSetup'),
  // defender:consent { agreed } → { consent } — records Agree/Decline before setup
  defenderConsent:  invoke('defender:consent'),
  // defender:getConsent — → { consent, required } (required = false in coexist mode)
  defenderGetConsent: invoke('defender:getConsent'),
  // defender:restore — → step result; turns Microsoft Defender back on
  defenderRestore:  invoke('defender:restore'),

  // ── Profiles + "needs your decision" (engine/policy.js) ───────────────────
  // profile:get — → { profile, defenderMode, profileSource, profiles[] }
  profileGet:        invoke('profile:get'),
  // profile:set { profile, defenderMode? } → { success, needsConsent?, restore? }
  profileSet:        invoke('profile:set'),
  // detections:pending — → detections waiting for the user's decision
  detectionsPending: invoke('detections:pending'),
  // detections:recent { limit? } → latest detections
  detectionsRecent:  invoke('detections:recent'),
  // detections:resolve { id, decision: 'allow'|'keep'|'delete' } → { success, whitelisted?, note?, error? }
  detectionsResolve: invoke('detections:resolve'),

  // ── App updates (signed releases) ──────────────────────────────────────────
  // update:check — → { available, currentVersion, latest?, checkedAt, error? }
  updateCheck:    invoke('update:check'),
  // update:status — → { currentVersion, lastCheck, downloaded, downloading }
  updateStatus:   invoke('update:status'),
  // update:download — → { success, error? } (progress via onUpdateProgress)
  updateDownload: invoke('update:download'),
  // update:install — → { success, error? } (verifies again, runs the installer, quits)
  updateInstall:  invoke('update:install'),
  // tray:setState { state } — →
  traySetState:     invoke('tray:setState'),
  // window:minimize — →
  windowMinimize:   invoke('window:minimize'),
  // window:maximize — →
  windowMaximize:   invoke('window:maximize'),
  // window:close — →
  windowClose:      invoke('window:close'),

  // ── App info ───────────────────────────────────────────────────────────────
  // app:getVersion — → string (e.g. "0.1.0-beta.1")
  appGetVersion:    invoke('app:getVersion'),

  // ── Expiro Protection — invoke channels ────────────────────────────────────
  // expiro:scan-file { filePath } → { success, result }
  expiroScanFile:            invoke('expiro:scan-file'),
  // expiro:scan-files { filePaths } → { success, results, summary }
  expiroScanFiles:           invoke('expiro:scan-files'),
  // expiro:scan-directory { dirPath, maxDepth? } → { success, results, summary }
  expiroScanDirectory:       invoke('expiro:scan-directory'),
  // expiro:pick-path { type: 'dir' | 'file' } → { success, canceled, path }
  expiroPickPath:            invoke('expiro:pick-path'),
  // expiro:disinfect-file { filePath, detection } → { success, result }
  expiroDisinfectFile:       invoke('expiro:disinfect-file'),
  // expiro:disinfect-batch { detections } → { success, result }
  expiroDisinfectBatch:      invoke('expiro:disinfect-batch'),
  // expiro:get-stats — → { success, stats }
  expiroGetStats:            invoke('expiro:get-stats'),
  // expiro:generate-report — → { success, report }
  expiroGenerateReport:      invoke('expiro:generate-report'),
  // expiro:scan-before-execution { filePath } → { success, allowed, reason }
  expiroScanBeforeExecution: invoke('expiro:scan-before-execution'),
  // expiro:update-paths { paths } → { success, message }
  expiroUpdatePaths:         invoke('expiro:update-paths'),
  // expiro:get-config — → { success, detectionThreshold, certaintyThreshold, highEntropyThreshold }
  expiroGetConfig:           invoke('expiro:get-config'),
  // expiro:set-threshold { threshold } → { success, threshold }
  expiroSetThreshold:        invoke('expiro:set-threshold'),
  // expiro:cancel-scan — → { success, message }
  expiroCancelScan:          invoke('expiro:cancel-scan'),

  // ── Push listeners (main → renderer) ──────────────────────────────────────

  // expiro:scan-progress { scanned, total, infected, currentFile }
  onExpiroScanProgress:  onPush('expiro:scan-progress'),
  offExpiroScanProgress: offPush('expiro:scan-progress'),

  // expiro:disinfect-progress { processed, total, successful, failed, currentFile }
  onExpiroDisinfectProgress:  onPush('expiro:disinfect-progress'),
  offExpiroDisinfectProgress: offPush('expiro:disinfect-progress'),

  // expiro:blocked { filePath, threatName, confidence, action, timestamp }
  onExpiroBlocked:  onPush('expiro:blocked'),
  offExpiroBlocked: offPush('expiro:blocked'),

  // expiro:detected { filePath, threatName, confidence, action, timestamp }
  onExpiroDetected:  onPush('expiro:detected'),
  offExpiroDetected: offPush('expiro:detected'),

  // scan:progress { scanId, currentFile, filesScanned }
  onScanProgress:  onPush('scan:progress'),
  offScanProgress: offPush('scan:progress'),

  // scan:threat { scanId, filePath, threatName }
  onScanThreat:  onPush('scan:threat'),
  offScanThreat: offPush('scan:threat'),

  // scan:complete { scanId, result }
  onScanComplete:  onPush('scan:complete'),
  offScanComplete: offPush('scan:complete'),

  // whitelist:synced { added, updated, timestamp }
  onWhitelistSynced:  onPush('whitelist:synced'),
  offWhitelistSynced: offPush('whitelist:synced'),

  // whitelist:sync-error { message }
  onWhitelistSyncError:  onPush('whitelist:sync-error'),
  offWhitelistSyncError: offPush('whitelist:sync-error'),

  // definitions:progress { status, percent }
  onDefinitionsProgress:  onPush('definitions:progress'),
  offDefinitionsProgress: offPush('definitions:progress'),

  // definitions:complete { version, date }
  onDefinitionsComplete:  onPush('definitions:complete'),
  offDefinitionsComplete: offPush('definitions:complete'),

  // definitions:error { message }
  onDefinitionsError:  onPush('definitions:error'),
  offDefinitionsError: offPush('definitions:error'),

  // definitions:missing { detail }
  onDefinitionsMissing:  onPush('definitions:missing'),
  offDefinitionsMissing: offPush('definitions:missing'),

  // license:updated { status, gates }
  onLicenseUpdated:  onPush('license:updated'),
  offLicenseUpdated: offPush('license:updated'),

  // threat:detected { filePath, threatName, timestamp }
  onThreatDetected:  onPush('threat:detected'),
  offThreatDetected: offPush('threat:detected'),

  // defender:setup-result { steps, errors }
  onDefenderSetupResult:  onPush('defender:setup-result'),
  offDefenderSetupResult: offPush('defender:setup-result'),

  // detections:pending-changed { reason } — the decision queue changed
  onDetectionsPendingChanged:  onPush('detections:pending-changed'),
  offDetectionsPendingChanged: offPush('detections:pending-changed'),

  // update:progress { received, total } / update:available { version, notesUrl }
  onUpdateProgress:  onPush('update:progress'),
  onUpdateAvailable: onPush('update:available'),

  // monitor:path-error { message }
  onMonitorPathError:  onPush('monitor:path-error'),
  offMonitorPathError: offPush('monitor:path-error'),
});
