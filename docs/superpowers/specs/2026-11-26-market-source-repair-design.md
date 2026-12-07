# 我的源批量测试与半自动修复

日期：2026-11-26  
账号：`1443842761@qq.com`（本机已登录）  
模式：**方案 1 + 半自动 B**（先测后修，上传前人工确认）

## 0. 再次执行（@ 本文件即按此跑）

用户在对话里 **@ 本文件**，就是要求按本节把流水线再跑一遍。读完本节后直接执行，不要只复述本文。下文第 1 节起是同一套流程的设计说明。

### 0.1 本次要做的事

对本账号在源市场创建的全部源包：拉取并备份 → 按类型测每个子源的每个必测接口 → 只修失败项并写入独立文件夹 → 复测 → **停下来把可上传清单给用户看**。用户在当次对话里明确同意上传之后，才 `PATCH`。

默认不做这些（除非用户在同一条消息里另外写明）：删除源、恢复已删源、新建国内站点、改源包元数据、`git commit`。

### 0.2 约束

- 账号必须是 `1443842761@qq.com`。对照 `%APPDATA%\com.wuji-app.app\serverStore.json` 的 `userInfo.email`，不匹配就停。
- 鉴权只用本人 Bearer。Token 顺序：环境变量 `WUJI_ACCESS_TOKEN` → `tmp/source-repair/.token-cache`（单行，不提交）→ 本机 WebView LevelDB。401 或拿不到 token 时停，请用户在无极客户端重新登录。不要把密码或 token 写进仓库、本文或聊天记录。
- API 基址：`https://wuji-server.moshangwangluo.com/v1/api/`（可用 `WUJI_API_BASE` 覆盖）。不直连 Mongo。
- 工作目录用**当天日期**，避免覆盖 2026-11-26 的历史产物：

```text
$env:SOURCE_REPAIR_DATE = '<YYYY-MM-DD>'
tmp/source-repair/<YYYY-MM-DD>/
  original/<sourceId>/<contentId>.js
  original/manifest.json
  reports/report.json
  reports/report.md
  fixed/<sourceId>/<contentId>.js
  fixed/notes/<contentId>.md
  upload-candidates.json
  upload-log.json
```

`tmp/` 已 gitignore。限速，避免打爆目标站和自家 API。

### 0.3 步骤

**1. 拉取备份**

```powershell
$env:SOURCE_REPAIR_DATE = '<YYYY-MM-DD>'
node scripts/source-repair/fetch-my-sources.mjs
```

`GET source/my`，再对每个 content `GET source-content/:id`，写入 `original/` 与 `manifest.json`。单个拉取失败记入报告，继续其余项。

**2. 全量测试**

用 `scripts/source-repair/lib/runner.mjs` 的 `testOneContent`。入口脚本 `test-sources.mjs` 若还不存在，按 `retest-deleted.mjs` 的写法补一个批量入口：先 `import './lib/register-hooks.mjs'`，再 `installDomShim()`，读本次 `manifest.json` 和 `original/` 里的 code，跑完写出 `reports/report.json` 与 `reports/report.md`。

同一子源内方法串行；不同子源可并行（默认并发 2～3，`SOURCE_REPAIR_CONCURRENCY`）。单方法超时默认 15000ms（`SOURCE_REPAIR_TIMEOUT_MS`）。搜索词：小说「玄幻」，音乐「爱情」，漫画 / 写真 / 影视「测试」。

必测方法与链式取样（详情及之后用搜索或推荐结果的第一条；没有样本则下游 `skipped`）：

| type | 方法（按此顺序） |
|------|------|
| book | `getRecommendBooks` → `search` → `getBookDetail` → `getContent` |
| comic | `getRecommendComics` → `search` → `getComicDetail` → `getContent` |
| photo | `getRecommendList` → `search` → `getPhotoDetail` |
| song | `getRecommendPlaylists` → `getRecommendSongs` → `searchPlaylists` → `searchSongs` → `getPlaylistDetail` → `getSongUrl` → `getLyric` |
| video | `getRecommendVideos` → `search` → `getVideoDetail` → `getPlayUrl` |

