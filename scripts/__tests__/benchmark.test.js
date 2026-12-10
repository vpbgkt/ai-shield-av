'use strict';

const { analyse, markdown, toCorpusFile } = require('../benchmark');

describe('analyse()', () => {
  test('classifies hits and counts what each profile would do', () => {
    const hits = new Map([
      ['c:\\m\\a.exe', 'Win.Trojan.Agent-1'],
      ['c:\\m\\b.exe', 'PUA.Win.Tool.Hacktool-6'],
      ['c:\\m\\c.exe', 'PUA.Win.Packer.Upx-1'],
    ]);
    const a = analyse(hits);
    expect(a.byCategory).toEqual({ malware: 1, hacktool: 1, packed: 1 });
    expect(a.byProfile.home).toEqual({ block: 2, ask: 0, warn: 1, allow: 0 });
    expect(a.byProfile.technician).toEqual({ block: 1, ask: 1, warn: 1, allow: 0 });
    expect(a.rows.find((r) => r.file.endsWith('b.exe')).actions).toEqual({ home: 'block', technician: 'ask' });
  });
});

describe('toCorpusFile()', () => {
  test('maps archive-member reports back to the corpus file', () => {
    const set = new Set(['c:\\m\\tools.zip', 'c:\\m\\x.exe']);
    expect(toCorpusFile('C:\\m\\x.exe', set)).toBe('C:\\m\\x.exe');
    expect(toCorpusFile('C:\\m\\tools.zip/inner/evil.exe', set)).toBe('c:\\m\\tools.zip');
  });
});

describe('markdown()', () => {
  test('reports detection rate, missed samples and blocking false positives', () => {
    const md = markdown({
      label: 'corpus-1', date: '2026-12-10T00:00:00Z', appVersion: '0.1.0-beta.1', signatures: 'main 63, daily 28206',
      malware: {
        total: 4, detected: 3, seconds: 2, byCategory: { malware: 3 },
        byProfile: { home: { block: 3, ask: 0, warn: 0, allow: 0 }, technician: { block: 3, ask: 0, warn: 0, allow: 0 } },
        missed: ['c:\\m\\new-stealer.exe'],
      },
      clean: {
        total: 10, flagged: 1, seconds: 1, byCategory: { hacktool: 1 },
        byProfile: { home: { block: 1, ask: 0, warn: 0, allow: 0 }, technician: { block: 0, ask: 1, warn: 0, allow: 0 } },
        rows: [{ file: 'c:\\c\\UnlockTool.exe', threatName: 'PUA.Win.Tool.Hacktool-6', category: 'hacktool', actions: { home: 'block', technician: 'ask' } }],
      },
    });
    expect(md).toContain('**75.0%**');
    expect(md).toContain('new-stealer.exe');
    expect(md).toContain('| home | **1** | 0 | 0 |');
    expect(md).toContain('`UnlockTool.exe`');
  });
});
