; Script generated for TurboGet Download Manager Setup
; Inno Setup 6 Script

#define MyAppName "TurboGet"
; The version comes from apps/desktop/package.json (scripts/build-installer.mjs passes /DMyAppVersion=...)
#ifndef MyAppVersion
  #define MyAppVersion "0.0.0"
#endif
#define MyAppPublisher "Danishapes"
#define MyAppURL "https://github.com/Danishapes/turboget"
#define MyAppExeName "TurboGet.exe"

[Setup]
; App Metadata
AppId={{9F579044-6C0D-47C4-9A4B-3F4DA0CEF81B}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\{#MyAppName}
DisableProgramGroupPage=yes
DefaultGroupName={#MyAppName}
OutputDir=..\release\installer
OutputBaseFilename=TurboGet_Installer_v{#MyAppVersion}
Compression=lzma2/ultra64
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
WizardStyle=modern
SetupIconFile=..\apps\desktop\assets\icon.ico
CloseApplications=force
VersionInfoVersion={#MyAppVersion}
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName} Download Manager
DisableWelcomePage=no

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: checkedonce


[InstallDelete]
Type: files; Name: "{app}\native-host\turboget-host.cmd.old"

[Files]
; All files from portable win-unpacked directory
Source: "..\release\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autoprograms}\{#MyAppName}\Carpeta Extensión Navegadores"; Filename: "{app}\extension"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Registry]
; Register Chrome Native Messaging Host
Root: HKCU; Subkey: "Software\Google\Chrome\NativeMessagingHosts\com.turboget.downloader"; ValueType: string; ValueData: "{app}\native-host\com.turboget.downloader.json"; Flags: uninsdeletekey
; Register Edge Native Messaging Host
Root: HKCU; Subkey: "Software\Microsoft\Edge\NativeMessagingHosts\com.turboget.downloader"; ValueType: string; ValueData: "{app}\native-host\com.turboget.downloader.json"; Flags: uninsdeletekey
; Register Brave Native Messaging Host
Root: HKCU; Subkey: "Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.turboget.downloader"; ValueType: string; ValueData: "{app}\native-host\com.turboget.downloader.json"; Flags: uninsdeletekey
; Register Opera Native Messaging Host
Root: HKCU; Subkey: "Software\Opera Software\Opera Stable\NativeMessagingHosts\com.turboget.downloader"; ValueType: string; ValueData: "{app}\native-host\com.turboget.downloader.json"; Flags: uninsdeletekey

[Run]
; Auto-register extension and run TurboGet on finish
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
; Automatic update (silent install launched by TurboGet itself with /RELAUNCH=1): reopen TurboGet
Filename: "{app}\{#MyAppExeName}"; Flags: nowait; Check: WantRelaunch


[UninstallRun]
; TurboGet keeps running in the tray: close it so its files can be removed
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden; RunOnceId: "KillTurboGet"

[Code]
// The in-app updater passes /RELAUNCH=1 so TurboGet opens again after a silent update.
function WantRelaunch(): Boolean;
begin
  Result := ExpandConstant('{param:RELAUNCH|0}') = '1';
end;

// Close a running TurboGet (it hides in the tray) before files are replaced,
// otherwise an update could keep running the old version.
// Older extension builds keep a native-host TurboGet.exe alive and the browser
// restarts it, so kill a few times right before the files are copied.
procedure KillTurboGet();
var
  ResultCode, I: Integer;
  Launcher: String;
begin
  // Take the native-host launcher away first so the browser cannot respawn it
  // while files are being replaced (the new install writes a fresh one).
  Launcher := ExpandConstant('{app}\native-host\turboget-host.cmd');
  if FileExists(Launcher) then
  begin
    DeleteFile(Launcher + '.old');
    RenameFile(Launcher, Launcher + '.old');
  end;
  for I := 1 to 4 do
  begin
    Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM {#MyAppExeName}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Sleep(400);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  KillTurboGet();
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssInstall then
    KillTurboGet();
end;
