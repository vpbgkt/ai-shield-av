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
- **Protection profiles.** The installer asks "Home user" or "GSM / phone repair
  technician" (silent install: `/PROFILE=technician`); changeable in Settings.
  - Detections are sorted into categories (malware, hacking/GSM tool, adware,
    packed, suspicious, test) and a policy decides per profile: allow, warn,
    hold for your decision, or quarantine.
  - Malware is always quarantined, for every profile, even if its hash is whitelisted.
  - Technicians: verified (whitelisted) flashing/unlock tools are allowed; unknown
    ones are held so you decide. Home users: hacking and cracking tools are blocked.
- **"Needs your decision"** panel (Dashboard, Quarantine): allow & restore (and
  trust the file from now on), keep in quarantine, or delete.
- ClamAV now reports potentially unwanted apps and heuristic hits; the profile
  policy decides what happens to them.
- Every detection and decision is recorded (local detections log).
- **In-app updates** (Settings → Updates): checks once a day (can be turned
  off), offers only signed releases (betas only to beta builds), downloads the
  installer and verifies its signed SHA-256 before and right before running it.
- Windows antivirus built on ClamAV 1.5.4 with a warm `clamd` daemon for fast scans,
  and a `clamscan` fallback.
- Quick, custom-folder and full-drive scans with live progress, threat counts and
  scan history.
- Real-time protection: file-system monitor on default and user-chosen folders,
  with a startup sweep.
- Quarantine with restore and permanent delete.
- Whitelist of trusted GSM repair tools, plus user entries and cloud sync.
- Expiro file-infector detection, disinfection and dedicated protection layer.
- Microsoft Defender stays on by default (AI Shield runs alongside it).
  Technicians can opt in to replacing it (installer checkbox or Settings, with
  consent): Defender disable with a watchdog and Windows Security Center
  registration; switching back or uninstalling restores Defender.
- Licensing with offline grace period.
- Inno Setup installer with Start-menu and desktop shortcuts and auto-start in the tray.
- `aishield` command-line tool (`npm run cli`) for scans, disinfection and status.

### Security
- The cloud whitelist must be signed (Ed25519): the app rejects unsigned,
  tampered, unknown-key and older (replayed) feeds, so a hacked or spoofed server
  cannot whitelist malware. No cloud entries are accepted until a signing key is
  configured (see RELEASING.md). Entries dropped from the feed are revoked.
- Backend: per-IP rate limits, constant-time API key check, 16 KB request limit.

### Changed
- Telemetry is opt-in: off by default, and switched off on existing installs
  (it was on by default without asking; no data was ever sent).
- Product renamed from GSM Shield AV to **AI Shield AV**.
- New AI Shield robot-shield logo everywhere: app icon, taskbar, sidebar and title
  bar, installer wizard, and tray (green = protected, red = threat, gray = protection off).
- Version is shown in the sidebar and set only in `package.json`.

### Fixed
- **Virus signatures were never updated after installation**: the updater was
  not connected ("Definition updater not available"), freshclam had no
  configuration, and nothing ran on a schedule, so every install kept the
  signatures it was built with (the bundled ones were from June 2026). Signatures
  now update 1 minute after start and every 4 hours (and from Settings), clamd
  reloads them at once, and the version shown is the real ClamAV daily version.
- Each build now downloads current signatures before packaging, so installers
  no longer ship months-old ones; freshclam's per-machine state file
  (`freshclam.dat`, with a unique id) is no longer shipped to every user.
- Scans would have stopped with "daily.cvd is missing" after the first
  incremental signature update (freshclam stores it as daily.cld).
- The installer shipped the ClamAV engine and signatures twice; it is now about
  206 MB instead of 371 MB (LZMA2 compression plus the duplicate removed).
- Defender was disabled even when the consent prompt was never answered; now only
  an explicit "Agree" (or the installer checkbox) counts.
- Uninstall no longer removes Defender policies on PCs where AI Shield never
  replaced Defender (e.g. policies set by an IT department).
- On-demand scans ignored the whitelist; whitelisted tools are now handled by the
  profile policy in every scan.
- Tests no longer touch the real quarantine, database or service config of the
  PC running them.
- Restoring a quarantined file to a different folder produced an unusable
  (still encoded) file; it is now decoded like a normal restore, and an existing
  file at the destination is never overwritten.
- Uninstaller now finds and offers to delete user data in `%APPDATA%\AIShieldAV`.
- Uninstalling also removes Defender watchdog tasks and Security Center entries left
  by pre-release GSM Shield builds.

### Known limitations
- Installer and app are not code-signed (SmartScreen warning on install).
- Bundled whitelist entries use placeholder hashes, so they do not match real tools yet.
- Without a license, scan results and user whitelist entries are capped; real-time
  protection is unlocked in beta builds.
