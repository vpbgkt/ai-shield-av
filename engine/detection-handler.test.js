'use strict';

/**
 * engine/detection-handler.js with every dependency faked (no disk, no DB).
 */

const { createDetectionHandler, describeOutcome } = require('./detection-handler');

function makeFakes({ whitelistEntry = null, quarantineFails = false } = {}) {
  const rows = new Map();
  let nextId = 1;
  const fakes = {
    getWhitelistEntry: jest.fn(async () => ({ hash: 'h'.repeat(64), entry: whitelistEntry })),
    quarantine: {
      quarantineFile: jest.fn(async () => {
        if (quarantineFails) throw new Error('EBUSY: file is locked');
        return { id: 42, fileHash: 'h'.repeat(64) };
      }),
      restoreFile: jest.fn(async () => {}),
      deleteFile: jest.fn(async () => {}),
    },
    log: {
      record: jest.fn((row) => { const id = nextId++; rows.set(id, { id, ...row, quarantine_id: row.quarantineId, file_hash: row.fileHash, file_path: row.filePath }); return id; }),
      get: jest.fn((id) => rows.get(id) || null),
      markDecided: jest.fn((id, decision) => { const r = rows.get(id); if (r) { r.status = 'decided'; r.user_decision = decision; } }),
    },
    whitelistDb: { insertEntry: jest.fn(), deleteEntry: jest.fn() },
    getProfileId: () => 'home',
    getAutoQuarantine: () => true,
  };
  return { fakes, rows };
}

const TOOL = { filePath: 'C:\\Tools\\UnlockTool.exe', threatName: 'PUA.Win.Tool.Hacktool-6' };
const TROJAN = { filePath: 'C:\\Users\\x\\Downloads\\setup.exe', threatName: 'Win.Trojan.Agent-1' };

describe('handleDetection()', () => {
  test('malware → quarantined, logged as done (home)', async () => {
    const { fakes } = makeFakes();
    const { handleDetection } = createDetectionHandler(fakes);
    const o = await handleDetection(TROJAN);
    expect(o).toMatchObject({ category: 'malware', action: 'block', quarantined: true, quarantineId: 42, pending: false });
    expect(fakes.quarantine.quarantineFile).toHaveBeenCalledWith(
      TROJAN.filePath, TROJAN.threatName, expect.objectContaining({ category: 'malware', action: 'block', source: 'clamav' })
    );
    expect(fakes.log.record).toHaveBeenCalledWith(expect.objectContaining({ status: 'done', profile: 'home' }));
  });

  test('hacktool → blocked for home, held for a decision for technicians', async () => {
    const home = makeFakes();
    const h = await createDetectionHandler(home.fakes).handleDetection(TOOL);
    expect(h).toMatchObject({ action: 'block', pending: false });

    const tech = makeFakes();
    const t = await createDetectionHandler(tech.fakes).handleDetection(TOOL, { profile: 'technician' });
    expect(t).toMatchObject({ action: 'ask', quarantined: true, pending: true });
    expect(tech.fakes.log.record).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', action: 'ask' }));
  });

  test('verified GSM tool (bundled whitelist) → allowed, not quarantined', async () => {
    const { fakes } = makeFakes({ whitelistEntry: { source: 'bundled' } });
    const o = await createDetectionHandler(fakes).handleDetection(TOOL, { profile: 'technician' });
    expect(o).toMatchObject({ action: 'allow', whitelisted: true, quarantined: false });
    expect(fakes.quarantine.quarantineFile).not.toHaveBeenCalled();
  });

  test('whitelisted file that matches malware is still quarantined', async () => {
    const { fakes } = makeFakes({ whitelistEntry: { source: 'user' } });
    const o = await createDetectionHandler(fakes).handleDetection(TROJAN, { profile: 'technician' });
    expect(o).toMatchObject({ action: 'block', floor: true, quarantined: true });
  });

  test('warn → file left in place', async () => {
    const { fakes } = makeFakes();
    const o = await createDetectionHandler(fakes).handleDetection({ filePath: 'a.exe', threatName: 'PUA.Win.Packer.Upx-1' });
    expect(o).toMatchObject({ category: 'packed', action: 'warn', quarantined: false });
    expect(fakes.quarantine.quarantineFile).not.toHaveBeenCalled();
  });

  test('quarantine failure is reported, never thrown, and an ask is not left pending', async () => {
    const { fakes } = makeFakes({ quarantineFails: true });
    const o = await createDetectionHandler(fakes).handleDetection(TOOL, { profile: 'technician' });
    expect(o).toMatchObject({ action: 'ask', quarantined: false, pending: false, quarantineError: 'EBUSY: file is locked' });
  });

  test('a failing log does not break the detection', async () => {
    const { fakes } = makeFakes();
    fakes.log.record = jest.fn(() => { throw new Error('db locked'); });
    const o = await createDetectionHandler(fakes).handleDetection(TROJAN);
    expect(o).toMatchObject({ action: 'block', quarantined: true, detectionId: null });
  });

  test('profile comes from settings when not passed', async () => {
    const { fakes } = makeFakes();
    fakes.getProfileId = () => 'technician';
    const o = await createDetectionHandler(fakes).handleDetection(TOOL);
    expect(o.profile).toBe('technician');
    expect(o.action).toBe('ask');
  });
});

