# Changelog

All notable changes to AI Shield AV are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/) — see [RELEASING.md](RELEASING.md).

Add every user-visible change under **[Unreleased]** as you make it, in one of these
groups: Added, Changed, Fixed, Removed, Security. `npm run release` moves them under
the new version number.

## [Unreleased]

First beta for testers.

### Added
- Windows antivirus built on ClamAV 1.5.4 with a warm `clamd` daemon for fast scans,
  and a `clamscan` fallback.
- Quick, custom-folder and full-drive scans with live progress, threat counts and
  scan history.
- Real-time protection: file-system monitor on default and user-chosen folders,
  with a startup sweep.
- Quarantine with restore and permanent delete.
- Whitelist of trusted GSM repair tools, plus user entries and cloud sync.
- Expiro file-infector detection, disinfection and dedicated protection layer.
- Replaces Microsoft Defender: consent prompt, Defender disable with a watchdog,
  Windows Security Center registration; uninstall restores Defender.
- Licensing with offline grace period.
- Inno Setup installer with Start-menu and desktop shortcuts and auto-start in the tray.
- `aishield` command-line tool (`npm run cli`) for scans, disinfection and status.

### Changed
- Product renamed from GSM Shield AV to **AI Shield AV**.
- New AI Shield robot-shield logo everywhere: app icon, taskbar, sidebar and title
  bar, installer wizard, and tray (green = protected, red = threat, gray = protection off).
- Version is shown in the sidebar and set only in `package.json`.

### Fixed
- Uninstaller now finds and offers to delete user data in `%APPDATA%\AIShieldAV`.
- Uninstalling also removes Defender watchdog tasks and Security Center entries left
  by pre-release GSM Shield builds.

### Known limitations
- Installer and app are not code-signed (SmartScreen warning on install).
- Bundled whitelist entries use placeholder hashes, so they do not match real tools yet.
- Without a license, scan results and user whitelist entries are capped; real-time
  protection is unlocked in beta builds.
