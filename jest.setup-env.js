/**
 * Jest setup (runs before every test file, before any module is loaded).
 *
 * Many modules resolve their data folder at load time from %APPDATA% /
 * %ProgramData% (database, quarantine, service-config.json, error.log). Some
 * tests wipe the quarantine folder and table. Without this, `npm test` would
 * delete the real quarantine and overwrite the real service config of the PC
 * running the tests. Point both at a fresh temp folder per test file instead.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aishield-test-'));
const appData = path.join(root, 'AppData', 'Roaming');
const programData = path.join(root, 'ProgramData');
fs.mkdirSync(appData, { recursive: true });
fs.mkdirSync(programData, { recursive: true });

process.env.APPDATA = appData;
process.env.ProgramData = programData;
process.env.AISHIELD_TEST_ROOT = root;
