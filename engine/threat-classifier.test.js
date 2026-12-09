'use strict';

const { classify, CATEGORIES, SEVERITIES } = require('./threat-classifier');

describe('classify() — real detection names', () => {
  test.each([
    // ClamAV malware
    ['Win.Trojan.Agent-1234567-0',            'malware',   'high'],
    ['Win.Malware.Razy-9851204-0',            'malware',   'high'],
    ['Win.Ransomware.Lockbit-9958301-0',      'malware',   'critical'],
    ['Win.Virus.Sality-1',                    'malware',   'critical'],
    ['Win.Worm.Mydoom-1',                     'malware',   'high'],
    ['Win.Exploit.CVE_2017_11882-6355155-1',  'malware',   'high'],
    ['Win.Infostealer.Redline-9940000-0',     'malware',   'high'],
    ['Win.Coinminer.Generic-7151250-0',       'malware',   'high'],
    ['Doc.Dropper.Agent-6391452-0',           'malware',   'high'],
    ['Html.Phishing.Bank-1',                  'malware',   'high'],
    // Win.Packed.* in the main DB are malware families, NOT "just packed"
    ['Win.Packed.Razy-9839339-0',             'malware',   'high'],
    // Our own detector / Microsoft-style names
    ['Virus:Win32/Expiro.EK!MTB',             'malware',   'critical'],
    ['Trojan:Win32/Wacatac.B!ml',             'malware',   'high'],
    ['Ransom:Win32/StopCrypt',                'malware',   'critical'],
    ['HackTool:Win32/Crack',                  'hacktool',  'medium'],
    ['PUA:Win32/Presenoker',                  'adware',    'low'],
    // PUA: the GSM-tool territory
    ['PUA.Win.Tool.Hacktool-6',               'hacktool',  'medium'],
    ['PUA.Win.Tool.Keygen-1',                 'hacktool',  'medium'],
    ['PUA.Win.Tool.RemoteAdmin-1',            'hacktool',  'medium'],
    ['PUA.Win.Trojan.Generic-1',              'hacktool',  'medium'],
    ['PUA.Win.Packer.Upx-1',                  'packed',    'low'],
    ['PUA.Win.Adware.Opencandy-1',            'adware',    'low'],
    ['PUA.Win.Downware.Installcore-1',        'adware',    'low'],
    ['Win.Tool.Mimikatz-6',                   'hacktool',  'medium'],
    // Heuristics
    ['Heuristics.Broken.Executable',          'heuristic', 'medium'],
    ['Heuristics.Phishing.Email.SpoofedDomain', 'heuristic', 'medium'],
    // Test files
    ['Eicar-Signature',                       'test',      'high'],
    ['Win.Test.EICAR_HDB-1',                  'test',      'high'],
    ['Clamav.Test.File-6',                    'test',      'high'],
    // Fail safe
    ['Unknown Threat',                        'unknown',   'high'],
    ['',                                      'unknown',   'high'],
    ['Win.Weird.Thing-1',                     'unknown',   'high'],
  ])('%s → %s / %s', (name, category, severity) => {
    const r = classify(name);
    expect(r.category).toBe(category);
    expect(r.severity).toBe(severity);
  });

  test('source "expiro" is always critical malware', () => {
    expect(classify('anything', 'expiro')).toMatchObject({ category: 'malware', severity: 'critical', family: 'Expiro' });
  });

  test('always returns a known category and severity', () => {
    for (const name of ['x', '...', 'PUA', 'PUA.', 'Win.', ':', 'a:b/c', 'Heuristics']) {
      const r = classify(name);
      expect(CATEGORIES).toContain(r.category);
      expect(SEVERITIES).toContain(r.severity);
    }
  });
});