判定：不抛错，且返回值通过 runner 里的最小校验（列表非空、详情有 id 与标题、正文/图片/播放地址/歌词非空）。`null`、空列表、超时、结构不符都是 `failed`。报告每行含 `sourceId`、`sourceName`、`contentId`、`contentName`、`type`、`method`、`status`（`passed` / `failed` / `skipped`）、`error`、`durationMs`。

**3. 修复失败项**

只处理至少一个必测方法为 `failed` 的子源。每个失败子源单独改：输入是 `original` 里的 code 和失败方法及错误；输出写到 `fixed/<sourceId>/<contentId>.js`，说明写到 `fixed/notes/<contentId>.md`。常见改法：域名、选择器或正则、请求头、编码、分页。站点已关则在说明里标 `unfixable`，不放入上传清单。修完用同一 `testOneContent` 对 `fixed` 复测。多个子源可并行，但不要写同一个文件。

**4. 可上传清单（到这里停）**

只有复测后全部必测方法都是 `passed` 的子源才写入 `upload-candidates.json`（`skipped` 不算通过）。向用户列出：源包名、子源名、contentId、改了什么、复测结果，以及 `unfixable` 清单。然后停。不要执行 `upload-fixed.mjs --execute`。

**5. 上传（仅当用户明确同意）**

用户确认后：

```powershell
node scripts/source-repair/upload-fixed.mjs
node scripts/source-repair/upload-fixed.mjs --execute
```

先 dry-run，再 `--execute`。`PATCH source-content/:id`，body 为 `{ name, code }`（code 为 fixed 版本）。写 `upload-log.json`，并用 `GET source-content/:id` 抽查 code 长度与本地一致。

### 0.4 做完要汇报

源包数、子源数、通过 / 失败 / 不可修复数量、可上传清单路径、是否已上传。未上传时明确说还在等确认。

## 1. 目标

对本账号在源市场创建的全部源包（`GET /source/my`）：

1. 拉取每个 `source-content` 的完整 `code`
2. 按类型逐个执行扩展「接口」方法，记录成败
3. 对失败项半自动修复 JS，写入独立文件夹
4. **经用户确认后**再 `PATCH` 回服务器

非目标：不改云同步里的本地订阅列表；不直连 Mongo；不绕过 JWT。

## 2. 范围与对象

| 对象 | 定义 |
|------|------|
| 源包 | 服务端 `Source`，`owner` = 当前用户 |
| 子源 | `SourceContent`（`type` + `code`） |
| 接口 | 客户端扩展抽象方法（非 HTTP），见下表 |

必测方法（除 `constructor`）：

| type | 方法 |
|------|------|
| book | `getRecommendBooks`, `search`, `getBookDetail`, `getContent` |
| comic | `getRecommendComics`, `search`, `getComicDetail`, `getContent` |
| photo | `getRecommendList`, `search`, `getPhotoDetail` |
| song | `getRecommendPlaylists`, `getRecommendSongs`, `searchPlaylists`, `searchSongs`, `getPlaylistDetail`, `getSongUrl`, `getLyric` |
| video | `getRecommendVideos`, `search`, `getVideoDetail`, `getPlayUrl` |

测试判定：方法不抛错且返回值符合扩展约定（非空列表或合法详情结构，按类型最小校验）。链式依赖（如 content 需先 search→detail 拿章节）由测试 runner 自动串数据。

## 3. 架构

```
[本机 WebView accessToken]
        │
        ▼
┌───────────────────┐
│  fetch-my-sources │  GET /source/my + GET /source-content/:id
└─────────┬─────────┘
          ▼
   original/ 备份
          │
          ▼
┌───────────────────┐
│  test-runner      │  加载 source-extension，逐方法执行
└─────────┬─────────┘
          ▼
   report.json / report.md
          │
          ▼
┌───────────────────┐
│  fix agents       │  仅失败 content；输出到 fixed/
└─────────┬─────────┘
          ▼
   复测 → 可上传清单
          │
   【用户确认】
          ▼
┌───────────────────┐
│  upload           │  PATCH /source-content/:id
└───────────────────┘
```

工作目录（仓库内，可 gitignore）：