describe('resolveDecision()', () => {
  async function pendingTool() {
    const ctx = makeFakes();
    const handler = createDetectionHandler(ctx.fakes);
    const o = await handler.handleDetection(TOOL, { profile: 'technician' });
    return { ...ctx, handler, id: o.detectionId };
  }

  test('allow → whitelists the hash BEFORE restoring, then marks allowed', async () => {
    const { fakes, handler, id } = await pendingTool();
    const order = [];
    fakes.whitelistDb.insertEntry.mockImplementation(() => order.push('whitelist'));
    fakes.quarantine.restoreFile.mockImplementation(async () => order.push('restore'));
    const r = await handler.resolveDecision(id, 'allow');
    expect(r).toEqual({ success: true, whitelisted: true });
    expect(order).toEqual(['whitelist', 'restore']);
    expect(fakes.whitelistDb.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ source: 'user', name: 'UnlockTool.exe' }));
    expect(fakes.log.markDecided).toHaveBeenCalledWith(id, 'allowed');
  });

  test('allow with a failing restore rolls the whitelist entry back', async () => {
    const { fakes, handler, id } = await pendingTool();
    fakes.quarantine.restoreFile.mockRejectedValue(new Error('Original directory no longer exists'));
    const r = await handler.resolveDecision(id, 'allow');
    expect(r.success).toBe(false);
    expect(fakes.whitelistDb.deleteEntry).toHaveBeenCalled();
    expect(fakes.log.markDecided).not.toHaveBeenCalled();
  });

  test('keep and delete', async () => {
    const a = await pendingTool();
    expect(await a.handler.resolveDecision(a.id, 'keep')).toEqual({ success: true });
    expect(a.fakes.log.markDecided).toHaveBeenCalledWith(a.id, 'kept');

    const b = await pendingTool();
    expect(await b.handler.resolveDecision(b.id, 'delete')).toEqual({ success: true });
    expect(b.fakes.quarantine.deleteFile).toHaveBeenCalledWith(42);
  });

  test('cannot decide twice, and cannot allow malware', async () => {
    const a = await pendingTool();
    await a.handler.resolveDecision(a.id, 'keep');
    expect((await a.handler.resolveDecision(a.id, 'allow')).success).toBe(false);

    const { fakes, rows } = makeFakes();
    const handler = createDetectionHandler(fakes);
    rows.set(9, { id: 9, status: 'pending', category: 'malware', quarantine_id: 1, file_hash: 'x', file_path: 'm.exe' });
    expect(await handler.resolveDecision(9, 'allow')).toEqual({ success: false, error: 'Malware cannot be allowed' });
    expect(fakes.quarantine.restoreFile).not.toHaveBeenCalled();
  });
});

test('describeOutcome() wording', () => {
  expect(describeOutcome({ action: 'block', threatName: 'T', filePath: 'C:\\a\\b.exe' }).title).toBe('Threat blocked');
  expect(describeOutcome({ action: 'ask', category: 'hacktool', filePath: 'b.exe' }).title).toBe('Your decision is needed');
  expect(describeOutcome({ action: 'allow', filePath: 'b.exe' })).toBeNull();
});
