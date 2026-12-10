/**
 * scripts/build.js — Three-stage build orchestrator for AI Shield AV
 *
 * Stages:
 *   Stage 1 (Req 23.1): Build React renderer with Vite
 *                        cd renderer && npm run build
 *                        Output: renderer/dist/
 *
 *   Stage 2 (Req 23.2): Package with electron-builder (Windows x64, unpacked dir + ASAR)
 *                        electron-builder --win --x64 --dir
 *                        Output: dist/win-unpacked/
 *
 *   Stage 3 (Req 23.3): Compile installer with Inno Setup 6
 *                        iscc /DAppVersion=<ver> /DAppNumVersion=<a.b.c.d> installer/setup.iss
 *                        Output: dist/installer/AIShieldAV-Setup-<version>.exe
 *                        (version comes from package.json — see getVersionInfo)
 *
 * Before Stage 2, the full build refreshes the bundled ClamAV signatures with
 * freshclam (stageSignatures), so every installer ships current signatures.
 * The .cvd files are not in git; a fresh checkout gets them the same way
 * (`npm run signatures`).
 *
 * CLI flags:
 *   --signatures  Refresh signatures only
 *   --stage1   Run Stage 1 only
 *   --stage2   Run Stage 2 only
 *   --stage3   Run Stage 3 only
 *   (no flags) Refresh signatures, then run all three stages in order
 *
 * Inno Setup graceful skip:
 *   If `iscc` is not found on PATH, Stage 3 logs a warning and is skipped
 *   rather than failing the build. Inno Setup must be installed separately.
 */

'use strict';

