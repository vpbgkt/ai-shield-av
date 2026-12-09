'use strict';

const fc = require('fast-check');
const { decide, ACTIONS, rank, strictest } = require('./policy');
const { PROFILE_IDS } = require('./profiles');

const ALL_CATEGORIES = ['malware', 'hacktool', 'adware', 'packed', 'heuristic', 'test', 'unknown'];
const WL = { source: 'bundled' };

describe('decide() — profile tables', () => {
  test.each([
    // category,   home,    technician
    ['hacktool',  'block', 'ask'],
    ['adware',    'ask',   'ask'],
    ['heuristic', 'ask',   'warn'],
    ['packed',    'warn',  'warn'],
    ['malware',   'block', 'block'],
    ['test',      'block', 'block'],
    ['unknown',   'block', 'block'],
  ])('%s: home → %s, technician → %s', (category, home, tech) => {
    expect(decide({ category }, 'home').action).toBe(home);
    expect(decide({ category }, 'technician').action).toBe(tech);
  });

  test('unknown profile id falls back to the strict home profile', () => {
    expect(decide({ category: 'hacktool' }, 'nope').action).toBe('block');
    expect(decide({ category: 'hacktool' }, undefined).action).toBe('block');
  });

  test('missing category is treated as malware', () => {
    expect(decide({}, 'technician')).toMatchObject({ action: 'block', floor: true });
  });
});

describe('decide() — whitelist', () => {
  test('a whitelisted GSM tool flagged as hacktool is allowed for technicians', () => {
    expect(decide({ category: 'hacktool', whitelist: WL }, 'technician').action).toBe('allow');
  });

  test('a whitelisted file is allowed for home users too (explicit trust)', () => {
    expect(decide({ category: 'hacktool', whitelist: { source: 'user' } }, 'home').action).toBe('allow');
  });

  test('a whitelisted file that matches MALWARE is still blocked', () => {
    for (const p of PROFILE_IDS) {
      expect(decide({ category: 'malware', whitelist: WL }, p)).toMatchObject({ action: 'block', floor: true });
    }
  });
});

describe('decide() — auto-quarantine off', () => {
  test('non-floor block becomes ask', () => {
    expect(decide({ category: 'hacktool' }, 'home', { autoQuarantine: false }).action).toBe('ask');
  });
  test('malware is still blocked', () => {
    expect(decide({ category: 'malware' }, 'home', { autoQuarantine: false }).action).toBe('block');
  });
});

describe('decide() — overrides only raise strictness', () => {
  test('raise warn → block', () => {
    expect(decide({ category: 'packed' }, 'home', { overrides: ['block'] }).action).toBe('block');
  });
  test('cannot lower block → allow', () => {
    expect(decide({ category: 'hacktool' }, 'home', { overrides: ['allow'] }).action).toBe('block');
  });
  test('cannot lower a whitelisted allow? it can be raised', () => {
    expect(decide({ category: 'hacktool', whitelist: WL }, 'technician', { overrides: ['ask'] }).action).toBe('ask');
  });
  test('garbage overrides are ignored', () => {
    expect(decide({ category: 'packed' }, 'home', { overrides: ['nuke', null, 7] }).action).toBe('warn');
  });
});

describe('decide() — property: the malware floor can never be lowered', () => {
  test('for every profile, whitelist, auto-quarantine and overrides', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('malware', 'test', 'unknown'),
        fc.constantFrom(...PROFILE_IDS, 'bogus'),
        fc.option(fc.constantFrom({ source: 'bundled' }, { source: 'user' }, { source: 'cloud' }), { nil: null }),
        fc.boolean(),
        fc.array(fc.constantFrom(...ACTIONS, 'x')),
        (category, profile, whitelist, autoQuarantine, overrides) => {
          const r = decide({ category, whitelist }, profile, { autoQuarantine, overrides });
          return r.action === 'block' && r.floor === true;
        }
      )
    );
  });

  test('overrides never make any decision less strict', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_CATEGORIES),
        fc.constantFrom(...PROFILE_IDS),
        fc.boolean(),
        fc.array(fc.constantFrom(...ACTIONS)),
        (category, profile, wl, overrides) => {
          const det = { category, whitelist: wl ? WL : null };
          const base = decide(det, profile).action;
          const withRules = decide(det, profile, { overrides }).action;
          return rank(withRules) >= rank(base);
        }
      )
    );
  });
});

test('strictest() picks the stricter action', () => {
  expect(strictest('warn', 'ask')).toBe('ask');
  expect(strictest('block', 'allow')).toBe('block');
});
