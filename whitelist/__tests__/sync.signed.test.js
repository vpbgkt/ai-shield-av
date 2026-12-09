'use strict';

/**
 * Signed cloud whitelist: what sync accepts and what it does to local entries.
 * Real database (temp %APPDATA% from jest.setup-env.js), no network.
 */

const { initDatabase, closeDatabase, getDb } = require('../../database/init');
const whitelistDb = require('../db');
const sync = require('../sync');
const { generateKeyPair, signEnvelope } = require('../../engine/signed-feed');

const KEY = generateKeyPair();
const OTHER = generateKeyPair();
const h = (c) => c.repeat(64);

function feed(entries, { issuedAt, key = KEY } = {}) {
  return signEnvelope({ type: 'whitelist', entries, ...(issuedAt ? { issuedAt } : {}) }, key.privateKeyPem, 'wl-test');
}

beforeEach(() => {
  initDatabase();
  getDb().prepare("DELETE FROM whitelist WHERE source IN ('cloud', 'user')").run();
  getDb().prepare("DELETE FROM settings WHERE key = 'whitelist_feed_issued_at'").run();
  sync._setTrustedKeys({ 'wl-test': KEY.publicKey });
});

afterEach(() => {
  sync._setTrustedKeys({});
  closeDatabase();
});

describe('parseSignedFeed()', () => {
  test('accepts a correctly signed feed and normalises entries to verified cloud entries', () => {
    const { entries } = sync._parseSignedFeed(feed([{ hash: h('a'), name: ' Odin3 ', vendor: 'Samsung' }]));
    expect(entries).toEqual([{ hash: h('a'), name: 'Odin3', vendor: 'Samsung', source: 'cloud', verified: 1 }]);
  });

  test('rejects an unsigned plain array (the old format)', () => {
    expect(() => sync._parseSignedFeed([{ hash: h('a'), name: 'x' }])).toThrow(/unsigned/);
  });

  test('rejects a feed signed by another key', () => {
    expect(() => sync._parseSignedFeed(feed([], { key: OTHER }))).toThrow(/Signature verification failed/);
  });

  test('rejects a feed when no key is configured (fail closed)', () => {
    sync._setTrustedKeys({});
    expect(() => sync._parseSignedFeed(feed([]))).toThrow(/Untrusted signing key/);
  });

  test('rejects malformed entries', () => {
    expect(() => sync._parseSignedFeed(feed([{ hash: 'short', name: 'x' }]))).toThrow(/malformed entry/);
    expect(() => sync._parseSignedFeed(feed([{ hash: h('A'), name: 'x' }]))).toThrow(/malformed entry/);
    expect(() => sync._parseSignedFeed(feed([{ hash: h('a'), name: '' }]))).toThrow(/malformed entry/);
  });

  test('rejects a feed older than the newest one accepted (replay)', () => {
    getDb().prepare("INSERT INTO settings (key, value) VALUES ('whitelist_feed_issued_at', '2026-12-10T00:00:00.000Z')").run();
    expect(() => sync._parseSignedFeed(feed([], { issuedAt: '2026-11-01T00:00:00.000Z' }))).toThrow(/older whitelist feed/);
    expect(() => sync._parseSignedFeed(feed([], { issuedAt: '2026-12-10T00:00:00.000Z' }))).not.toThrow();
  });
});

describe('replaceCloudEntries()', () => {
  test('adds, updates and revokes cloud entries; never touches user entries', () => {
    whitelistDb.insertEntry({ hash: h('u'), name: 'my tool', source: 'user' });
    expect(whitelistDb.replaceCloudEntries([
      { hash: h('a'), name: 'A', verified: 1 },
      { hash: h('b'), name: 'B', verified: 1 },
    ])).toEqual({ added: 2, updated: 0, removed: 0 });

    // b dropped from the feed (revoked), a renamed, c new; the feed also lists the user's hash
    expect(whitelistDb.replaceCloudEntries([
      { hash: h('a'), name: 'A2', verified: 1 },
      { hash: h('c'), name: 'C', verified: 1 },
      { hash: h('u'), name: 'cloud copy', verified: 1 },
    ])).toEqual({ added: 1, updated: 1, removed: 1 }); // 'u' is skipped: the user's entry wins

    expect(whitelistDb.getEntry(h('b'))).toBeNull();
    expect(whitelistDb.getEntry(h('a'))).toMatchObject({ name: 'A2', source: 'cloud' });
    expect(whitelistDb.getEntry(h('c'))).toMatchObject({ source: 'cloud' });
    expect(whitelistDb.getEntry(h('u'))).toMatchObject({ name: 'my tool', source: 'user' });
  });
});