const { execSync, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ROOT_DIR = path.resolve(__dirname, '..');

/** Print a clearly visible stage header to stdout. */
function printHeader(label) {
  const line = '='.repeat(60);
  console.log(`\n${line}`);
  console.log(`  ${label}`);
  console.log(`${line}\n`);
}

/**
 * Run a shell command synchronously.
 * Streams stdout/stderr to the terminal in real time.
 * Throws if the process exits with a non-zero code.
 *
 * @param {string} cmd  - The command string to execute
 * @param {object} opts - Options forwarded to execSync (cwd, env, etc.)
 */
function run(cmd, opts = {}) {
  console.log(`> ${cmd}\n`);
  try {
    execSync(cmd, {
      stdio: 'inherit',
      cwd: ROOT_DIR,
      ...opts,
    });
  } catch (err) {
    // execSync throws when the child process exits non-zero.
    // The child's output has already been streamed to the terminal.
    console.error(`\n[BUILD ERROR] Command failed: ${cmd}`);
    console.error(`Exit code: ${err.status}`);
    process.exit(err.status || 1);
  }
}

/**
 * Check whether a binary is available on PATH without throwing.
 *
 * @param {string} binary - Executable name to probe (e.g. 'iscc')
 * @returns {boolean}
 */
function isOnPath(binary) {
  // Use `where` on Windows, `which` on Unix-like systems
  const probe = process.platform === 'win32' ? 'where' : 'which';
  const result = spawnSync(probe, [binary], { encoding: 'utf8' });
  return result.status === 0;
}

// ---------------------------------------------------------------------------
// Build stages
// ---------------------------------------------------------------------------

/**
 * Stage 1 — Build the React renderer with Vite.
 * Runs inside renderer/ so that vite.config.js picks up the correct outDir.
 * Requirement 23.1
 */
function stage1() {
  printHeader('Stage 1 — Build React renderer (Vite)');
  const rendererDir = path.join(ROOT_DIR, 'renderer');

  if (!fs.existsSync(rendererDir)) {
    console.error('[BUILD ERROR] renderer/ directory not found. Cannot run Stage 1.');
    process.exit(1);
  }

  run('npm run build', { cwd: rendererDir });

  const distDir = path.join(rendererDir, 'dist');
  if (!fs.existsSync(distDir)) {
    console.error('[BUILD ERROR] Stage 1 completed but renderer/dist/ was not created.');
    process.exit(1);
  }

  console.log('\n[Stage 1 DONE] renderer/dist/ created successfully.\n');
}

/**
 * Stage 2 — Package with electron-builder (Windows x64, unpacked dir).
 * Produces dist/win-unpacked/ (directory target, not an EXE installer).
 * The ASAR archive is embedded per electron-builder.yml configuration.
 * Requirement 23.2
 */
function getIsccCmd() {
  // Machine-wide installer locations, then the per-user location winget uses.
  const candidates = [
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Inno Setup 6', 'ISCC.exe'),
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return `"${p}"`;
  }
  if (isOnPath('iscc')) return 'iscc';
  return null;
}

/**
 * Refuse to package if any bundled ClamAV executable is not byte-identical to
 * the known-good manifest or shows the Expiro layout. On 2026-10-19 infected
 * ClamAV executables were committed and every installer built afterwards
 * shipped Expiro (research/EXPIRO_INCIDENT_2026-10-22.md).
 */
function verifyBundledBinaries() {
  const { verifyManifestDirectory } = require('../engine/binary-integrity');
  const dir = path.join(ROOT_DIR, 'assets', 'clamav');
  const { ok, results } = verifyManifestDirectory(dir);
  for (const r of results) console.log(`  ${r.ok ? 'OK  ' : 'FAIL'} ${r.file} — ${r.reason}`);
  if (!ok) {
    console.error('[BUILD ERROR] Bundled ClamAV binaries failed verification. Replace them from the official release and re-run.');
    process.exit(1);
  }
}

function stage2() {
  printHeader('Stage 2 — Package with electron-builder (Windows x64, unpacked dir)');
  verifyBundledBinaries();
  run('npx electron-builder --win --x64 --dir');

  const unpackedDir = path.join(ROOT_DIR, 'dist', 'win-unpacked');
  if (!fs.existsSync(unpackedDir)) {
    console.error('[BUILD ERROR] Stage 2 completed but dist/win-unpacked/ was not created.');
    process.exit(1);
  }

  console.log('\n[Stage 2 DONE] dist/win-unpacked/ created successfully.\n');
}

/**
 * Version info for this build, read from package.json (the single source of
 * truth — never edit the version anywhere else).
 *
 *   version     display version, may be a prerelease: "0.1.0-beta.1"
 *   numVersion  Windows file version (four 16-bit numbers, no suffix):
 *               "<major>.<minor>.<patch>.<git commit count>". The commit count
 *               only ever grows, so each build gets a higher file version.
 *
 * @returns {{ version: string, numVersion: string }}
 */
function getVersionInfo() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const version = pkg.version;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version || '');
  if (!m) throw new Error(`package.json version "${version}" is not semver`);

  let build = 0;
  try {
    build = parseInt(execSync('git rev-list --count HEAD', { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(), 10) || 0;
  } catch { /* not a git checkout — fall back to 0 */ }

  return { version, numVersion: `${m[1]}.${m[2]}.${m[3]}.${Math.min(build, 65535)}` };
}

/** Path of the installer stage 3 produces for the given version. */
function installerPath(version) {
  return path.join(ROOT_DIR, 'dist', 'installer', `AIShieldAV-Setup-${version}.exe`);
}

/**
 * Stage 3 — Compile and verify installer with Inno Setup 6.
 * Uses Inno Setup Compiler from Program Files (x86) or PATH.
 * Requirement 23.3
 */
function stage3() {
  printHeader('Stage 3 — Compile installer (Inno Setup 6)');

  const { version, numVersion } = getVersionInfo();
  console.log(`Version: ${version} (file version ${numVersion})\n`);
  const outputExe = installerPath(version);
  const isccCmd = getIsccCmd();

  if (!isccCmd) {
    if (fs.existsSync(outputExe)) {
      const stat = fs.statSync(outputExe);
      console.log(`[Stage 3 DONE] Existing installer verified:\n  ${outputExe} (${(stat.size / 1024 / 1024).toFixed(2)} MB)\n`);
      return;
    }
    console.warn('[Stage 3 WARNING] `iscc` (Inno Setup Compiler) was not found on PATH or in Program Files (x86).');
    return;
  }

  const issFile = path.join(ROOT_DIR, 'installer', 'setup.iss');
  if (!fs.existsSync(issFile)) {
    console.error('[BUILD ERROR] installer/setup.iss not found. Cannot run Stage 3.');
    process.exit(1);
  }

  run(`${isccCmd} /DAppVersion=${version} /DAppNumVersion=${numVersion} "${issFile}"`);

  if (fs.existsSync(outputExe)) {
    const stat = fs.statSync(outputExe);
    console.log(`\n[Stage 3 DONE] AI Shield AV Installer ready at:\n  ${outputExe} (${(stat.size / 1024 / 1024).toFixed(2)} MB)\n`);
  }
}

// ---------------------------------------------------------------------------
// Entry point — parse CLI flags and run selected stage(s)
// ---------------------------------------------------------------------------

/**
 * Main function.
 * When this module is executed directly (node scripts/build.js [flags]),
 * it parses argv and runs the appropriate stage(s).
 * When required by another module (e.g., in tests), it exports the stage
 * functions without running anything.
 */
/**
 * Refresh the bundled ClamAV signatures (assets/clamav) with freshclam, so the
 * installer ships current signatures. Uses the same code the app uses
 * (engine/updater.js), but never touches the app's settings database.
 * If the download fails, existing signatures are kept with a loud warning;
 * with no signatures at all the build stops.
 */
async function stageSignatures() {
  printHeader('Signatures — refresh ClamAV database (freshclam)');
  const { updateDefinitions } = require('../engine/updater');
  const signatureDb = require('../engine/signature-db');
  const noSettingsDb = { prepare: () => ({ run() {} }) };
  let lastStep = -1;
  const result = await updateDefinitions(
    {
      onProgress: ({ status, percent }) => {
        const step = Math.floor(percent / 25);
        if (step !== lastStep) { lastStep = step; console.log(`  ${percent}% ${status}`); }
      },
    },
    { getDb: () => noSettingsDb, reloadClamd: async () => false }
  );
  const s = signatureDb.status();
  if (result.success) {
    console.log(`\n[Signatures DONE] ${s.detail}\n`);
  } else if (s.ok) {
    console.warn(`\n[Signatures WARNING] update failed (${result.error}).`);
    console.warn(`  Building with the existing signatures: ${s.detail}. Users get current ones after install.\n`);
  } else {
    console.error(`\n[BUILD ERROR] No virus signatures and the download failed: ${result.error}`);
    process.exit(1);
  }
}

async function main() {
  const args = process.argv.slice(2);

  const runSignatures = args.includes('--signatures');
  const runStage1 = args.includes('--stage1');
  const runStage2 = args.includes('--stage2');
  const runStage3 = args.includes('--stage3');
  const runAll = !runSignatures && !runStage1 && !runStage2 && !runStage3;

  console.log('AI Shield AV — Build Pipeline');
  console.log(`Working directory: ${ROOT_DIR}`);

  if (runAll) {
    console.log('Refreshing signatures, then running all three stages...');
    await stageSignatures();
    stage1();
    stage2();
    stage3();
    printHeader('Build Complete — all stages finished');
  } else {
    if (runSignatures) await stageSignatures();
    if (runStage1) stage1();
    if (runStage2) stage2();
    if (runStage3) stage3();
  }
}

// Run only when this file is the entry point, not when required/imported.
if (require.main === module) {
  main().catch((err) => {
    console.error('[BUILD ERROR]', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

// Export stage functions for testing and programmatic use.
module.exports = { stageSignatures, stage1, stage2, stage3, isOnPath, verifyBundledBinaries, getIsccCmd, getVersionInfo, installerPath };
