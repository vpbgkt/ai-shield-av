'use strict';

/**
 * engine/updater.js — freshclam run, result handling and scheduling, with a
 * fake child process and fake signature database (no network, no ClamAV).
 * Output lines are copied from a real freshclam 1.5.4 run.
 */

const { EventEmitter } = require('events');
const { updateDefinitions, parseProgressLine, startAutoUpdate, stopAutoUpdate } = require('./updater');

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  return child;
}

function makeDeps({ before = 28044, after = 28206, ok = true, integrityOk = true } = {}) {
  const child = fakeChild();
  let calls = 0;
  const statusFor = (daily) => ({ ok, detail: `main 63, daily ${daily}`, main: { version: 63 }, daily: { version: daily }, bytecode: { version: 339 } });
  const runs = [];
  const deps = {
    spawnFn: jest.fn(() => child),
    verifyExecutable: () => (integrityOk ? { ok: true } : { ok: false, reason: 'hash mismatch' }),
    getDb: () => ({ prepare: () => ({ run: (k, v) => runs.push([k, v]) }) }),
    reloadClamd: jest.fn(async () => true),
    sigDb: {
      databaseDir: () => 'C:\\AIShield\\resources\\clamav',
      writeFreshclamConfig: jest.fn(() => 'C:\\AIShield\\resources\\clamav\\freshclam.conf'),
      status: () => statusFor(calls++ === 0 ? before : after),
    },
  };
  return { child, deps, runs };
}

const REAL_OUTPUT = [
  'Downloading database patch # 28045...',
  'Time:    0.2s, ETA:  2m 26s [                         ]   24.02KiB/22.36MiB\r' +
  'Time:    3.1s, ETA:  0m 02s [==============>          ]   11.18MiB/22.36MiB\r',
  "Testing database: 'C:\\x\\tmp.b27c00e55d\\daily.cvd' ...",
  'Database test passed.',
  'Thu Dec 10 09:48:42 2026 -> daily.cvd updated (version: 28206, sigs: 355835, f-level: 90, builder: svc.clamav-publisher)',
  'Thu Dec 10 09:48:42 2026 -> main.cvd database is up-to-date (version: 63, sigs: 3287027, f-level: 90, builder: tomjudge)',
  '',
].join('\n');

describe('parseProgressLine()', () => {
  test.each([
    ['Time:    3.1s, ETA:  0m 02s [=====>   ]   11.18MiB/22.36MiB', 50],
    ['Time:    0.2s, ETA:  2m 26s [         ]   24.02KiB/22.36MiB', 0],
    ["Testing database: 'x\\daily.cvd' ...", 95],
    ['daily.cvd updated (version: 28206, sigs: 355835)', 100],
    ['main.cvd database is up-to-date (version: 63)', 100],
  ])('%s → %i%%', (line, percent) => {
    expect(parseProgressLine(line).percent).toBe(percent);
  });

  test('unrelated lines give nothing', () => {
    expect(parseProgressLine('Database test passed.')).toBeNull();
    expect(parseProgressLine('')).toBeNull();
  });
});

describe('updateDefinitions()', () => {
  test('runs freshclam with the generated config, records the real daily version and reloads clamd', async () => {
    const { child, deps, runs } = makeDeps();
    const progress = [];
    const p = updateDefinitions({ onProgress: (x) => progress.push(x) }, deps);
    child.stdout.emit('data', Buffer.from(REAL_OUTPUT));
    child.emit('exit', 0);
    const r = await p;

    expect(deps.spawnFn).toHaveBeenCalledWith(
      'C:\\AIShield\\resources\\clamav\\freshclam.exe',
      ['--stdout', '--config-file=C:\\AIShield\\resources\\clamav\\freshclam.conf', '--datadir=C:\\AIShield\\resources\\clamav'],
      expect.objectContaining({ windowsHide: true })
    );
    expect(r).toMatchObject({ success: true, version: '28206', changed: true });
    expect(r.date).toBe(r.lastUpdate);
    expect(runs).toEqual([['definition_version', '28206'], ['last_definition_update', r.date]]);
    expect(progress.map((x) => x.percent)).toEqual(expect.arrayContaining([0, 50, 95, 100]));
    await new Promise((res) => setImmediate(res));
    expect(deps.reloadClamd).toHaveBeenCalled();
  });

  test('already up to date: success, no clamd reload', async () => {
    const { child, deps } = makeDeps({ before: 28206, after: 28206 });
    const p = updateDefinitions({}, deps);
    child.emit('exit', 0);
    expect(await p).toMatchObject({ success: true, changed: false });
    await new Promise((res) => setImmediate(res));
    expect(deps.reloadClamd).not.toHaveBeenCalled();
  });

  test('freshclam failure keeps the old signatures and reports the error', async () => {
    const { child, deps, runs } = makeDeps();
    const p = updateDefinitions({}, deps);
    child.stdout.emit('data', Buffer.from('ERROR: Can\'t connect to database.clamav.net\n'));
    child.emit('exit', 1);
    const r = await p;
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Can't connect/);
    expect(runs).toEqual([]);
  });

  test('a tampered freshclam.exe is never started', async () => {
    const { deps } = makeDeps({ integrityOk: false });
    const r = await updateDefinitions({}, deps);
    expect(r).toMatchObject({ success: false, integrityFailure: true });
    expect(deps.spawnFn).not.toHaveBeenCalled();
  });

  test('broken database after the run is a failure', async () => {
    const { child, deps } = makeDeps({ ok: false });
    const p = updateDefinitions({}, deps);
    child.emit('exit', 0);
    expect((await p).success).toBe(false);
  });

  test('concurrent calls share one freshclam run', async () => {
    const { child, deps } = makeDeps();
    const a = updateDefinitions({}, deps);
    const b = updateDefinitions({}, deps);
    expect(deps.spawnFn).toHaveBeenCalledTimes(1);
    child.emit('exit', 0);
    expect(await a).toBe(await b);
  });
});

describe('startAutoUpdate()', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { stopAutoUpdate(); jest.useRealTimers(); });

  test('runs after the first delay and then on every interval', async () => {
    const results = [];
    const { child, deps } = makeDeps();
    deps.spawnFn = jest.fn(() => { setTimeout(() => child.emit('exit', 0), 0); return child; });
    startAutoUpdate({ onResult: (r) => results.push(r), firstDelayMs: 1000, intervalMs: 5000 }, deps);

    await jest.advanceTimersByTimeAsync(1001);
    expect(deps.spawnFn).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(5000);
    expect(deps.spawnFn).toHaveBeenCalledTimes(2);
    expect(results.length).toBe(2);
  });
});
