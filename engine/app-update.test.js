'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');

const { checkForUpdate, downloadUpdate, verifyDownloadedFile } = require('./app-update');
const { generateKeyPair, signEnvelope } = require('./signed-feed');

const KEY = generateKeyPair();
const EVIL = generateKeyPair();
const TRUST = { 'rel-test': KEY.publicKey };
const CONFIG = {
  releasesUrl: 'https://api.example/releases',
  manifestPattern: /^release-\d+\.\d+\.\d+(?:-beta\.\d+)?\.json$/,
};

const INSTALLER = Buffer.from('MZ fake installer bytes');
const SHA = crypto.createHash('sha256').update(INSTALLER).digest('hex');

function manifest(version, { key = KEY, sha256 = SHA, size = INSTALLER.length } = {}) {
  return signEnvelope({
    type: 'release',
    version,
    installer: { name: `AIShieldAV-Setup-${version}.exe`, url: `https://dl.example/${version}.exe`, sha256, size },
    notesUrl: `https://github.com/x/y/releases/tag/v${version}`,
  }, key.privateKeyPem, 'rel-test');
}

/** Fake network: a releases listing + one signed manifest per release. */
function network(releases) {
  const files = {};
  const listing = releases.map(({ version, env }) => {
    const url = `https://dl.example/release-${version}.json`;
    files[url] = env || manifest(version);
    return { tag_name: `v${version}`, draft: false, assets: [{ name: `release-${version}.json`, browser_download_url: url }] };
  });
  return async (url) => {
    if (url === CONFIG.releasesUrl) return listing;
    if (files[url]) return files[url];
    throw new Error(`404 ${url}`);
  };
}

const check = (currentVersion, releases, trustedKeys = TRUST) =>
  checkForUpdate({ currentVersion, trustedKeys, config: CONFIG, getJson: network(releases) });

describe('checkForUpdate()', () => {
  test('offers the newest stable release to a stable build', async () => {
    const r = await check('0.1.0', [{ version: '0.2.0' }, { version: '0.1.5' }, { version: '0.3.0-beta.1' }]);
    expect(r.available).toBe(true);
    expect(r.latest.version).toBe('0.2.0'); // the beta is not offered to stable users
    expect(r.latest.installer).toMatchObject({ sha256: SHA, size: INSTALLER.length });
  });

  test('a beta build is offered newer betas and stables', async () => {
    const r = await check('0.1.0-beta.1', [{ version: '0.1.0-beta.2' }, { version: '0.1.0' }]);
    expect(r.latest.version).toBe('0.1.0');
    const r2 = await check('0.1.0-beta.1', [{ version: '0.1.0-beta.3' }]);
    expect(r2.latest.version).toBe('0.1.0-beta.3');
  });

  test('nothing newer → not available', async () => {
    const r = await check('0.2.0', [{ version: '0.2.0' }, { version: '0.1.9' }]);
    expect(r.available).toBe(false);
  });

  test('a manifest signed by another key is skipped, never offered', async () => {
    const r = await check('0.1.0', [{ version: '9.9.9', env: manifest('9.9.9', { key: EVIL }) }, { version: '0.1.1' }]);
    expect(r.latest.version).toBe('0.1.1');
    expect(r.skipped.join(' ')).toMatch(/Signature verification failed/);
  });

  test('a manifest whose payload was edited is skipped', async () => {
    const env = manifest('5.0.0');
    const p = JSON.parse(Buffer.from(env.payload, 'base64').toString());
    p.installer.url = 'https://evil.example/x.exe';
    const forged = { ...env, payload: Buffer.from(JSON.stringify(p)).toString('base64') };
    const r = await check('0.1.0', [{ version: '5.0.0', env: forged }]);
    expect(r.available).toBe(false);
  });

  test('no release key configured → fail closed without any network call', async () => {
    const getJson = jest.fn();
    const r = await checkForUpdate({ currentVersion: '0.1.0', trustedKeys: {}, config: CONFIG, getJson });
    expect(r.available).toBe(false);
    expect(getJson).not.toHaveBeenCalled();
  });
});

describe('downloadUpdate()', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const latest = { version: '0.2.0', installer: { name: 'AIShieldAV-Setup-0.2.0.exe', url: 'https://dl.example/x', sha256: SHA, size: INSTALLER.length } };

  test('saves the installer when it matches the signed hash', async () => {
    const progress = [];
    const p = await downloadUpdate(latest, dir, { getStream: async () => Readable.from([INSTALLER]), onProgress: (x) => progress.push(x) });
    expect(fs.readFileSync(p).equals(INSTALLER)).toBe(true);
    expect(progress.at(-1)).toEqual({ received: INSTALLER.length, total: INSTALLER.length });
    expect(await verifyDownloadedFile(p, latest)).toBe(true);
  });

  test('rejects a different file and leaves nothing behind', async () => {
    const other = Buffer.from('MZ evil installer bytes');
    await expect(downloadUpdate(latest, dir, { getStream: async () => Readable.from([other]) })).rejects.toThrow(/does not match the signed release/);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  test('rejects a download larger than the signed size', async () => {
    const big = Buffer.concat([INSTALLER, Buffer.from('extra')]);
    await expect(downloadUpdate(latest, dir, { getStream: async () => Readable.from([big]) })).rejects.toThrow(/larger than the signed size/);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  test('verifyDownloadedFile catches a file changed after download', async () => {
    const p = await downloadUpdate(latest, dir, { getStream: async () => Readable.from([INSTALLER]) });
    fs.writeFileSync(p, Buffer.from('MZ swapped bytes on disk!'));
    expect(await verifyDownloadedFile(p, latest)).toBe(false);
  });
});
