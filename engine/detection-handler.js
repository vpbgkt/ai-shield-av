'use strict';

/**
 * engine/detection-handler.js — the single place a detection becomes an action.
 *
 *   detection (file + threat name from ClamAV / Expiro / later: ML, AI)
 *      → classify      engine/threat-classifier.js   category + severity
 *      → whitelist     whitelist/checker.js          who trusts this hash, if anyone
 *      → decide        engine/policy.js              allow | warn | ask | block
 *      → act           engine/quarantine.js          quarantine for block / ask
 *      → log           engine/detection-log.js       audit + "needs your decision" queue
 *
 * Used by on-demand scans (electron/ipc/scan-handlers.js), real-time protection
 * (monitor/monitor.js, also inside the background service) and the Expiro layer.
 *
 * Never throws for a detection: failures are reported in the returned outcome.
 */

const path = require('path');
const { classify } = require('./threat-classifier');
const { decide, FLOOR_CATEGORIES } = require('./policy');
const { normalizeProfile, getActiveProfileId } = require('./profiles');

function readAutoQuarantine() {
  try {
    const row = require('../database/init').getDb()
      .prepare("SELECT value FROM settings WHERE key = 'auto_quarantine'").get();
    return !row || row.value !== '0';
  } catch (_) {
    return true;
  }
}

/** Default dependencies, loaded lazily so tests can replace any of them. */
function defaultDeps() {
  return {
    getWhitelistEntry: (filePath) => require('../whitelist/checker').getWhitelistEntry(filePath),
    quarantine: require('./quarantine'),
    log: require('./detection-log'),
    whitelistDb: require('../whitelist/db'),
    getProfileId: () => getActiveProfileId(),
    getAutoQuarantine: readAutoQuarantine,
  };
}

/**
 * Build a handler. Production code uses the default instance exported below;
 * tests pass fakes for any dependency.
 *
 * @param {object} [overrides] replacement dependencies
 */
