'use strict';

/**
 * electron/install-choice.js — apply the profile chosen in the installer.
 *
 * The installer (installer/setup.iss) asks "Home user" or "GSM / phone
 * technician" (+ optional "Replace Microsoft Defender") and writes:
 *
 *   HKLM\SOFTWARE\AIShieldAV
 *     InstallProfile  REG_SZ  home | technician
 *     DefenderMode    REG_SZ  coexist | replace
 *     InstallStamp    REG_SZ  unique per install run
 *
 * On start the app copies those into settings ONCE per install run (tracked by
 * install_choice_stamp), so a later change in Settings is not overwritten on
 * every launch, but re-running the installer applies the new choice.
 */

const { execFileSync } = require('child_process');
const { normalizeProfile } = require('../engine/profiles');

const REG_KEY = 'HKLM\\SOFTWARE\\AIShieldAV';

/**
 * Parse `reg query` output into { name: value } for REG_SZ / REG_DWORD values.
 *
 * @param {string} output
 * @returns {Record<string, string>}
 */
function parseRegQuery(output) {
  const values = {};
  for (const line of String(output || '').split(/\r?\n/)) {
    const m = /^\s+(\S+)\s+(REG_SZ|REG_DWORD|REG_EXPAND_SZ)\s+(.*?)\s*$/.exec(line);
    if (m) values[m[1]] = m[3];
  }
  return values;
}

/**
 * Read the installer's choice from the registry.
 *
 * @returns {{ profile: string, defenderMode: string, stamp: string } | null}
 *   null when the installer wrote nothing (dev build, portable copy, old installer)
 */
function readInstallChoice() {
  let out;
  try {
    out = execFileSync('reg.exe', ['query', REG_KEY], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  } catch (_) {
    return null; // key missing or not Windows
  }
  const v = parseRegQuery(out);
  if (!v.InstallProfile || !v.InstallStamp) return null;
  return {
    profile: normalizeProfile(String(v.InstallProfile).toLowerCase()),
    defenderMode: String(v.DefenderMode).toLowerCase() === 'replace' ? 'replace' : 'coexist',
    stamp: String(v.InstallStamp),
  };
}

/**
 * Copy a new installer choice into settings.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {{ profile: string, defenderMode: string, stamp: string } | null} choice
 * @returns {boolean} true when settings were changed
 */
function applyInstallChoice(db, choice) {
  if (!choice || !choice.stamp) return false;

  const row = db.prepare("SELECT value FROM settings WHERE key = 'install_choice_stamp'").get();
  if (row && row.value === choice.stamp) return false; // already applied

  // Only technicians can replace Defender; the installer enforces it too.
  const defenderMode = choice.profile === 'technician' && choice.defenderMode === 'replace' ? 'replace' : 'coexist';

  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  db.transaction(() => {
    upsert.run('user_profile', choice.profile);
    upsert.run('defender_mode', defenderMode);
    upsert.run('profile_source', 'installer');
    upsert.run('install_choice_stamp', choice.stamp);
    // Ticking "Replace Microsoft Defender" in the installer, under its warning,
    // is the user's explicit consent; any other choice withdraws it.
    upsert.run('defender_consent', defenderMode === 'replace' ? '1' : '0');
  })();
  return true;
}

module.exports = { readInstallChoice, applyInstallChoice, parseRegQuery, REG_KEY };
