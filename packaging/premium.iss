#define AppVersion "1.0.0"
#ifndef SourceRoot
  #define SourceRoot ".."
#endif
[Setup]
AppId={{6C1D2A54-0E8B-4B57-9A2F-3D7E51F0B8C4}
AppName=HWP Make Premium
AppVersion={#AppVersion}
AppPublisher=HWP Make
DefaultDirName={localappdata}\Programs\HWP Make Premium
DefaultGroupName=HWP Make Premium
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir={#SourceRoot}\dist
OutputBaseFilename=HWP-Make-Premium-Setup-{#AppVersion}-x64
SetupIconFile={#SourceRoot}\packaging\app.ico
UninstallDisplayIcon={app}\HWP-Make-Premium.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
CloseApplications=yes
RestartApplications=no
InfoAfterFile={#SourceRoot}\packaging\PREMIUM-README.txt

[Languages]
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "바탕 화면에 바로가기 만들기"; GroupDescription: "바로가기:"

[Files]
Source: "{#SourceRoot}\dist\HWP-Make-Premium\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\HWP Make Premium"; Filename: "{app}\HWP-Make-Premium.exe"
Name: "{autodesktop}\HWP Make Premium"; Filename: "{app}\HWP-Make-Premium.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\HWP-Make-Premium.exe"; Description: "HWP Make Premium 실행"; Flags: nowait postinstall skipifsilent

; Uninstall removes program files only. Exams, problems and the login under
; LocalAppData\HWP Make Premium are retained. The Basic app is a separate product.
