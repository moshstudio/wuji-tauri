# Windows 和 Android 一键发布。可跳过已有构建，上传前会校验两个平台的文件。
param([string]$OutputDir = (Join-Path $HOME "Desktop\wuji_things"))

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$config = Get-Content (Join-Path $root "src-tauri\tauri.conf.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $config.version
Write-Host "无极 $version  |  $OutputDir"
if ((Read-Host "确认版本号无误？(y/N)") -ne "y") { return }

$windows = Join-Path $OutputDir "$($config.productName)_${version}_x64-setup.exe"
$android = Join-Path $OutputDir "wuji-$version-universal.apk"
$buildWin = !(Test-Path -LiteralPath $windows) -or (Read-Host "重新打包 Windows？(y/N)") -eq "y"
$buildAndroid = !(Test-Path -LiteralPath $android) -or (Read-Host "重新打包 Android？(y/N)") -eq "y"
$upload = (Read-Host "发布至魔搭 moshangstudio/wuji-download？(y/N)") -eq "y"
if (!$buildWin -and !$buildAndroid -and !$upload) { return }
$notes = Read-Host "更新说明（留空保留同版本的原说明）"

if ($buildWin) {
    $secure = Read-Host "Windows 更新签名密码" -AsSecureString
    try {
        $password = [System.Net.NetworkCredential]::new("", $secure).Password
        & "$PSScriptRoot\build-all-win.ps1" -OutputDir $OutputDir -Notes $notes -Password $password
    } finally {
        $password = $null
        $secure.Dispose()
    }
}
if ($buildAndroid) {
    & "$PSScriptRoot\build-all-android.ps1" -OutputDir $OutputDir -Notes $notes
}
if ($upload) {
    $python = Join-Path $root ".venv\Scripts\python.exe"
    if (-not (Test-Path $python)) { $python = "python" }
    & $python "$PSScriptRoot\update\uploadToModelScope.py" --output-dir $OutputDir "--notes=$notes" --upload
    if ($LASTEXITCODE -ne 0) { throw "魔搭发布或校验失败，请检查上面的错误信息" }
    Write-Host "无极 $version 已发布并验证" -ForegroundColor Green
}
