# Windows 打包。-SkipBuild 使用输出目录里现有的安装包。
param(
    [string]$OutputDir = (Join-Path $HOME "Desktop\wuji_things"),
    [string]$Password,
    [string]$Notes = "",
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$config = Get-Content (Join-Path $root "src-tauri\tauri.conf.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$name = "$($config.productName)_$($config.version)_x64-setup.exe"
$nsis = Join-Path $root "src-tauri\target\release\bundle\nsis"
$python = Join-Path $root ".venv\Scripts\python.exe"
if (-not (Test-Path $python)) { $python = "python" }

if (-not $SkipBuild) {
    if ([string]::IsNullOrWhiteSpace($Password)) { throw "需要 Windows 更新签名密码" }
    $previous = $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
    Push-Location $root
    try {
        $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $Password
        pnpm run tauri:build
        if ($LASTEXITCODE -ne 0) { throw "Windows 构建失败" }
    } finally {
        $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $previous
        Pop-Location
    }
    New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
    Copy-Item -LiteralPath (Join-Path $nsis $name), (Join-Path $nsis "$name.sig") -Destination $OutputDir -Force
}
if (Test-Path -LiteralPath (Join-Path $OutputDir "$name.sig")) {
    Copy-Item -LiteralPath (Join-Path $OutputDir "$name.sig") -Destination (Join-Path $PSScriptRoot "update") -Force
}
& $python "$PSScriptRoot\update\uploadToModelScope.py" --platform win --output-dir $OutputDir "--notes=$Notes"
if ($LASTEXITCODE -ne 0) { throw "生成 Windows 更新配置失败" }
