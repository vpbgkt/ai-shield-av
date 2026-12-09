'use strict';

const Database = require('better-sqlite3');
const { parseRegQuery, applyInstallChoice } = require('../install-choice');

function settingsDb(rows = {}) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const ins = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries({ user_profile: 'home', defender_mode: 'coexist', profile_source: 'default', install_choice_stamp: '', ...rows })) {
    ins.run(k, v);
  }
  return db;
}

function settings(db) {
  return Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
}

describe('parseRegQuery()', () => {
  test('reads REG_SZ and REG_DWORD values from reg.exe output', () => {
    const out = [
      '',
      'HKEY_LOCAL_MACHINE\\SOFTWARE\\AIShieldAV',
      '    InstallProfile    REG_SZ    technician',
      '    DefenderMode    REG_SZ    replace',
      '    InstallStamp    REG_SZ    20261209120000-42',
      '    DefenderReplaced    REG_DWORD    0x1',
      '',
    ].join('\r\n');
    expect(parseRegQuery(out)).toEqual({
      InstallProfile: 'technician',
      DefenderMode: 'replace',
      InstallStamp: '20261209120000-42',
      DefenderReplaced: '0x1',
    });
  });

  test('empty / garbage output → {}', () => {
    expect(parseRegQuery('')).toEqual({});
    expect(parseRegQuery('ERROR: The system was unable to find the specified registry key')).toEqual({});
  });
});

describe('applyInstallChoice()', () => {
  test('applies a new installer choice once, including consent for replace', () => {
    const db = settingsDb();
    const choice = { profile: 'technician', defenderMode: 'replace', stamp: 's1' };
    expect(applyInstallChoice(db, choice)).toBe(true);
    expect(settings(db)).toMatchObject({
      user_profile: 'technician',
      defender_mode: 'replace',
      profile_source: 'installer',
      install_choice_stamp: 's1',
      defender_consent: '1',
    });
    // same stamp again: no change (user edits in Settings must survive restarts)
    db.prepare("UPDATE settings SET value = 'home' WHERE key = 'user_profile'").run();
    expect(applyInstallChoice(db, choice)).toBe(false);
    expect(settings(db).user_profile).toBe('home');
  });

  test('a re-install (new stamp) applies again and withdraws consent for coexist', () => {
    const db = settingsDb({ install_choice_stamp: 's1', defender_consent: '1', defender_mode: 'replace', user_profile: 'technician' });
    expect(applyInstallChoice(db, { profile: 'technician', defenderMode: 'coexist', stamp: 's2' })).toBe(true);
    expect(settings(db)).toMatchObject({ defender_mode: 'coexist', defender_consent: '0', install_choice_stamp: 's2' });
  });

  test('home profile can never be in replace mode', () => {
    const db = settingsDb();
    applyInstallChoice(db, { profile: 'home', defenderMode: 'replace', stamp: 's3' });
    expect(settings(db)).toMatchObject({ user_profile: 'home', defender_mode: 'coexist', defender_consent: '0' });
  });

  test('no choice (dev build / old installer) changes nothing', () => {
    const db = settingsDb();
    expect(applyInstallChoice(db, null)).toBe(false);
    expect(applyInstallChoice(db, { profile: 'home', defenderMode: 'coexist', stamp: '' })).toBe(false);
    expect(settings(db).profile_source).toBe('default');
  });
});
