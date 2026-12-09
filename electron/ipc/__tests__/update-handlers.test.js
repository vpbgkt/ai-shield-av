'use strict';

/**
 * electron/ipc/update-handlers.js with a fake updater (no network, no installer).
 */

const os = require('os');
const { register } = require('../update-handlers');

const LATEST = { version: '0.2.0', installer: { name: 'x.exe', url: 'https://x', sha256: 'a'.repeat(64), size: 3 }, notesUrl: '' };

function setup({ available = true, verifyOk = true, autoSetting = '1' } = {}) {
  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  const sent = [];
  const win = { isDestroyed: () => false, webContents: { send: (c, p) => sent.push([c, p]) } };
  const app = { getVersion: () => '0.1.0', getPath: () => os.tmpdir(), quit: jest.fn() };
  const updater = {
    checkForUpdate: jest.fn(async () => (available
      ? { available: true, currentVersion: '0.1.0', latest: LATEST, checkedAt: 'now', skipped: [] }
      : { available: false, currentVersion: '0.1.0', checkedAt: 'now', skipped: [] })),
    downloadUpdate: jest.fn(async (_latest, _dir, { onProgress }) => { onProgress({ received: 3, total: 3 }); return 'C:\\tmp\\x.exe'; }),
    verifyDownloadedFile: jest.fn(async () => verifyOk),
  };
  const spawnInstaller = jest.fn();
  const db = { prepare: () => ({ get: () => ({ value: autoSetting }) }) };
  const api = register(ipcMain, {
    app, getDb: () => db, getMainWindow: () => win, updater, spawnInstaller,
    config: { maxInstallerBytes: 10, checkIntervalMs: 1000 }, trustedKeys: { k: 'x' },
  });
  const call = (ch) => handlers[ch]({});
  return { call, updater, spawnInstaller, app, sent, api };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('check → download → install runs the verified installer and quits', async () => {
  const { call, updater, spawnInstaller, app, sent } = setup();
  expect((await call('update:check')).latest.version).toBe('0.2.0');
  expect(await call('update:download')).toEqual({ success: true });
  expect(sent).toContainEqual(['update:progress', { received: 3, total: 3 }]);
  expect(await call('update:install')).toEqual({ success: true });
  expect(updater.verifyDownloadedFile).toHaveBeenCalledWith('C:\\tmp\\x.exe', LATEST);
  expect(spawnInstaller).toHaveBeenCalledWith('C:\\tmp\\x.exe');
  jest.advanceTimersByTime(2000);
  expect(app.quit).toHaveBeenCalled();
});

test('download needs a successful check; install needs a download', async () => {
  const { call } = setup({ available: false });
  expect((await call('update:download')).success).toBe(false);
  expect((await call('update:install')).success).toBe(false);
});

test('an installer that changed on disk is never run', async () => {
  const { call, spawnInstaller, app } = setup({ verifyOk: false });
  await call('update:check');
  await call('update:download');
  const r = await call('update:install');
  expect(r.success).toBe(false);
  expect(r.error).toMatch(/changed on disk/);
  expect(spawnInstaller).not.toHaveBeenCalled();
  expect(app.quit).not.toHaveBeenCalled();
});

test('check errors are reported, not thrown', async () => {
  const { call, updater } = setup();
  updater.checkForUpdate.mockRejectedValueOnce(new Error('HTTP 404'));
  expect(await call('update:check')).toMatchObject({ available: false, error: 'HTTP 404' });
});

test('automatic check notifies when an update exists, and respects the setting', async () => {
  const on = setup();
  on.api.startAutoCheck();
  await jest.advanceTimersByTimeAsync(2 * 60 * 1000 + 10);
  expect(on.sent).toContainEqual(['update:available', { version: '0.2.0', notesUrl: '' }]);
  on.api.stop();

  const off = setup({ autoSetting: '0' });
  off.api.startAutoCheck();
  await jest.advanceTimersByTimeAsync(2 * 60 * 1000 + 10);
  expect(off.updater.checkForUpdate).not.toHaveBeenCalled();
  off.api.stop();
});
