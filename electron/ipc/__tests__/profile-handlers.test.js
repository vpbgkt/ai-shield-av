'use strict';

/**
 * electron/ipc/profile-handlers.js — profile switching and the decision queue,
 * with an in-memory settings DB and faked engine modules (no disk, no PowerShell).
 */

jest.mock('electron', () => ({ app: { getPath: () => require('os').tmpdir() } }), { virtual: true });

const Database = require('better-sqlite3');
const { register, MAX_USER_ENTRIES_UNLICENSED } = require('../profile-handlers');

function setup({ settings = {}, license = { status: 'inactive' }, userEntries = 0 } = {}) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const ins = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries({ user_profile: 'home', defender_mode: 'coexist', profile_source: 'default', ...settings })) {
    ins.run(k, v);
  }

  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  const sent = [];
  const win = { isDestroyed: () => false, webContents: { send: (ch, p) => sent.push([ch, p]) } };
  const fakes = {
    detectionHandler: { resolveDecision: jest.fn(async () => ({ success: true, whitelisted: true })) },
    detectionLog: { listPending: jest.fn(() => [{ id: 1 }]), listRecent: jest.fn(() => []) },
    firstRun: { restoreDefender: jest.fn(async () => ({ success: true })) },
    whitelistDb: { countUserEntries: jest.fn(() => userEntries) },
  };

  register(ipcMain, {
    getDb: () => db,
    getMainWindow: () => win,
    getLicense: () => license,
    getDetectionHandler: () => fakes.detectionHandler,
    getDetectionLog: () => fakes.detectionLog,
    getFirstRun: () => fakes.firstRun,
    getWhitelistDb: () => fakes.whitelistDb,
  });

  const call = (ch, arg) => handlers[ch]({}, arg);
  const get = (k) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) || {}).value;
  return { call, get, fakes, sent };
}

describe('profile:get / profile:set', () => {
  test('get returns the state and both profiles', async () => {
    const { call } = setup();
    const s = await call('profile:get');
    expect(s).toMatchObject({ profile: 'home', defenderMode: 'coexist', profileSource: 'default' });
    expect(s.profiles.map((p) => p.id)).toEqual(['home', 'technician']);
  });

  test('switching to technician keeps Defender on and records the user choice', async () => {
    const { call, get, fakes } = setup();
    const r = await call('profile:set', { profile: 'technician' });
    expect(r).toEqual({ success: true, profile: 'technician', defenderMode: 'coexist' });
    expect(get('user_profile')).toBe('technician');
    expect(get('profile_source')).toBe('user');
    expect(fakes.firstRun.restoreDefender).not.toHaveBeenCalled();
  });

  test('technician → replace needs consent and re-arms first-run setup', async () => {
    const { call, get } = setup({ settings: { user_profile: 'technician', defender_consent: '1' } });
    const r = await call('profile:set', { profile: 'technician', defenderMode: 'replace' });
    expect(r.needsConsent).toBe(true);
    expect(get('defender_mode')).toBe('replace');
    expect(get('defender_consent')).toBe('0');
    expect(get('first_run_complete')).toBe('0');
  });

  test('leaving replace (or switching to home) restores Defender', async () => {
    const a = setup({ settings: { user_profile: 'technician', defender_mode: 'replace' } });
    const r = await a.call('profile:set', { profile: 'technician', defenderMode: 'coexist' });
    expect(r.restore).toEqual({ success: true });
    expect(a.fakes.firstRun.restoreDefender).toHaveBeenCalledTimes(1);

    const b = setup({ settings: { user_profile: 'technician', defender_mode: 'replace' } });
    const r2 = await b.call('profile:set', { profile: 'home', defenderMode: 'replace' });
    expect(r2.defenderMode).toBe('coexist'); // home can never replace Defender
    expect(b.fakes.firstRun.restoreDefender).toHaveBeenCalledTimes(1);
  });

  test('unknown profile is rejected', async () => {
    const { call, get } = setup();
    expect((await call('profile:set', { profile: 'admin' })).success).toBe(false);
    expect(get('user_profile')).toBe('home');
  });
});

describe('detections:*', () => {
  test('pending lists the queue', async () => {
    const { call } = setup();
    expect(await call('detections:pending')).toEqual([{ id: 1 }]);
  });

  test('resolve forwards the decision and notifies the renderer', async () => {
    const { call, fakes, sent } = setup({ license: { status: 'active' } });
    const r = await call('detections:resolve', { id: '7', decision: 'allow' });
    expect(r).toEqual({ success: true, whitelisted: true });
    expect(fakes.detectionHandler.resolveDecision).toHaveBeenCalledWith(7, 'allow', { addToWhitelist: true });
    expect(sent).toContainEqual(['detections:pending-changed', { reason: 'resolved' }]);
  });

  test('allow without a license respects the user whitelist cap', async () => {
    const { call, fakes } = setup({ userEntries: MAX_USER_ENTRIES_UNLICENSED });
    const r = await call('detections:resolve', { id: 3, decision: 'allow' });
    expect(fakes.detectionHandler.resolveDecision).toHaveBeenCalledWith(3, 'allow', { addToWhitelist: false });
    expect(r.note).toMatch(/not added to the whitelist/);
  });

  test('unknown decision is rejected', async () => {
    const { call, fakes } = setup();
    expect((await call('detections:resolve', { id: 1, decision: 'nuke' })).success).toBe(false);
    expect(fakes.detectionHandler.resolveDecision).not.toHaveBeenCalled();
  });
});
