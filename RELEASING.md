# Releasing AI Shield AV

How versions are numbered, how a release is built, and what to check before an
installer goes to anyone.

## Version numbers

The version is set in **one place only: `version` in the root `package.json`**.
Everything else reads it from there:

| Where it shows | How it gets there |
|---|---|
| Sidebar in the app (`v0.1.0-beta.1`) | `app.getVersion()` → `app:getVersion` IPC |
| Installer file name, Apps & Features, uninstall entry | `scripts/build.js` passes it to Inno Setup (`/DAppVersion`) |
| File version in Properties → Details (`0.1.0.123`) | `<major>.<minor>.<patch>.<git commit count>` (`/DAppNumVersion`) |
| `renderer/`, `backend/` packages and lockfiles | copied by `scripts/version.js` |

Never edit these by hand; use `npm run release` (or `node scripts/version.js set …`
for a manual fix).

The numbers follow [Semantic Versioning](https://semver.org/):

| Version | Meaning |
|---|---|
| `0.1.0-beta.1`, `-beta.2`, … | Builds for testers (friends, pilot technicians). Bump for every build you hand out. Real-time protection works without a license. |
| `0.1.0` | The same features, declared stable after the betas. |
| `0.1.1` | Bug fixes only. |
| `0.2.0` | New features. Start with `0.2.0-beta.1` if testers should try it first. |
| `1.0.0` | Code-signed, ready for the public. |

Between releases, `package.json` holds the last released version, or `0.1.0-beta.0`
before the first one.

## Day to day

When you make a user-visible change, add a line under `## [Unreleased]` in
[CHANGELOG.md](CHANGELOG.md) (Added / Changed / Fixed / Removed / Security).
The release script refuses to run while that section is empty.

## Cutting a release

Requirements: Windows, Node/npm, [Inno Setup 6](https://jrsoftware.org/isdl.php),
internet access (the build downloads current ClamAV signatures), a clean
working tree on `main`.

ClamAV signatures (`assets/clamav/*.cvd`) are not in git. Every full build
refreshes them with freshclam before packaging, so each installer ships
current signatures. In a fresh checkout, run `npm run signatures` once
(~110 MB download) before scanning in dev. Installed apps then keep them
current on their own (every 4 hours).

```powershell
npm run release -- beta --dry-run    # check everything, change nothing
npm run release -- beta              # 0.1.0-beta.1 → 0.1.0-beta.2
```

Other forms: `stable` (drop `-beta`), `patch`, `minor`, `major`, or an explicit
version such as `0.2.0-beta.1`.

The script:
1. checks branch, clean tree, Inno Setup, changelog and that the tag is free;
2. runs `npm run test:release`;
3. sets the new version in every package/lock file;
4. moves the `[Unreleased]` changelog entries under the new version and date;
5. builds renderer → `dist/win-unpacked` → `dist/installer/AIShieldAV-Setup-<version>.exe`
   (reverting the version bump if the build fails);
6. writes `<installer>.sha256` and `RELEASE_NOTES-<version>.md` next to it;
7. commits `release: v<version>` and creates the tag `v<version>`;
8. prints the push and GitHub Release commands. **It never pushes.**

After running the checklist below:

```powershell
git push origin main --follow-tags
gh release create v0.1.0-beta.1 "dist/installer/AIShieldAV-Setup-0.1.0-beta.1.exe" `
  "dist/installer/AIShieldAV-Setup-0.1.0-beta.1.exe.sha256" `
  --title "AI Shield AV 0.1.0-beta.1" --notes-file "dist/installer/RELEASE_NOTES-0.1.0-beta.1.md" --prerelease
```

(The script prints these with the right version filled in. Leave out `--prerelease`
for stable versions.)

To undo a release that has **not** been pushed: `git tag -d v<version>` then
`git reset --hard HEAD~1`.

## Checklist before sharing a build

Do this on a **fresh Windows VM snapshot**, not on your own machine.

1. **Install:** SmartScreen shows the unsigned warning; the wizard shows the version
   and the "Who uses this PC?" page (and the Defender page only for technicians).
2. **Home install:** Defender stays on (Windows Security), no
   `AIShield_DefenderWatchdog` task, no consent dialog in the app; Dashboard shows
   "Profile: Home user · Microsoft Defender on".
3. **Technician + "Replace Microsoft Defender":** afterwards Windows Security lists
   AI Shield AV and Defender real-time protection is off. **Technician without it:**
   Defender stays on. Silent `/PROFILE=technician /VERYSILENT` installs as technician.
4. **Scanning:** Quick Scan finishes; an EICAR test file is quarantined in both
   profiles; restore and delete from Quarantine work.
5. **Profiles:** a PUA test file (e.g. a hacking tool) is quarantined for Home and
   shows up under "Needs your decision" for Technician; *Allow & restore* puts it
   back and it is not flagged again; *Delete* removes it.
6. **Real-time:** dropping EICAR into Downloads is caught; tray icon turns red, then
   back to green.
7. **Version:** sidebar shows `v<version>`; Apps & Features shows the same; the setup
   exe's Properties → Details shows file version `<x.y.z>.<build>`.
8. **Upgrade:** install the previous release, add a whitelist entry and change a
   setting, then install the new one over it. There is still **one** Apps & Features
   entry, the data survived, and the profile page preselects the previous choice.
   Upgrading from "replace" to "keep Defender" turns Defender back on.
9. **Switching in Settings:** Technician → turn on "Replace Microsoft Defender" →
   consent dialog → Defender off; turn it off again → Defender back on.
10. **Uninstall:** after a replace install, Defender real-time protection is back on
    (check after a restart too) and `schtasks /Query /TN AIShield_DefenderWatchdog`
    reports the task doesn't exist. After a home install, any Defender policy you
    set beforehand (e.g. an exclusion via Group Policy) is still there. The
    "delete user data?" prompt appears.

Only then push and publish.

## Signing keys

Data the app downloads is signed with Ed25519 (`engine/signed-feed.js`). The app
holds only public keys (`config/signing-keys.js`). While a list there is empty,
the app accepts **nothing** of that kind (fail closed).

| Key | Signs | Private key lives in |
|---|---|---|
| `whitelist-…` | the cloud whitelist (`GET /whitelist`) | backend env `WHITELIST_SIGNING_KEY` (+ `WHITELIST_SIGNING_KEY_ID`) |
| `release-…` | release information for the update check | your machine, only while running `npm run release` |

For the release key, `npm run release` reads it from the environment and
refuses to run if the app would not trust it:

```powershell
$env:AISHIELD_RELEASE_SIGNING_KEY_FILE = "D:\keys\release-2026-1.pem"   # outside the repo and OneDrive
$env:AISHIELD_RELEASE_SIGNING_KEY_ID   = "release-2026-1"
npm run release -- beta
```

It then writes `dist/installer/release-<version>.json` (signed version, download
URL, SHA-256 and size of the installer). Upload it with the installer: that file
is how installed apps find the update and check the download. Without it, the
release is fine but nobody is offered it in-app. The GitHub repository must be
public for apps to read the release list (see `config/update.js`).

One-time setup per key:

```powershell
node scripts/generate-signing-key.js whitelist-2026-1   # writes %USERPROFILE%\whitelist-2026-1.pem, prints the public key
```

1. Paste the printed public key into `config/signing-keys.js` and commit it.
2. Put the private key where the table says, then move the `.pem` file into a
   password manager and delete it. Never commit it, and never keep it in OneDrive.
3. Rotate by adding the new public key next to the old one, switching the signer,
   then removing the old public key in a later release.

Anyone with a private key can whitelist files or push updates to every
installation, so treat these keys like a bank password.

## Measuring detection (benchmark)

Run before every release and keep the reports to compare releases:

```powershell
npm run benchmark -- --malware D:\corpus\malware --clean D:\corpus\gsm-tools --label beta2
```

- `--malware`: known malware samples (only on a test VM with Defender's
  real-time protection off, or it removes them). Gives the detection rate, what
  each profile would do, and the list of **missed** samples (the research list).
- `--clean`: known-good files, above all the real GSM tools technicians use.
  Gives the false positives each profile would quarantine or hold. For the
  technician profile this should be zero.
- Output: `dist/benchmark/<time>-<label>/report.md` and `report.json`. It only
  reads files; nothing is quarantined.

## Things that must never change

- `AppId` in `installer/setup.iss` and `$PRODUCT_GUID` in
  `defender/scripts/register-wsc.ps1` / `restore-defender.ps1`. They identify the
  installed app to Windows; changing them breaks upgrades and uninstall for
  everyone who has a copy.
- The data folder name `AIShieldAV` (`%APPDATA%`, `%ProgramData%`): user data lives there.

## Tests

| Command | What it runs |
|---|---|
| `npm test` | every suite except the two that change the machine (~1 min) |
| `npm run test:release` | the release gate; `npm test` minus the backend suites (see `jest.config.js`) |
| `npm run test:node` | plain-Node Jest (the database/whitelist suites fail there) |

`better-sqlite3` is compiled for Electron, so the tests run with
`ELECTRON_RUN_AS_NODE=1 electron …/jest.js` instead of plain Node.

Every test file gets its own temporary `%APPDATA%` and `%ProgramData%`
(`jest.setup-env.js`): some tests empty the quarantine, so they must never see
the real folders of the PC running them.

**Machine-changing suites** (`register-wsc.bug.test.js`, `defender/__tests__/preservation.property.test.js`)
run the real Defender/WSC scripts: they disable Defender and write HKLM. They only
run with `AISHIELD_SYSTEM_TESTS=1`. Use that only on a throwaway VM, from an
elevated shell.

The backend suites need `npm --prefix backend install` first.

## Icons

All icons are built from `assets/icons/logo.png` (512×512, transparent) by
`npm run icons` (`scripts/generate-icons.ps1`):

| File | Used for |
|---|---|
| `icon.ico` | app window, taskbar, installer, Apps & Features |
| `tray-green.ico` | tray: protected (logo as is) |
| `tray-red.ico` | tray: threat found (logo recolored red) |
| `tray-gray.ico` | tray: protection off (grayscale) |
| `installer/images/wizard-large-*.bmp` | installer Welcome/Finish side panel |
| `installer/images/wizard-small-*.bmp` | installer page header |

The app's sidebar and title bar use `renderer/src/assets/logo.png` (192×192 copy).

To change the logo, replace `assets/icons/logo.png` (and the renderer copy), run
`npm run icons`, and commit the generated files.

## Later

- GitHub Actions: tests on every push; build and attach the installer on `v*` tags.
- Download ClamAV signatures at build time instead of committing `.cvd` files
  (`main.cvd` is 87 MB; GitHub rejects files over 100 MB).
- Real hashes for the bundled whitelist, code signing, and an in-app update check
  against GitHub Releases (all needed for 1.0).
