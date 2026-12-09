param(
    [string]$Version = "1.0.0",
    [string]$CliVersion = "1.6.0",
    [switch]$SkipCliDownload
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$DistDir = Join-Path $Root "dist\ceresflows-flasher-windows-amd64"
$ZipPath = Join-Path $Root "dist\ceresflows-flasher-$Version-windows-amd64.zip"

Write-Host "=== [1/4] Building Web UI ===" -ForegroundColor Cyan
Push-Location (Join-Path $Root "web")
if (!(Test-Path "node_modules")) { npm ci }
npm run build
if ($LASTEXITCODE -ne 0) { throw "Web UI build failed" }
Pop-Location

Write-Host "=== [2/4] Building Go binary (Windows amd64, CGO_ENABLED=0) ===" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $DistDir, "$DistDir\bin" | Out-Null

Push-Location $Root
$env:CGO_ENABLED = "0"
$env:GOOS = "windows"
$env:GOARCH = "amd64"
go build -ldflags="-s -w" -o "$DistDir\ceresflows-flasher.exe" ./cmd/flasher
if ($LASTEXITCODE -ne 0) { throw "Go build failed" }
Pop-Location

Write-Host "=== [3/4] Copying external assets (boards, libraries, drivers, locales, presets, branding) ===" -ForegroundColor Cyan
foreach ($dir in @("boards", "libraries", "drivers", "locales", "presets")) {
    $target = Join-Path $DistDir $dir
    if (Test-Path $target) { Remove-Item -Recurse -Force $target }
    Copy-Item -Recurse -Force (Join-Path $Root $dir) $target
}
Copy-Item -Force "$Root\branding.json" "$DistDir\branding.json"
Copy-Item -Force "$Root\CHANGELOG.md" "$DistDir\CHANGELOG.md"
Copy-Item -Force "$Root\LICENSE" "$DistDir\LICENSE"
Copy-Item -Force "$Root\README.md" "$DistDir\README.md"

if (!$SkipCliDownload) {
    Write-Host "=== [4/4] Bundling arduino-cli v$CliVersion (Windows 64bit) ===" -ForegroundColor Cyan
    $cliUrl = "https://github.com/arduino/arduino-cli/releases/download/v$CliVersion/arduino-cli_${CliVersion}_Windows_64bit.zip"
    $tmpZip = Join-Path $env:TEMP "arduino-cli-$CliVersion-win64.zip"
    if (!(Test-Path $tmpZip)) {
        Invoke-WebRequest -Uri $cliUrl -OutFile $tmpZip
    }
    Expand-Archive -Path $tmpZip -DestinationPath "$DistDir\bin" -Force
}

if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
$zipItems = @(
    "$DistDir\ceresflows-flasher.exe",
    "$DistDir\bin",
    "$DistDir\boards",
    "$DistDir\libraries",
    "$DistDir\drivers",
    "$DistDir\locales",
    "$DistDir\presets",
    "$DistDir\branding.json",
    "$DistDir\CHANGELOG.md",
    "$DistDir\LICENSE",
    "$DistDir\README.md"
)
Compress-Archive -Path $zipItems -DestinationPath $ZipPath -Force
$sizeMB = [math]::Round((Get-Item $ZipPath).Length / 1MB, 1)
Write-Host "DONE! Portable package: $ZipPath ($sizeMB MB)" -ForegroundColor Green
