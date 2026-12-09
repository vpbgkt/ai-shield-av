/**
 * scripts/version.js — single place that reads and changes the app version.
 *
 * The version lives in the root package.json (Electron's app.getVersion() and
 * electron-builder read it there; scripts/build.js passes it to Inno Setup).
 * setVersion() mirrors it into the other package/lock files so they never drift.
 *
 * CLI:
 *   node scripts/version.js                 print the current version
 *   node scripts/version.js next <kind>     print what <kind> would produce
 *   node scripts/version.js set <kind|x.y.z[-beta.N]>
 *
 * <kind>:
 *   beta    0.1.0-beta.1 → 0.1.0-beta.2   (only from a beta version)
 *   stable  0.1.0-beta.4 → 0.1.0          (drop the -beta suffix)
 *   patch   0.1.0 → 0.1.1                 (from a beta: drops the suffix)
 *   minor   0.1.3 → 0.2.0
 *   major   0.9.0 → 1.0.0
 * or an explicit version, which must be greater than the current one.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

/** Files that carry the version. Lockfiles also hold it under packages[key]. */
const VERSION_FILES = [
  { file: 'package.json' },
  { file: 'renderer/package.json' },
  { file: 'backend/package.json' },
  { file: 'package-lock.json',         lockKeys: ['', 'renderer'] },
  { file: 'backend/package-lock.json', lockKeys: [''] },
];

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/;

function parse(v) {
  const m = SEMVER.exec(v);
  if (!m) throw new Error(`"${v}" is not a supported version (x.y.z or x.y.z-beta.N)`);
  return { major: +m[1], minor: +m[2], patch: +m[3], beta: m[4] === undefined ? null : +m[4] };
}

function format({ major, minor, patch, beta }) {
  return `${major}.${minor}.${patch}${beta === null ? '' : `-beta.${beta}`}`;
}

/** Negative if a < b, 0 if equal, positive if a > b. A beta sorts before its stable. */
function compare(a, b) {
  const x = parse(a), y = parse(b);
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] - y[k];
  if (x.beta === y.beta) return 0;
  if (x.beta === null) return 1;
  if (y.beta === null) return -1;
  return x.beta - y.beta;
}

/** Compute the version that follows `current` for a bump kind or explicit version. */
function nextVersion(current, kind) {
  const v = parse(current);
  switch (kind) {
    case 'beta':
      if (v.beta === null) {
        throw new Error(`${current} is a stable version; give the next beta explicitly, e.g. ${v.major}.${v.minor + 1}.0-beta.1`);
      }
      return format({ ...v, beta: v.beta + 1 });
    case 'stable':
      if (v.beta === null) throw new Error(`${current} is already stable`);
      return format({ ...v, beta: null });
    case 'patch':
      return format(v.beta !== null ? { ...v, beta: null } : { ...v, patch: v.patch + 1 });
    case 'minor':
      return format(v.beta !== null && v.patch === 0
        ? { ...v, beta: null }
        : { major: v.major, minor: v.minor + 1, patch: 0, beta: null });
    case 'major':
      return format(v.beta !== null && v.minor === 0 && v.patch === 0
        ? { ...v, beta: null }
        : { major: v.major + 1, minor: 0, patch: 0, beta: null });
    default: {
      parse(kind); // validates
      if (compare(kind, current) <= 0) throw new Error(`${kind} is not greater than the current version ${current}`);
      return kind;
    }
  }
}

function readJson(rel) {
  const raw = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
  return { raw, json: JSON.parse(raw) };
}

function writeJson(rel, raw, json) {
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const out = JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol;
  fs.writeFileSync(path.join(ROOT_DIR, rel), out);
}

function getVersion() {
  return readJson('package.json').json.version;
}

/** Write `version` to every file in VERSION_FILES that exists. Returns the files changed. */
function setVersion(version) {
  parse(version);
  const changed = [];
  for (const { file, lockKeys } of VERSION_FILES) {
    if (!fs.existsSync(path.join(ROOT_DIR, file))) continue;
    const { raw, json } = readJson(file);
    json.version = version;
    for (const key of lockKeys || []) {
      if (json.packages && json.packages[key]) json.packages[key].version = version;
    }
    writeJson(file, raw, json);
    changed.push(file);
  }
  return changed;
}

module.exports = { getVersion, setVersion, nextVersion, compare, parse, VERSION_FILES };

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (!cmd) {
      console.log(getVersion());
    } else if (cmd === 'next' && arg) {
      console.log(nextVersion(getVersion(), arg));
    } else if (cmd === 'set' && arg) {
      // `set` accepts any valid version (also a downgrade) for manual fixes.
      const target = SEMVER.test(arg) ? arg : nextVersion(getVersion(), arg);
      const files = setVersion(target);
      console.log(`Version set to ${target} in: ${files.join(', ')}`);
    } else {
      console.error('Usage: node scripts/version.js [next <kind> | set <kind|version>]');
      process.exit(2);
    }
  } catch (err) {
    console.error(`[version] ${err.message}`);
    process.exit(1);
  }
}
