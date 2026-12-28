; Inno Setup 6 installer script for Kada Windows Desktop Companion
; Build via desktop\windows\package.ps1 or:
;   ISCC.exe /DAppVersion=0.8.1 /DStageDir=build /DOutDir=release installer.iss

#ifndef AppVersion
  #define AppVersion "0.8.1"
#endif
#ifndef StageDir
  #define StageDir "build"
#endif
#ifndef OutDir
  #define OutDir "release"
#endif

[Setup]
AppId={{8E9F4A1C-4B2C-4E7B-9D1A-5F3E8A7C2D11}
AppName=Kada
AppVersion={#AppVersion}
AppVerName=Kada {#AppVersion}
AppPublisher=Kada AI Labs
AppPublisherURL=https://github.com/muzizhi7/kada
AppSupportURL=https://github.com/muzizhi7/kada/issues
DefaultDirName={autopf}\Kada
DefaultGroupName=Kada
DisableProgramGroupPage=yes
LicenseFile=..\..\LICENSE
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutDir}
OutputBaseFilename=Kada-{#AppVersion}-windows-x64-setup
SetupIconFile=kada.ico
UninstallDisplayIcon={app}\KadaPet.exe
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
CloseApplicationsFilter=KadaPet.exe
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Kada"; Filename: "{app}\KadaPet.exe"; IconFilename: "{app}\KadaPet.exe"
Name: "{autodesktop}\Kada"; Filename: "{app}\KadaPet.exe"; IconFilename: "{app}\KadaPet.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\KadaPet.exe"; Description: "{cm:LaunchProgram,Kada}"; Flags: nowait postinstall skipifsilent
