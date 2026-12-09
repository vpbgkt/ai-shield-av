/**
 * scripts/release.js — cut a versioned release of AI Shield AV.
 *
 *   npm run release -- <kind|version> [--dry-run]
 *
 *   <kind>     beta | stable | patch | minor | major   (see scripts/version.js)
 *   <version>  an explicit version, e.g. 0.2.0-beta.1
 *   --dry-run  check prerequisites and print the plan; change nothing
 *
 * Steps (stops at the first failure; nothing is pushed):
 *   1. Preconditions: on `main`, clean working tree, Inno Setup installed,
 *      CHANGELOG.md has entries under "## [Unreleased]", tag not taken.
 *   2. Release test gate: `npm run test:release`.
 *   3. Bump the version in every package/lock file (scripts/version.js).
 *   4. Move the Unreleased changelog entries under the new version heading.
 *   5. Full build: renderer → electron-builder → Inno Setup installer.
 *   6. Write the installer's SHA-256 file and the GitHub release notes.
 *   7. Commit "release: vX" and create the annotated tag vX.
 *   8. Print the push / GitHub Release commands for you to run.
 *
 * If the build fails after the version bump, the version and changelog
 * edits are reverted so the tree is clean again.
 */

'use strict';

const { execSync, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const versionLib = require('./version');
const { getIsccCmd, installerPath } = require('./build');
const { signEnvelope, verifyEnvelope } = require('../engine/signed-feed');

/**
 * Load the release signing key from AISHIELD_RELEASE_SIGNING_KEY_FILE (PEM, kept
 * outside the repo) and AISHIELD_RELEASE_SIGNING_KEY_ID. Returns null when not
 * configured. Throws when configured wrongly, including a key the app would not
 * trust (its public key must be in config/signing-keys.js → release).
 *
 * @returns {{ privateKeyPem: string, keyId: string } | null}
 */
function loadReleaseSigner() {
  const file = process.env.AISHIELD_RELEASE_SIGNING_KEY_FILE;
  if (!file) return null;
  const keyId = process.env.AISHIELD_RELEASE_SIGNING_KEY_ID;
  if (!keyId) throw new Error('AISHIELD_RELEASE_SIGNING_KEY_ID is not set (the key id in config/signing-keys.js)');
  if (!fs.existsSync(file)) throw new Error(`Release signing key file not found: ${file}`);
  const privateKeyPem = fs.readFileSync(file, 'utf8');
  const trusted = require('../config/signing-keys').release;
  try {
    // Prove the app will accept what we sign before building anything.
    verifyEnvelope(signEnvelope({ type: 'release', probe: true }, privateKeyPem, keyId), trusted, { type: 'release' });
  } catch (e) {
    throw new Error(`Release signing key "${keyId}" is not trusted by the app (config/signing-keys.js): ${e.message}`);
  }
  return { privateKeyPem, keyId };
}

const ROOT_DIR = path.resolve(__dirname, '..');
const CHANGELOG = path.join(ROOT_DIR, 'CHANGELOG.md');
const REPO_URL = 'https://github.com/vpbgkt/ai-shield-av';

function fail(msg) {
  console.error(`\n[release] ✗ ${msg}`);
  process.exit(1);
}

function git(args) {
  return execSync(`git ${args}`, { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trimEnd();
}

/** Run a command with live output; returns true on exit code 0. */
function runLive(cmd) {
  console.log(`\n> ${cmd}\n`);
  const r = spawnSync(cmd, { cwd: ROOT_DIR, stdio: 'inherit', shell: true });
  return r.status === 0;
}

// ─── CHANGELOG helpers ────────────────────────────────────────────────────────

/** Return the text between "## [Unreleased]" and the next "## [" heading (LF line endings). */
function unreleasedBody(text) {
  const m = /^## \[Unreleased\][^\n]*\n([\s\S]*?)(?=^## \[|^\[Unreleased\]:|(?![\s\S]))/m.exec(text);
  return m ? m[1].replace(/\r\n/g, '\n').trim() : null;
}

/**
 * Rename the Unreleased section to the new version (keeping a fresh empty
 * Unreleased heading on top) and update the compare links at the bottom.
 */
function stampChangelog(text, version, prevTag, date) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let out = text.replace(/^## \[Unreleased\][^\r\n]*/m, `## [Unreleased]${eol}${eol}## [${version}] - ${date}`);

  const unreleasedLink = `[Unreleased]: ${REPO_URL}/compare/v${version}...HEAD`;
  const versionLink = prevTag
    ? `[${version}]: ${REPO_URL}/compare/${prevTag}...v${version}`
    : `[${version}]: ${REPO_URL}/releases/tag/v${version}`;
  if (/^\[Unreleased\]:.*$/m.test(out)) {
    out = out.replace(/^\[Unreleased\]:.*$/m, `${unreleasedLink}${eol}${versionLink}`);
  } else {
    out = out.replace(/\s*$/, `${eol}${eol}${unreleasedLink}${eol}${versionLink}${eol}`);
  }
  return out;
}

/** Notes for the GitHub Release: tester notice for betas + this version's changelog. */
function releaseNotes(version, changes, exeName, sha) {
  const isBeta = /-beta\./.test(version);
  const lines = [];
  if (isBeta) {
    lines.push(
      '> **Beta build for testers.** Please report problems with the steps to reproduce.',
      '',
      '**Before installing**',
      '- The installer is **not code-signed** yet. Windows SmartScreen will warn: click **More info → Run anyway**.',
      '- AI Shield AV **turns off Microsoft Defender** while it is installed. Uninstalling it (Settings → Apps → AI Shield AV → Uninstall) turns Defender back on.',
      '- If Defender stays off after uninstalling, run as Administrator *before* uninstalling: `powershell -ExecutionPolicy Bypass -File "C:\\Program Files\\AIShieldAV\\resources\\scripts\\restore-defender.ps1"`, then restart.',
      '- Real-time protection works without a license in beta builds.',
      '',
    );
  }
  lines.push('## Changes', '', changes, '', '## Verify the download', '', '```', `${sha}  ${exeName}`, '```', '',
    'PowerShell: `Get-FileHash .\\' + exeName + ' -Algorithm SHA256`', '');
  return lines.join('\n');
}

// ─── Main ─────────────────────────────────────────────────────────────────────

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const kind = args.find((a) => !a.startsWith('--'));
  if (!kind) fail('Usage: npm run release -- <beta|stable|patch|minor|major|x.y.z[-beta.N]> [--dry-run]');

  // 1. Preconditions ---------------------------------------------------------
  const current = versionLib.getVersion();
  let next;
  try { next = versionLib.nextVersion(current, kind); } catch (e) { fail(e.message); }
  const tag = `v${next}`;
  console.log(`AI Shield AV release: ${current} → ${next}${dryRun ? '  (dry run)' : ''}`);

  const problems = [];
  const branch = git('rev-parse --abbrev-ref HEAD');
  if (branch !== 'main') problems.push(`on branch "${branch}", releases are cut from "main"`);
  const dirty = git('status --porcelain');
  if (dirty) problems.push(`working tree has uncommitted changes:\n${dirty}`);
  if (git(`tag --list ${tag}`)) problems.push(`tag ${tag} already exists`);
  if (!getIsccCmd()) problems.push('Inno Setup 6 (ISCC.exe) not found; install it to build the installer');
  if (!fs.existsSync(CHANGELOG)) problems.push('CHANGELOG.md not found');
  const changelogText = fs.existsSync(CHANGELOG) ? fs.readFileSync(CHANGELOG, 'utf8') : '';
  const changes = unreleasedBody(changelogText);
  if (fs.existsSync(CHANGELOG) && !changes) {
    problems.push('CHANGELOG.md has nothing under "## [Unreleased]"; describe what changed first');
  }
  // Release signing key: lets installed apps find and verify this release
  // through the update check (engine/app-update.js). Optional, but without it
  // the update check never offers this version.
  let releaseSigner = null;
  try {
    releaseSigner = loadReleaseSigner();
  } catch (e) {
    problems.push(e.message);
  }
  if (problems.length) fail(`Cannot release:\n  - ${problems.join('\n  - ')}`);
  if (!releaseSigner) {
    console.warn('\n[release] ⚠ No release signing key (AISHIELD_RELEASE_SIGNING_KEY_FILE): no signed ' +
      'release-<version>.json will be made, so installed apps will NOT be offered this update. See RELEASING.md.');
  }

  const prevTag = (() => { try { return git('describe --tags --abbrev=0 --match "v*"'); } catch { return null; } })();

  if (dryRun) {
    console.log('\nAll preconditions OK. A real run would:');
    console.log('  - run npm run test:release');
    console.log(`  - set version ${next} in: ${versionLib.VERSION_FILES.map((f) => f.file).join(', ')}`);
    console.log(`  - move the Unreleased changelog entries under [${next}] (previous tag: ${prevTag || 'none'})`);
    console.log(`  - build ${path.relative(ROOT_DIR, installerPath(next))} + .sha256 + release notes`);
    console.log(`  - commit "release: ${tag}" and tag ${tag}`);
    return;
  }

  // 2. Test gate -------------------------------------------------------------
  if (!runLive('npm run test:release')) fail('Tests failed; nothing was changed.');

  // 3-4. Version bump + changelog -------------------------------------------
  const date = new Date().toISOString().slice(0, 10);
  const changedFiles = versionLib.setVersion(next);
  fs.writeFileSync(CHANGELOG, stampChangelog(changelogText, next, prevTag, date));
  changedFiles.push('CHANGELOG.md');
  console.log(`\n[release] Version set to ${next}; changelog stamped ${date}.`);

  const revert = () => {
    try { git(`checkout -- ${changedFiles.map((f) => `"${f}"`).join(' ')}`); } catch { /* best effort */ }
  };

  // 5. Build -----------------------------------------------------------------
  if (!runLive('node scripts/build.js')) {
    revert();
    fail('Build failed; version and changelog changes were reverted.');
  }
  const exe = installerPath(next);
  if (!fs.existsSync(exe)) {
    revert();
    fail(`Build finished but ${exe} was not produced; changes reverted.`);
  }

  // 6. Checksum + release notes ---------------------------------------------
  const exeName = path.basename(exe);
  const sha = crypto.createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
  const shaFile = `${exe}.sha256`;
  fs.writeFileSync(shaFile, `${sha}  ${exeName}\n`);
  const notesFile = path.join(path.dirname(exe), `RELEASE_NOTES-${next}.md`);
  fs.writeFileSync(notesFile, releaseNotes(next, changes, exeName, sha));

  // Signed release manifest for the in-app update check
  let manifestFile = null;
  if (releaseSigner) {
    manifestFile = path.join(path.dirname(exe), `release-${next}.json`);
    const envelope = signEnvelope({
      type: 'release',
      version: next,
      installer: {
        name: exeName,
        url: `${REPO_URL}/releases/download/${tag}/${exeName}`,
        sha256: sha,
        size: fs.statSync(exe).size,
      },
      notesUrl: `${REPO_URL}/releases/tag/${tag}`,
    }, releaseSigner.privateKeyPem, releaseSigner.keyId);
    fs.writeFileSync(manifestFile, JSON.stringify(envelope, null, 2) + '\n');
  }

  // 7. Commit + tag ----------------------------------------------------------
  git(`add ${changedFiles.map((f) => `"${f}"`).join(' ')}`);
  git(`commit -m "release: ${tag}"`);
  git(`tag -a ${tag} -m "AI Shield AV ${next}"`);

  // 8. Next steps ------------------------------------------------------------
  const rel = (p) => path.relative(ROOT_DIR, p).replace(/\\/g, '/');
  const pre = /-beta\./.test(next) ? ' --prerelease' : '';
  console.log(`
[release] ✓ ${tag} committed and tagged locally.

  Installer : ${rel(exe)}  (${(fs.statSync(exe).size / 1024 / 1024).toFixed(1)} MB)
  SHA-256   : ${sha}

Next (not done automatically):
  1. Run the pre-release checklist in RELEASING.md on a clean VM.
  2. git push origin main --follow-tags
  3. gh release create ${tag} "${rel(exe)}" "${rel(shaFile)}"${manifestFile ? ` "${rel(manifestFile)}"` : ''} --title "AI Shield AV ${next}" --notes-file "${rel(notesFile)}"${pre}
${manifestFile ? '     (release-*.json is what installed apps use to find and verify this update)' : '     (no signed release-*.json: installed apps will not be offered this update)'}

To undo before pushing:  git tag -d ${tag} && git reset --hard HEAD~1
`);
}

if (require.main === module) main();

module.exports = { unreleasedBody, stampChangelog, releaseNotes };
