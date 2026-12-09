'use strict';

/**
 * Detection handler end-to-end against the real database, quarantine and
 * whitelist (inside the per-test-file temp %APPDATA% from jest.setup-env.js).
 * Only ClamAV is not involved: detections are fed in directly.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { initDatabase, getDb, closeDatabase } = require('../database/init');
const { handleDetection, resolveDecision } = require('./detection-handler');
const detectionLog = require('./detection-log');
const whitelistDb = require('../whitelist/db');
const { QUARANTINE_DIR } = require('./quarantine');

let dir;

function makeFile(name, content) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return p;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

beforeAll(() => {
  // Guard: never run against a real profile folder.
  expect(QUARANTINE_DIR.startsWith(process.env.AISHIELD_TEST_ROOT)).toBe(true);
});

beforeEach(() => {
  initDatabase();
  const db = getDb();
  db.prepare('DELETE FROM quarantine').run();
  db.prepare('DELETE FROM detections').run();
  db.prepare("DELETE FROM whitelist WHERE source = 'user'").run();
  db.prepare("UPDATE settings SET value = '1' WHERE key = 'auto_quarantine'").run();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'detect-int-'));
});

afterEach(() => {
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('malware is quarantined and logged (home and technician)', async () => {
  for (const profile of ['home', 'technician']) {
    const f = makeFile(`trojan-${profile}.exe`, `evil-${profile}`);
    const o = await handleDetection({ filePath: f, threatName: 'Win.Trojan.Agent-1' }, { profile });
    expect(o).toMatchObject({ category: 'malware', action: 'block', quarantined: true, pending: false });
    expect(fs.existsSync(f)).toBe(false);

    const q = getDb().prepare('SELECT category, severity, action, source FROM quarantine WHERE id = ?').get(o.quarantineId);
    expect(q).toEqual({ category: 'malware', severity: 'high', action: 'block', source: 'clamav' });
    expect(detectionLog.get(o.detectionId)).toMatchObject({ status: 'done', profile, action: 'block' });
  }
});

test('technician: unknown GSM tool is held; "allow" restores it and trusts it from now on', async () => {
  const content = 'unlock-tool-binary';
  const f = makeFile('UnlockTool.exe', content);

  const o = await handleDetection({ filePath: f, threatName: 'PUA.Win.Tool.Hacktool-6' }, { profile: 'technician' });
  expect(o).toMatchObject({ category: 'hacktool', action: 'ask', quarantined: true, pending: true });
  expect(fs.existsSync(f)).toBe(false);
  expect(detectionLog.listPending().map((r) => r.id)).toEqual([o.detectionId]);

  const r = await resolveDecision(o.detectionId, 'allow');
  expect(r).toEqual({ success: true, whitelisted: true });
  expect(fs.readFileSync(f, 'utf8')).toBe(content);
  expect(whitelistDb.getEntry(sha256(content))).toMatchObject({ source: 'user', name: 'UnlockTool.exe' });
  expect(detectionLog.listPending()).toEqual([]);

  // Seen again (e.g. the restore's own file event): now trusted → allowed, untouched
  const again = await handleDetection({ filePath: f, threatName: 'PUA.Win.Tool.Hacktool-6' }, { profile: 'technician' });
  expect(again).toMatchObject({ action: 'allow', whitelisted: true, quarantined: false });
  expect(fs.existsSync(f)).toBe(true);
});

test('home: the same tool is blocked outright', async () => {
  const f = makeFile('UnlockTool.exe', 'unlock-tool-binary-2');
  const o = await handleDetection({ filePath: f, threatName: 'PUA.Win.Tool.Hacktool-6' }, { profile: 'home' });
  expect(o).toMatchObject({ action: 'block', quarantined: true, pending: false });
});

test('a trusted (whitelisted) file that matches malware is still quarantined', async () => {
  const content = 'trojanized-tool';
  const f = makeFile('tool.exe', content);
  whitelistDb.insertEntry({ hash: sha256(content), name: 'tool.exe', source: 'user' });
  const o = await handleDetection({ filePath: f, threatName: 'Win.Infostealer.Redline-1' }, { profile: 'technician' });
  expect(o).toMatchObject({ category: 'malware', action: 'block', floor: true, quarantined: true });
});

test('"delete" removes the held file for good; "keep" leaves it quarantined', async () => {
  const a = await handleDetection({ filePath: makeFile('a.exe', 'adware-a'), threatName: 'PUA.Win.Adware.X-1' }, { profile: 'home' });
  expect(a.action).toBe('ask');
  const qPath = getDb().prepare('SELECT quarantine_path FROM quarantine WHERE id = ?').get(a.quarantineId).quarantine_path;
  expect((await resolveDecision(a.detectionId, 'delete')).success).toBe(true);
  expect(fs.existsSync(qPath)).toBe(false);
  expect(getDb().prepare('SELECT COUNT(*) AS n FROM quarantine WHERE id = ?').get(a.quarantineId).n).toBe(0);

  const b = await handleDetection({ filePath: makeFile('b.exe', 'adware-b'), threatName: 'PUA.Win.Adware.X-1' }, { profile: 'home' });
  expect((await resolveDecision(b.detectionId, 'keep')).success).toBe(true);
  expect(getDb().prepare('SELECT COUNT(*) AS n FROM quarantine WHERE id = ?').get(b.quarantineId).n).toBe(1);
  expect(detectionLog.get(b.detectionId)).toMatchObject({ status: 'decided', user_decision: 'kept' });
});

test('handling a held file on the Quarantine page closes its pending decision', async () => {
  const o = await handleDetection({ filePath: makeFile('c.exe', 'adware-c'), threatName: 'PUA.Win.Adware.X-1' }, { profile: 'home' });
  expect(detectionLog.closePendingForQuarantine(o.quarantineId, 'deleted')).toBe(1);
  expect(detectionLog.listPending()).toEqual([]);
});

test('auto-quarantine off: hacking tool for home is held for a decision instead', async () => {
  getDb().prepare("UPDATE settings SET value = '0' WHERE key = 'auto_quarantine'").run();
  const o = await handleDetection({ filePath: makeFile('d.exe', 'tool-d'), threatName: 'PUA.Win.Tool.Hacktool-6' }, { profile: 'home' });
  expect(o).toMatchObject({ action: 'ask', pending: true });
});
