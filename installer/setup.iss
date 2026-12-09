; ============================================================
; AI Shield AV — Inno Setup 6 Installer Script
; Requirements: 22.1, 22.2, 22.3, 22.4, 22.5
;
; Build pipeline (Stage 3):
;   iscc installer\setup.iss
;
; Source files are taken from electron-builder's unpacked output:
;   ..\dist\win-unpacked\*
;
; The installer runs Defender-disable and WSC-registration steps at the
; end of installation (Req 22.4) via the [Run] section below.
; The application also supports re-triggering from Settings via
; electron/first-run.js if the install-time registration fails.
; ============================================================

#define AppName      "AI Shield AV"

; Version is injected by scripts/build.js from package.json:
;   iscc /DAppVersion=0.1.0-beta.1 /DAppNumVersion=0.1.0.1 installer\setup.iss
; The defaults below only apply to a manual `iscc installer\setup.iss` run.
; AppVersion is the display version (may contain "-beta.N"); AppNumVersion is
; the purely numeric a.b.c.d form Windows requires for file-version resources.
#ifndef AppVersion
  #define AppVersion "0.0.0-dev"
#endif
#ifndef AppNumVersion
  #define AppNumVersion "0.0.0.0"
#endif

#define AppPublisher "AI Shield"
#define AppURL       "https://aishield.io"
#define AppExeName   "AI Shield AV.exe"
#define ServiceName  "AIShieldAVService"

