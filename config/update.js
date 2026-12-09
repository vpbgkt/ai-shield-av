'use strict';

/**
 * config/update.js — where the app looks for new versions (engine/app-update.js).
 *
 * Releases are published on GitHub (RELEASING.md). Each release carries a
 * signed `release-<version>.json` asset; the app trusts only what that signed
 * file says (config/signing-keys.js → release), so the hosting itself does not
 * need to be trusted. If the repository is private, the GitHub API returns 404
 * to the app: publish releases from a public repository or point this at
 * another HTTPS listing that returns the same JSON shape.
 */

module.exports = Object.freeze({
  /** GitHub "list releases" API (newest first). */
  releasesUrl: 'https://api.github.com/repos/vpbgkt/ai-shield-av/releases?per_page=20',
  /** Signed release manifest asset name. */
  manifestPattern: /^release-\d+\.\d+\.\d+(?:-beta\.\d+)?\.json$/,
  /** Installer downloads larger than this are refused. */
  maxInstallerBytes: 1024 * 1024 * 1024,
  /** Automatic check interval when enabled in Settings. */
  checkIntervalMs: 24 * 60 * 60 * 1000,
});
