# 云同步本地联测

完整步骤（起服、API 双设备脚本、UI 场景清单）见：

**[wuji-server/docs/CLOUD_SYNC_LOCAL_E2E.md](../../wuji-server/docs/CLOUD_SYNC_LOCAL_E2E.md)**

## 客户端快速接入本地 API

```bash
cp .env.development.example .env.development.local
# 确认 VITE_API_BASE_URL=http://localhost:3000/v1/api/
pnpm dev
```

## API 脚本（需先启动 server）

```bash
cd ../wuji-server
$env:SYNC_E2E_EMAIL="..."
$env:SYNC_E2E_PASSWORD="..."
npm run test:sync-e2e
```

## 音乐与漫画接续验收

使用同一测试账号的 Windows 和 Android 客户端，两个方向各走一遍。两端都打开历史记录、历史显示和对应同步分类。

1. 从三首以上的歌单播放第二首，暂停在 1 分 32 秒。先在设备 A 确认上传，再让 B 拉取。B 不应自行播放。点「接着听」，检查歌曲、秒数和下一首，音量保持 B 原值。
2. 保持 B 播放，A 另选一首并暂停。B 拉取时当前音频不得被切换。检查音乐历史里同 ID 不同来源的两首歌曲能分别打开和删除。
3. 分别只手动传音乐进度、只传队列、两者一起传。核对只有进度时可以单曲续播，旧队列不能与新歌曲拼接。关闭历史记录，播放新歌，确认没有新增音乐历史或接续记录。
4. 在长篇漫画滚动到第 12 张，待图片显示后切到后台。在 B 首页从「接着看」打开，检查前面图片加载后仍在第 12 张。再回滚至第 5 张，切换设备验证允许回读。分别检查已收藏与仅有历史的作品。
