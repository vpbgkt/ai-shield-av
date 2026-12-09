'use strict';

/**
 * engine/semver.js — the version format AI Shield uses: x.y.z or x.y.z-beta.N.
 * Shared by scripts/version.js (release tooling) and engine/app-update.js
 * (update check), which ships inside the app.
 */

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/;

/** @returns {{ major: number, minor: number, patch: number, beta: number|null }} */
function parse(v) {
  const m = SEMVER.exec(String(v || '').trim());
  if (!m) throw new Error(`"${v}" is not a supported version (x.y.z or x.y.z-beta.N)`);
  return { major: +m[1], minor: +m[2], patch: +m[3], beta: m[4] === undefined ? null : +m[4] };
}

function isValid(v) {
  return SEMVER.test(String(v || '').trim());
}

function format({ major, minor, patch, beta }) {
  return `${major}.${minor}.${patch}${beta === null ? '' : `-beta.${beta}`}`;
}

/** Negative if a < b, 0 if equal, positive if a > b. A beta sorts before its stable. */
function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] - y[k];
  if (x.beta === y.beta) return 0;
  if (x.beta === null) return 1;
  if (y.beta === null) return -1;
  return x.beta - y.beta;
}

function isPrerelease(v) {
  return parse(v).beta !== null;
}

module.exports = { SEMVER, parse, isValid, format, compare, isPrerelease };
