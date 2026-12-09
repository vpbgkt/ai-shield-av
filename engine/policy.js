'use strict';

/**
 * engine/policy.js — decide what happens to a detection.
 *
 *   decide({ category, whitelist }, 'technician', { autoQuarantine: true })
 *     → { action: 'ask', reason: '...' }
 *
 * Actions, from least to most strict:
 *   allow  nothing happens (logged only)
 *   warn   file stays; the user is notified
 *   ask    file is quarantined at once (safe), the user decides: allow & restore / keep / delete
 *   block  file is quarantined
 *
 * Rules, in order:
 *   1. FLOOR: malware, test and unknown detections are always blocked, for every
 *      profile, setting, whitelist entry and override. Nothing can lower this.
 *   2. A file whose hash is on the whitelist (bundled, cloud-verified or
 *      user-approved) is allowed.
 *   3. Otherwise the profile's table (engine/profiles.js) decides.
 *   4. With auto-quarantine switched off, a non-floor "block" becomes "ask".
 *   5. Overrides (later: AI-proposed or user rules) may only make the action
 *      STRICTER, never looser.
 *
 * Pure function: no I/O, so every combination is unit-tested.
 */

const { getProfile } = require('./profiles');

const ACTIONS = Object.freeze(['allow', 'warn', 'ask', 'block']);
const FLOOR_CATEGORIES = Object.freeze(new Set(['malware', 'test', 'unknown']));

/** Rank of an action (higher = stricter). Unknown actions rank as "block". */
function rank(action) {
  const i = ACTIONS.indexOf(action);
  return i === -1 ? ACTIONS.length - 1 : i;
}

/** The stricter of two actions. */
function strictest(a, b) {
  return rank(a) >= rank(b) ? a : b;
}

/**
 * @param {object} detection
 * @param {string} detection.category              from engine/threat-classifier.js
 * @param {{source: string}|null} [detection.whitelist]  whitelist entry for the file's hash
 * @param {string} profileId                       'home' | 'technician'
 * @param {object} [opts]
 * @param {boolean} [opts.autoQuarantine=true]     the auto_quarantine setting
 * @param {string[]} [opts.overrides]              extra actions that may only raise strictness
 * @returns {{ action: string, reason: string, floor: boolean }}
 */
function decide(detection, profileId, opts = {}) {
  const { category, whitelist } = detection || {};
  const profile = getProfile(profileId);
  const autoQuarantine = opts.autoQuarantine !== false;

  // 1. Floor
  if (FLOOR_CATEGORIES.has(category) || !category) {
    return {
      action: 'block',
      reason: category === 'test'
        ? 'Test file: always blocked'
        : 'Malware is always blocked, whatever the profile or whitelist',
      floor: true,
    };
  }

  let action;
  let reason;

  if (whitelist) {
    // 2. Trusted hash
    action = 'allow';
    reason = `Trusted file (${whitelist.source || 'whitelist'} entry)`;
  } else {
    // 3. Profile table; a category missing from it is treated strictly
    action = profile.policy[category] || 'block';
    reason = `${profile.label} profile: ${category} → ${action}`;

    // 4. Auto-quarantine off: hold for a decision instead of quarantining outright
    if (action === 'block' && !autoQuarantine) {
      action = 'ask';
      reason += ' (auto-quarantine off, so you decide)';
    }
  }

  // 5. Raise-only overrides
  for (const o of Array.isArray(opts.overrides) ? opts.overrides : []) {
    if (ACTIONS.includes(o) && rank(o) > rank(action)) {
      action = o;
      reason += `; raised to ${o} by a rule`;
    }
  }

  return { action, reason, floor: false };
}

module.exports = { decide, strictest, rank, ACTIONS, FLOOR_CATEGORIES };
