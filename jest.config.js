/**
 * Jest configuration.
 *
 * Run through npm scripts, which use Electron's Node (ELECTRON_RUN_AS_NODE=1)
 * because better-sqlite3 is compiled for Electron:
 *   npm test               all safe suites
 *   npm run test:release   the release gate (see RELEASE_EXCLUDED below)
 *
 * Environment switches:
 *   AISHIELD_SYSTEM_TESTS=1         also run the suites that CHANGE THE MACHINE
 *                                   (disable Defender, write HKLM). Only on a
 *                                   throwaway VM, from an elevated shell.
 *   AISHIELD_TEST_PROFILE=release   skip RELEASE_EXCLUDED too.
 */

/** Suites that run the real Defender/WSC PowerShell scripts against this PC. */
const SYSTEM_CHANGING = [
  'register-wsc\\.bug\\.test\\.js$',                  // runs register-wsc.ps1 (HKLM)
  '__tests__.preservation\\.property\\.test\\.js$',  // defender/: runs disable-defender.ps1
];

/**
 * Not part of the release gate:
 * - backend/: the cloud API is deployed separately, not shipped in the installer,
 *   and its dependencies live in backend/node_modules (npm --prefix backend install).
 * - *.bug.test.js / *.preservation.property.test.js: spec "bug exploration" and
 *   "preservation" suites written before a fix. By design one of each pair fails
 *   until the fix is finished, so they track work in progress, not regressions.
 */
const RELEASE_EXCLUDED = [
  '[\\\\/]backend[\\\\/]',
  '\\.bug\\.test\\.js$',
  'preservation\\.property\\.test\\.js$',
];

const ignore = ['[\\\\/]node_modules[\\\\/]'];
if (process.env.AISHIELD_SYSTEM_TESTS !== '1') ignore.push(...SYSTEM_CHANGING);
if (process.env.AISHIELD_TEST_PROFILE === 'release') ignore.push(...RELEASE_EXCLUDED);

/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/__tests__/**/*.test.js', '**/*.test.js'],
  testPathIgnorePatterns: ignore,
  collectCoverageFrom: ['electron/**/*.js', 'engine/**/*.js', 'whitelist/**/*.js'],
};