```
tmp/source-repair/2026-11-26/
  original/<sourceId>/<contentId>.js
  original/manifest.json          # 源包与 content 元数据
  reports/report.json
  reports/report.md
  fixed/<sourceId>/<contentId>.js
  fixed/notes/<contentId>.md      # 修复说明
  upload-log.json
```

API 基址：`https://wuji-server.moshangwangluo.com/v1/api/`（与客户端默认一致；可用环境变量覆盖）。

## 4. 鉴权

1. 从 Tauri WebView2 LevelDB（`%LOCALAPPDATA%\com.wuji-app.app\EBWebView\Default\Local Storage\leveldb`）提取 `accessToken`；或由用户提供临时 token。
2. 请求头：`Authorization: Bearer <token>`。
3. 首次请求校验 `userInfo.email === 1443842761@qq.com`（可对照 `serverStore.json`）；不匹配则中止。
4. 若 401：提示重新打开客户端登录，不落库密码、不在文档中保存 token。

## 5. 拉取与备份

1. `GET source/my` → 源包列表（含 `sourceContents` 元数据，无 code）。
2. 对每个 content：`GET source-content/:id` → 含 `code`。
3. 写入 `original/` 与 `manifest.json`（id、name、type、version、父源 name）。
4. 拉取失败记入报告，不阻断其余项。

## 6. 测试 Runner

实现位置建议：`scripts/source-repair/`（Node ESM），复用或动态加载 `packages/source-extension` 的 `load*ExtensionString`。

每个 content：

1. 按 `type` 实例化扩展类。
2. 按方法表顺序执行；后续方法所需 id/url 从上一步成功结果中取样。
3. 超时（建议单方法 30s）、网络错误、空结果、结构不符 → `failed` + `error` 字符串。
4. 并行度：按 **源包** 分片给子代理/进程，同一 content 内方法串行。

`report.json` 条目字段：`sourceId`, `sourceName`, `contentId`, `contentName`, `type`, `method`, `status`(`passed|failed|skipped`), `error?`, `durationMs`。

## 7. 修复（半自动）

1. 仅处理至少有一个 `failed` 的 content。
2. 每个失败 content 派一个子代理：输入 = 原始 code + 失败方法与错误；输出 = 修订 code + 简短原因说明。
3. 修订写入 `fixed/...`；**不得**直接 PATCH。
4. 对 `fixed` 复测；仍失败则留在「未修好」列表，可再开一轮。
5. 常见修复方向（不保证都能修）：域名变更、选择器/正则失效、HTTP 头、编码、分页参数。明显站点永久关闭 → 标记 `unfixable`，不上传。

## 8. 上传门禁

1. 生成「可上传清单」：`fixed` 中复测全部必测方法 `passed` 的 content。
2. **必须用户明确确认**后，才对清单项执行 `PATCH source-content/:id`，body：`{ name, code }`（code 为 fixed 版本）。
3. 记录 `upload-log.json`：contentId、旧/新摘要、HTTP 状态、时间。
4. 默认不修改源包元数据（`PATCH /source/:id`）；除非修复说明要求改名等且用户同意。

## 9. 子代理分工

| 角色 | 职责 | 并行 |
|------|------|------|
| 鉴权拉取 | token、my 列表、备份 | 串行一次 |
| 测试 worker | 按源包跑 runner | 多包并行 |
| 修复 worker | 单 content 改 JS + 说明 | 多 content 并行（文件不重叠） |
| 上传 | 确认后串行 PATCH | 串行 |

主会话只做编排、门禁与汇总，不把「测+修+传」塞进单一巨型任务。

## 10. 风险与约束

- Token 设备绑定：失效则停，引导重登。
- 站点反爬/地区限制可能导致误报失败；修复前人工看一眼错误类型。
- 大量请求注意限速，避免打爆目标站与自家 API。
- `tmp/source-repair/` 含源码与可能的敏感 URL，不提交 git（加入 `.gitignore`）。
- 不在聊天或仓库中持久化明文 token。

## 11. 成功标准

- 本账号全部源包已备份到 `original/`。
- `report.md` 覆盖每个 content 的每个必测方法。
- 失败项有 `fixed/` 尝试或明确 `unfixable` 原因。
- 仅在用户确认后上传；`upload-log.json` 与服务器内容一致可抽查。
