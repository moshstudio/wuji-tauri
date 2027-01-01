# 无极发布

发布仓库为 [moshangstudio/wuji-download](https://modelscope.cn/models/moshangstudio/wuji-download/files)，使用 `master` 分支。安装包按版本放在 `releases/<版本号>/`，客户端从仓库根目录读取 `updater_win.json` 或 `updater_android.json`。

在项目根目录用 PowerShell 7 运行。首次使用需要 Python 3.10 或更高版本。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r scripts/update/requirements.txt
.\.venv\Scripts\modelscope.exe login
```

登录过的机器可复用魔搭 SDK 凭据。自动化环境可以注入 `MODELSCOPE_API_TOKEN`，不要将令牌写入仓库或前端环境文件。

运行 `.\scripts\release.ps1`，按提示选择构建或复用桌面 `wuji_things` 下的安装包。同版本更新说明留空时，保留两个平台各自的日志和发布时间。

已有完整构建时也可以指定输出目录。省略 `--upload` 只生成本地配置。

```powershell
.\.venv\Scripts\python.exe scripts/update/uploadToModelScope.py --output-dir "$HOME\Desktop\wuji_things" --upload
```

脚本校验 Windows x64 EXE 的 Tauri 签名，上传 EXE 和五个 APK，验证远端 SHA-256 和公开下载，再发布两份配置。已发布的同名包内容不同时会中止，请使用新版本号。MSI 和 AAB 不在客户端更新清单中。

## 旧客户端过渡

已发布的 0.3.1 仍读取原域名。首次发布内置魔搭地址的新版本时，先验证魔搭下载，再将两份指向魔搭的更新配置同步到旧入口并刷新缓存。过渡完成前保留旧入口。默认发布流程不会改动它。
