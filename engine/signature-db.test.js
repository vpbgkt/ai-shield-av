'use strict';

/**
 * engine/signature-db.js against real files in a temp folder.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { readHeader, findDatabase, status, writeFreshclamConfig } = require('./signature-db');

let dir;

/** A minimal .cvd/.cld: real 512-byte header + some body. */
function writeDb(name, version, { sigs = 100, body = 'x'.repeat(64) } = {}) {
  const header = `ClamAV-VDB:10 Dec 2026 09-48 +0000:${version}:${sigs}:90:md5:sig:builder:1765360122`.padEnd(512, ' ');
  fs.writeFileSync(path.join(dir, name), header + body, 'latin1');
}

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigdb-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('readHeader parses version, signature count and build time', () => {
  writeDb('daily.cvd', 28206, { sigs: 355835 });
  expect(readHeader(path.join(dir, 'daily.cvd'))).toEqual({ version: 28206, signatures: 355835, builtAt: '10 Dec 2026 09-48 +0000' });
});

test('readHeader rejects files that are not ClamAV databases', () => {
  fs.writeFileSync(path.join(dir, 'daily.cvd'), 'MZ not a database');
  expect(readHeader(path.join(dir, 'daily.cvd'))).toBeNull();
  expect(readHeader(path.join(dir, 'missing.cvd'))).toBeNull();
});

test('a .cld (after incremental updates) counts as present', () => {
  writeDb('main.cvd', 63);
  writeDb('daily.cld', 28206);
  const s = status(dir);
  expect(s.ok).toBe(true);
  expect(s.daily.file.endsWith('daily.cld')).toBe(true);
  expect(s.detail).toBe('main 63, daily 28206');
});

test('when both .cvd and .cld exist, the newer one wins', () => {
  writeDb('daily.cvd', 28044);
  writeDb('daily.cld', 28206);
  expect(findDatabase('daily', dir).version).toBe(28206);
});

test('missing or empty required databases are reported', () => {
  writeDb('main.cvd', 63);
  fs.writeFileSync(path.join(dir, 'daily.cvd'), '');
  const s = status(dir);
  expect(s.ok).toBe(false);
  expect(s.detail).toMatch(/daily\.cvd\/\.cld/);
});

test('removeDuplicates keeps the newer of .cvd/.cld (after an app update)', () => {
  const { removeDuplicates } = require('./signature-db');
  writeDb('daily.cvd', 28044); // bundled, build day
  writeDb('daily.cld', 28206); // freshclam, newer
  writeDb('main.cld', 62);     // stale .cld
  writeDb('main.cvd', 63);     // newer bundled .cvd
  writeDb('bytecode.cvd', 339);
  const removed = removeDuplicates(dir).map((f) => path.basename(f)).sort();
  expect(removed).toEqual(['daily.cvd', 'main.cld']);
  expect(fs.readdirSync(dir).sort()).toEqual(['bytecode.cvd', 'daily.cld', 'main.cvd']);
});

test('freshclam.conf points at the database folder and has no "Example" line', () => {
  const file = writeFreshclamConfig(dir);
  const conf = fs.readFileSync(file, 'utf8');
  expect(conf).toContain(`DatabaseDirectory ${dir}`);
  expect(conf).toContain('DatabaseMirror database.clamav.net');
  expect(conf).not.toMatch(/^Example/m);
});