function createDetectionHandler(overrides = {}) {
  let deps = null;
  const dep = (name) => {
    if (Object.prototype.hasOwnProperty.call(overrides, name)) return overrides[name];
    if (!deps) deps = defaultDeps();
    return deps[name];
  };

  /**
   * Handle one detection.
   *
   * @param {object} detection
   * @param {string} detection.filePath
   * @param {string} detection.threatName
   * @param {string} [detection.source='clamav']   'clamav' | 'expiro' | ...
   * @param {string} [detection.context='scan']    'scan' | 'realtime' | 'expiro'
   * @param {object} [opts]
   * @param {string} [opts.profile]                profile id (default: from settings)
   * @param {boolean} [opts.autoQuarantine]        default: from settings
   * @param {string[]} [opts.overrides]            raise-only extra actions (engine/policy.js)
   * @returns {Promise<object>} outcome
   */
  async function handleDetection(detection, opts = {}) {
    const { filePath, threatName, source = 'clamav', context = 'scan' } = detection;
    const cls = classify(threatName, source);

    let fileHash = null;
    let whitelistEntry = null;
    try {
      const wl = await dep('getWhitelistEntry')(filePath);
      fileHash = (wl && wl.hash) || null;
      whitelistEntry = (wl && wl.entry) || null;
    } catch (_) { /* unreadable file: no whitelist entry */ }

    const profile = normalizeProfile(opts.profile || dep('getProfileId')());
    const autoQuarantine = opts.autoQuarantine !== undefined ? opts.autoQuarantine : dep('getAutoQuarantine')();
    const decision = decide(
      { category: cls.category, whitelist: whitelistEntry },
      profile,
      { autoQuarantine, overrides: opts.overrides }
    );

    let quarantined = false;
    let quarantineId = null;
    let quarantineError = null;
    if (decision.action === 'block' || decision.action === 'ask') {
      try {
        const q = await dep('quarantine').quarantineFile(filePath, threatName, {
          category: cls.category,
          severity: cls.severity,
          action: decision.action,
          source,
        });
        quarantined = true;
        quarantineId = (q && q.id) || null;
        if (!fileHash && q && q.fileHash) fileHash = q.fileHash;
      } catch (err) {
        quarantineError = err.message;
      }
    }

    // Only a successfully held file can wait for the user's decision.
    const pending = decision.action === 'ask' && quarantined;

    let detectionId = null;
    try {
      detectionId = dep('log').record({
        filePath, fileHash, threatName,
        category: cls.category, severity: cls.severity, source, context, profile,
        action: decision.action, reason: decision.reason,
        quarantineId, status: pending ? 'pending' : 'done',
      });
    } catch (err) {
      console.error(`[detection] could not log detection for "${filePath}": ${err.message}`);
    }

    const outcome = {
      filePath, threatName, source, context, profile,
      category: cls.category, severity: cls.severity, family: cls.family,
      action: decision.action, reason: decision.reason, floor: decision.floor,
      whitelisted: !!whitelistEntry,
      quarantined, quarantineId, quarantineError,
      pending, detectionId, fileHash,
    };
    console.log(
      `[detection] ${context} ${cls.category}/${cls.severity} ${decision.action}` +
      `${quarantineError ? ' (quarantine FAILED)' : ''}: ${threatName} — ${filePath}`
    );
    return outcome;
  }

  /**
   * Apply the user's answer to an "ask" detection.
   *
   * @param {number} detectionId
   * @param {'allow'|'keep'|'delete'} decision
   * @param {object} [opts]
   * @param {boolean} [opts.addToWhitelist=true]  when allowing, trust the hash from now on
   * @returns {Promise<{ success: boolean, error?: string, whitelisted?: boolean }>}
   */
  async function resolveDecision(detectionId, decision, opts = {}) {
    const log = dep('log');
    const row = log.get(detectionId);
    if (!row) return { success: false, error: 'Detection not found' };
    if (row.status !== 'pending') return { success: false, error: 'This detection was already decided' };

    if (decision === 'keep') {
      log.markDecided(detectionId, 'kept');
      return { success: true };
    }

    if (decision === 'delete') {
      try {
        if (row.quarantine_id) await dep('quarantine').deleteFile(row.quarantine_id);
      } catch (err) {
        return { success: false, error: err.message };
      }
      log.markDecided(detectionId, 'deleted');
      return { success: true };
    }

    if (decision === 'allow') {
      // Defence in depth: the policy never asks about these, but never allow them here either.
      if (FLOOR_CATEGORIES.has(row.category)) {
        return { success: false, error: 'Malware cannot be allowed' };
      }
      // Trust the hash BEFORE restoring: the restore is a file write, and the
      // real-time monitor must see an allowed file, not re-detect and re-hold it.
      let whitelisted = false;
      if (opts.addToWhitelist !== false && row.file_hash) {
        try {
          dep('whitelistDb').insertEntry({
            hash: row.file_hash,
            name: path.basename(row.file_path),
            vendor: '',
            source: 'user',
            verified: 0,
          });
          whitelisted = true;
        } catch (err) {
          console.error(`[detection] could not whitelist ${row.file_path}: ${err.message}`);
        }
      }
      try {
        if (row.quarantine_id) await dep('quarantine').restoreFile(row.quarantine_id);
      } catch (err) {
        if (whitelisted) {
          try { dep('whitelistDb').deleteEntry(row.file_hash); } catch (_) { /* best effort */ }
        }
        return { success: false, error: err.message };
      }
      log.markDecided(detectionId, 'allowed');
      return { success: true, whitelisted };
    }

    return { success: false, error: `Unknown decision: ${decision}` };
  }

  return { handleDetection, resolveDecision };
}

/**
 * Short user-facing text for a notification, or null when nothing should be shown.
 *
 * @param {object} outcome from handleDetection
 * @returns {{ title: string, body: string } | null}
 */
function describeOutcome(outcome) {
  const name = path.basename(outcome.filePath || '');
  if (outcome.quarantineError) {
    return { title: 'Threat found, could not quarantine', body: `${outcome.threatName} in ${name}. ${outcome.quarantineError}` };
  }
  switch (outcome.action) {
    case 'block':
      return { title: 'Threat blocked', body: `${outcome.threatName} — ${name} was quarantined.` };
    case 'ask':
      return { title: 'Your decision is needed', body: `${name} was held (${outcome.category}). Open AI Shield to allow or remove it.` };
    case 'warn':
      return { title: 'Potentially unwanted file', body: `${name} (${outcome.threatName}) was left in place.` };
    default:
      return null;
  }
}

const defaultHandler = createDetectionHandler();

module.exports = {
  createDetectionHandler,
  handleDetection: defaultHandler.handleDetection,
  resolveDecision: defaultHandler.resolveDecision,
  describeOutcome,
};
