'use strict';

/**
 * engine/profiles.js — the user profiles and what each one means.
 *
 * Chosen in the installer ("Home user" / "GSM / phone technician"), stored in
 * the `user_profile` setting, changeable in Settings. Everything that differs
 * between profiles lives here so behaviour is easy to review in one place.
 *
 * `policy` maps a threat category (engine/threat-classifier.js) to an action
 * (engine/policy.js). malware / test / unknown are NOT listed: they are always
 * blocked for every profile (the policy floor).
 */

const PROFILES = Object.freeze({
  home: Object.freeze({
    id: 'home',
    label: 'Home user',
    description: 'Strict protection. Hacking and cracking tools are blocked.',
    policy: Object.freeze({
      hacktool: 'block',
      adware: 'ask',
      heuristic: 'ask',
      packed: 'warn',
    }),
  }),
  technician: Object.freeze({
    id: 'technician',
    label: 'GSM / phone technician',
    description:
      'For phone repair shops. Flashing, unlock and box tools are not blocked: verified tools are ' +
      'allowed, unknown ones are held and you decide. Real malware is still always blocked.',
    policy: Object.freeze({
      hacktool: 'ask',
      adware: 'ask',
      heuristic: 'warn',
      packed: 'warn',
    }),
  }),
});

const DEFAULT_PROFILE = 'home';
const PROFILE_IDS = Object.freeze(Object.keys(PROFILES));

/** Return a valid profile id; anything unknown falls back to the strict default. */
function normalizeProfile(id) {
  return Object.prototype.hasOwnProperty.call(PROFILES, id) ? id : DEFAULT_PROFILE;
}

/** Return the profile definition for an id (strict default when unknown). */
function getProfile(id) {
  return PROFILES[normalizeProfile(id)];
}

/**
 * Read the active profile from the settings table. Falls back to the strict
 * default when the database is unavailable (e.g. the background service).
 *
 * @param {import('better-sqlite3').Database} [db]
 * @returns {string} profile id
 */
function getActiveProfileId(db) {
  try {
    const database = db || require('../database/init').getDb();
    const row = database.prepare("SELECT value FROM settings WHERE key = 'user_profile'").get();
    return normalizeProfile(row && row.value);
  } catch (_) {
    return DEFAULT_PROFILE;
  }
}

module.exports = { PROFILES, PROFILE_IDS, DEFAULT_PROFILE, normalizeProfile, getProfile, getActiveProfileId };