; ============================================================
[Setup]
; ---- Identity ----
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}
AppUpdatesURL={#AppURL}

; ---- Privileges (Req 22.1) ----
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=

; ---- Architecture (64-bit install on x64) ----
ArchitecturesInstallIn64BitMode=x64
ArchitecturesAllowed=x64

; ---- Directories ----
DefaultDirName={autopf}\AIShieldAV
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
AllowNoIcons=yes

; ---- Output ----
OutputDir=..\dist\installer
OutputBaseFilename=AIShieldAV-Setup-{#AppVersion}
SetupIconFile=..\assets\icons\icon.ico

; ---- Version resource of the setup exe (Properties → Details) ----
VersionInfoVersion={#AppNumVersion}
VersionInfoProductVersion={#AppNumVersion}
VersionInfoProductTextVersion={#AppVersion}
VersionInfoCompany={#AppPublisher}
VersionInfoDescription={#AppName} Setup

; ---- Compression ----
; LZMA2 solid: 206 MB vs 244 MB with zip (measured 2026-12-10), ~1.5 min more
; per build. Most of the rest is ClamAV signatures (already compressed) and
; Electron; downloading signatures at install time is the next big saving.
Compression=lzma2/max
SolidCompression=yes

; ---- Wizard appearance (Req 22.2) ----
WizardStyle=modern
DisableWelcomePage=no
; Logo images, generated from assets/icons/logo.png by `npm run icons`.
; Inno Setup picks the best size for the screen DPI from each list.
WizardImageFile=images\wizard-large-100.bmp,images\wizard-large-200.bmp
WizardSmallImageFile=images\wizard-small-100.bmp,images\wizard-small-200.bmp

; ---- License (Req 22.2) ----
LicenseFile=license.txt

; ---- Uninstall ----
UninstallDisplayName={#AppName}
UninstallDisplayIcon={app}\{#AppExeName}
CreateUninstallRegKey=yes

; ---- Registry uninstaller entry (Req 22.5) ----
; Written automatically by Inno Setup for the [UninstallDelete] and
; [Registry] sections below. The canonical uninstall key path is:
;   HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\AIShieldAV
;
; AppId is the app's PERMANENT identity: Inno Setup uses it to detect an
; existing install for upgrades and uninstall. NEVER change it after the
; first public build (v0.1.0-beta.1), or upgrades will create a second entry.
AppId={{B5AC6EA3-5FB2-4AD8-8B85-8114D24D6999}}

; ---- Misc ----
ShowLanguageDialog=no
LanguageDetectionMethod=none
MinVersion=10.0.17763

; ============================================================
[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

; ============================================================
; Multi-step wizard pages (Req 22.2):
;   1. Welcome
;   2. License Agreement  (LicenseFile= above)
;   3. Installation folder (DefaultDirPage auto-shown)
;   4. Tasks (optional desktop shortcut — below)
;   5. Installation progress
;   6. Completion screen
; ============================================================

; ============================================================
[Tasks]
; Optional desktop shortcut — checked by default (Req 22.2)
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; \
    GroupDescription: "{cm:AdditionalIcons}"; Flags: checkedonce

; ============================================================
[Files]
; Copy all application files from electron-builder's unpacked output (Req 22.3)
; The source directory contains the Electron app, ClamAV binaries + DLLs,
; bundled virus definitions, PowerShell scripts, and all other assets.
Source: "..\dist\win-unpacked\*"; DestDir: "{app}"; \
    Flags: ignoreversion recursesubdirs createallsubdirs

; ============================================================
[Icons]
; Start Menu shortcut
Name: "{group}\{#AppName}";          FileName: "{app}\{#AppExeName}"; \
    WorkingDir: "{app}"
Name: "{group}\Uninstall {#AppName}"; FileName: "{uninstallexe}"

; Desktop shortcut — only created if the task checkbox was ticked
Name: "{autodesktop}\{#AppName}";    FileName: "{app}\{#AppExeName}"; \
    WorkingDir: "{app}"; Tasks: desktopicon

; ============================================================
[Registry]
; Add application entry to Windows uninstaller list (Req 22.5)
; (Inno Setup also writes its own key; this mirrors the explicit path
;  specified in the requirements for custom metadata.)
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\AIShieldAV"; \
    ValueType: string; ValueName: "DisplayName";          ValueData: "{#AppName}"; \
    Flags: uninsdeletekey
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\AIShieldAV"; \
    ValueType: string; ValueName: "DisplayVersion";       ValueData: "{#AppVersion}"
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\AIShieldAV"; \
    ValueType: string; ValueName: "Publisher";            ValueData: "{#AppPublisher}"
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\AIShieldAV"; \
    ValueType: string; ValueName: "URLInfoAbout";         ValueData: "{#AppURL}"
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\AIShieldAV"; \
    ValueType: string; ValueName: "InstallLocation";      ValueData: "{app}"
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\AIShieldAV"; \
    ValueType: string; ValueName: "UninstallString";      ValueData: "{uninstallexe}"

; Profile chosen on the "Who uses this PC?" page. The app copies these into its
; settings once per install run (electron/install-choice.js, keyed by InstallStamp).
; disable-defender.ps1 adds DefenderReplaced=1 here; restore-defender.ps1 reads it.
Root: HKLM; Subkey: "Software\AIShieldAV"; Flags: uninsdeletekey
Root: HKLM; Subkey: "Software\AIShieldAV"; \
    ValueType: string; ValueName: "InstallProfile"; ValueData: "{code:GetInstallProfile}"
Root: HKLM; Subkey: "Software\AIShieldAV"; \
    ValueType: string; ValueName: "DefenderMode";   ValueData: "{code:GetDefenderMode}"
Root: HKLM; Subkey: "Software\AIShieldAV"; \
    ValueType: string; ValueName: "InstallStamp";   ValueData: "{code:GetInstallStamp}"

; Auto-start with Windows in system tray (Req 11.1, 12.1)
Root: HKLM; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; \
    ValueType: string; ValueName: "{#AppName}"; \
    ValueData: """{app}\{#AppExeName}"" --minimized"; \
    Flags: uninsdeletevalue

; ============================================================
; POST-INSTALL: DEFENDER REPLACEMENT (Req 22.4)
; ============================================================
;
; Run disable-defender.ps1 and register-wsc.ps1 at the end of
; installation so that AI Shield AV replaces Microsoft Defender
; immediately, without requiring the user to open the app first.
; Both scripts are installed to {app}\resources\scripts\ by
; electron-builder's extraFiles configuration.
;
; disable-defender.ps1 is best-effort (Tamper Protection may block it).
; register-wsc.ps1 creates registry keys under
; HKLM\SOFTWARE\Microsoft\Security Center\Provider\Av_{GUID} which
; causes Windows to recognize AI Shield AV as the active antivirus.
; ============================================================

[Run]
; Defender steps depend on the profile page:
;   Home user, or technician keeping Defender  -> Defender is left alone
;   Technician + "Replace Microsoft Defender"  -> steps 1 and 2
;   Was "replace" before, now keeping Defender  -> step 1b restores it

; Step 1 - Disable Defender real-time monitoring (best-effort; technician opt-in only)
; The script logs its own output to ProgramData\AIShieldAV\defender-watchdog.log
; and the first-run module logs to AppData\AIShieldAV\error.log.
Filename: "powershell.exe"; \
    Parameters: "-ExecutionPolicy Bypass -NonInteractive -File ""{app}\resources\scripts\disable-defender.ps1"""; \
    Flags: runhidden waituntilterminated; StatusMsg: "Configuring Windows Defender..."; \
    Check: ShouldReplaceDefender

; Step 1b - Upgrade from "replace" to "keep Defender": turn Defender back on
Filename: "powershell.exe"; \
    Parameters: "-ExecutionPolicy Bypass -NonInteractive -File ""{app}\resources\scripts\restore-defender.ps1"""; \
    Flags: runhidden waituntilterminated; StatusMsg: "Turning Microsoft Defender back on..."; \
    Check: ShouldRestoreDefender

; Step 2 - Register AI Shield AV with Windows Security Center (best-effort; replace mode only)
Filename: "powershell.exe"; \
    Parameters: "-ExecutionPolicy Bypass -NonInteractive -File ""{app}\resources\scripts\register-wsc.ps1"""; \
    Flags: runhidden waituntilterminated; StatusMsg: "Registering AI Shield AV with Windows Security Center..."; \
    Check: ShouldReplaceDefender

; Step 3 - Launch AI Shield AV to activate real-time protection immediately
Filename: "{app}\{#AppExeName}"; \
    Description: "Launch {#AppName}"; \
    Flags: nowait postinstall skipifsilent

; ============================================================
; UNINSTALL SEQUENCE (Req 22.5)
; ============================================================

; Step 1 — Stop and remove the background service
[UninstallRun]
; Stop the node-windows service before files are deleted.
; Uses SC to stop then delete; errors are ignored (service may not be running).
Filename: "sc.exe"; Parameters: "stop ""{#ServiceName}"""; \
    Flags: runhidden waituntilterminated; RunOnceId: "StopService"
Filename: "sc.exe"; Parameters: "delete ""{#ServiceName}"""; \
    Flags: runhidden waituntilterminated; RunOnceId: "DeleteService"

; Step 2 — Re-enable Windows Defender (Req 22.5, 21.5)
; Always runs: the script only reverses Defender settings when AI Shield
; replaced Defender (DefenderReplaced marker / watchdog task / WinDefend
; Start=4), so coexist installs keep any Defender policy an admin set.
; Runs restore-defender.ps1 with ExecutionPolicy Bypass and NonInteractive flags.
; The script is installed to {app}\resources\scripts\ by electron-builder's
; extraFiles configuration (defender/scripts/ → resources/scripts/).
Filename: "powershell.exe"; \
    Parameters: "-ExecutionPolicy Bypass -NonInteractive -File ""{app}\resources\scripts\restore-defender.ps1"""; \
    Flags: runhidden waituntilterminated; RunOnceId: "RestoreDefender"

; ============================================================
[UninstallDelete]
; Remove the application installation directory entirely
Type: filesandordirs; Name: "{app}"

; ============================================================
[Code]
// ============================================================
// Profile pages: "Who uses this PC?" + (technicians only) "Microsoft Defender".
// Silent installs: /PROFILE=home|technician  /REPLACEDEFENDER=1
// ============================================================

const
  APP_REG_KEY = 'Software\AIShieldAV';
  UNINSTALL_REG_KEY = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\AIShieldAV';

var
  ProfilePage: TInputOptionWizardPage;
  DefenderPage: TInputOptionWizardPage;
  InstallStamp: String;
  PreviouslyReplaced: Boolean;

function IsTechnician: Boolean;
begin
  Result := ProfilePage.SelectedValueIndex = 1;
end;

function ShouldReplaceDefender: Boolean;
begin
  Result := IsTechnician and DefenderPage.Values[0];
end;

// Restore Defender during an upgrade when it was replaced before and the user
// now keeps it. restore-defender.ps1 itself also checks for evidence first.
function ShouldRestoreDefender: Boolean;
begin
  Result := PreviouslyReplaced and (not ShouldReplaceDefender);
end;

function GetInstallProfile(Param: String): String;
begin
  if IsTechnician then Result := 'technician' else Result := 'home';
end;

function GetDefenderMode(Param: String): String;
begin
  if ShouldReplaceDefender then Result := 'replace' else Result := 'coexist';
end;

function GetInstallStamp(Param: String): String;
begin
  Result := InstallStamp;
end;

procedure InitializeWizard;
var
  PrevProfile, PrevMode, ParamProfile: String;
  Marker: Cardinal;
begin
  // Unique per install run: the app applies the choice once per stamp.
  InstallStamp := GetDateTimeString('yyyymmddhhnnss', #0, #0) + '-' + IntToStr(Random(1000000));

  // Previous choice (upgrade). Installs from before these pages had no
  // InstallProfile and always replaced Defender.
  if not RegQueryStringValue(HKLM, APP_REG_KEY, 'InstallProfile', PrevProfile) then PrevProfile := '';
  if not RegQueryStringValue(HKLM, APP_REG_KEY, 'DefenderMode', PrevMode) then PrevMode := '';
  PreviouslyReplaced := (PrevMode = 'replace')
    or (RegQueryDWordValue(HKLM, APP_REG_KEY, 'DefenderReplaced', Marker) and (Marker = 1))
    or ((PrevProfile = '') and RegKeyExists(HKLM, UNINSTALL_REG_KEY));

  ProfilePage := CreateInputOptionPage(wpLicense,
    'Who uses this PC?',
    'AI Shield adjusts how it treats hacking, flashing and unlock tools.',
    'Real malware is always blocked, whatever you choose. You can change this later in Settings.',
    True, False);
  ProfilePage.Add('Home user' + #13#10 +
    '   Strict protection. Hacking and cracking tools are blocked.');
  ProfilePage.Add('GSM / phone repair technician' + #13#10 +
    '   Flashing, unlock and box tools are not blocked: verified tools are allowed,' + #13#10 +
    '   unknown ones are held in quarantine and you decide.');

  DefenderPage := CreateInputOptionPage(ProfilePage.ID,
    'Microsoft Defender',
    'Keep Microsoft Defender on, or let AI Shield replace it?',
    'By default AI Shield runs alongside Microsoft Defender, and Defender stays on.' + #13#10 + #13#10 +
    'Microsoft Defender may block or remove some flashing and unlock tools. If you replace it, ' +
    'Defender is turned OFF and AI Shield is your only antivirus. Uninstalling AI Shield turns Defender back on.',
    False, False);
  DefenderPage.Add('Replace Microsoft Defender (turn it off)');

  // Defaults: command line > previous install > Home / keep Defender.
  ParamProfile := Lowercase(ExpandConstant('{param:PROFILE|}'));
  if ParamProfile = '' then ParamProfile := PrevProfile;
  if ParamProfile = 'technician' then ProfilePage.SelectedValueIndex := 1
  else ProfilePage.SelectedValueIndex := 0;

  if ExpandConstant('{param:REPLACEDEFENDER|}') <> '' then
    DefenderPage.Values[0] := ExpandConstant('{param:REPLACEDEFENDER|}') = '1'
  else
    DefenderPage.Values[0] := (PrevMode = 'replace');
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = DefenderPage.ID) and (not IsTechnician);
end;

// ============================================================
// Pascal Script — handles the optional AppData deletion prompt
// after uninstallation completes (Req 22.5).
// ============================================================

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  AppDataDir: string;
  MsgResult: Integer;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    // The app stores its data under app.getPath('appData') = Roaming
    // (database/init.js), which Inno Setup calls {userappdata}.
    AppDataDir := ExpandConstant('{userappdata}\AIShieldAV');

    // Only prompt if the AppData directory actually exists
    if DirExists(AppDataDir) then
    begin
      MsgResult := MsgBox(
        'Do you want to delete your user data (scan history, whitelist, quarantine, and settings)?' + #13#10 + #13#10 +
        'Location: ' + AppDataDir + #13#10 + #13#10 +
        'Click Yes to permanently delete user data, or No to keep it.',
        mbConfirmation,
        MB_YESNO
      );

      if MsgResult = IDYES then
      begin
        DelTree(AppDataDir, True, True, True);
      end;
    end;
  end;
end;
