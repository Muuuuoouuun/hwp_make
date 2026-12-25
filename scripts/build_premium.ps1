# Builds dist/HWP-Make-Premium-Setup-<version>-x64.exe. Basic keeps its own script and environment.
#   .\scripts\build_premium.ps1 -AccountServer https://... -PublicKey <manage_premium.py public-key>
param([Parameter(Mandatory = $true)][string]$AccountServer, [Parameter(Mandatory = $true)][string[]]$PublicKey,
    [string]$Python = "python", [string]$Iscc = "", [switch]$SkipDependencies, [switch]$AllowLocal)
$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $ProjectRoot
$BuildRoot = Join-Path $ProjectRoot "tmp\premium-build"
$VenvPython = Join-Path $BuildRoot "venv\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $VenvPython)) {
    & $Python -m venv (Join-Path $BuildRoot "venv")
    if ($LASTEXITCODE -ne 0) { throw "Build environment creation failed" }
}
if (-not $SkipDependencies) {
    & $VenvPython -m pip install -r requirements.lock.txt -r packaging/premium-requirements.txt pyinstaller==6.19.0
    if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed" }
}
if (-not $Iscc) {
    $Candidates = @((Join-Path $ProjectRoot "tmp\desktop-build\tools\inno\ISCC.exe"), "C:\Program Files (x86)\Inno Setup 6\ISCC.exe", "C:\Program Files\Inno Setup 6\ISCC.exe")
    $Iscc = $Candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}
if (-not $Iscc) { throw "Inno Setup compiler required. Pass -Iscc with its ISCC.exe path." }
$env:PYTHONIOENCODING = "utf-8"
$ConfigArguments = @("scripts/write_premium_config.py")
if ($AllowLocal) { $ConfigArguments += "--allow-local" }
$ConfigArguments += @("--", $AccountServer) + $PublicKey  # a key may begin with "-"
& $VenvPython @ConfigArguments
if ($LASTEXITCODE -ne 0) { throw "Account server settings are not valid" }
& $VenvPython scripts/fetch_rhwp_cli.py --platform windows-x86_64
if ($LASTEXITCODE -ne 0) { throw "rhwp CLI download failed" }
& $VenvPython scripts/prepare_desktop_build.py premium-build "HWP Make Premium"
if ($LASTEXITCODE -ne 0) { throw "Build assets failed" }
& $VenvPython -m PyInstaller --noconfirm --distpath dist --workpath tmp/premium-build/pyinstaller packaging/premium.spec
if ($LASTEXITCODE -ne 0) { throw "Executable build failed" }
# The built program checks itself on a throwaway profile before it is packed.
$SelfTest = Join-Path $BuildRoot "self-test"
if (Test-Path -LiteralPath $SelfTest) { Remove-Item -LiteralPath $SelfTest -Recurse -Force }
$Process = Start-Process -FilePath "dist\HWP-Make-Premium\HWP-Make-Premium.exe" -ArgumentList "--self-test", "`"$SelfTest`"" -Wait -PassThru
$Report = Join-Path $SelfTest "premium-self-test.json"
if (Test-Path -LiteralPath $Report) { Get-Content -LiteralPath $Report -Encoding UTF8 }
if ($Process.ExitCode -ne 0) { throw "Built application failed its self-test" }
& $Iscc ("/DSourceRoot=" + $ProjectRoot) packaging/premium.iss
if ($LASTEXITCODE -ne 0) { throw "Installer compilation failed" }
Get-FileHash -Algorithm SHA256 dist/HWP-Make-Premium-Setup-1.0.0-x64.exe
