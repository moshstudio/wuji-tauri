# Android 打包。-SkipBuild 使用输出目录里现有的五个 APK。
param(
    [string]$OutputDir = (Join-Path $HOME "Desktop\wuji_things"),
    [string]$Notes = "",
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$config = Get-Content (Join-Path $root "src-tauri\tauri.conf.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $config.version
$apkRoot = Join-Path $root "src-tauri\gen\android\app\build\outputs\apk"
$python = Join-Path $root ".venv\Scripts\python.exe"
if (-not (Test-Path $python)) { $python = "python" }

if (-not $SkipBuild) {
    Push-Location $root
    try {
        pnpm tauri android build
        if ($LASTEXITCODE -ne 0) { throw "Android 通用包构建失败" }
        pnpm tauri android build --apk --split-per-abi
        if ($LASTEXITCODE -ne 0) { throw "Android 分架构构建失败" }
    } finally {
        Pop-Location
    }
    New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
    $abis = @{ universal="universal"; arm64="aarch64"; arm="armv7"; x86="i686"; x86_64="x86_64" }
    foreach ($abi in $abis.Keys) {
        $name = "wuji-$version-$($abis[$abi]).apk"
        Copy-Item -LiteralPath "$apkRoot\$abi\release\app-$abi-release.apk" -Destination (Join-Path $OutputDir $name) -Force
    }
}
& $python "$PSScriptRoot\update\uploadToModelScope.py" --platform android --output-dir $OutputDir "--notes=$Notes"
if ($LASTEXITCODE -ne 0) { throw "生成 Android 更新配置失败" }
