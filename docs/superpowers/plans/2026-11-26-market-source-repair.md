# 我的源批量测试与半自动修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用本机已登录账号拉取「我的源」、批量测扩展接口、半自动修复失败项并在用户确认后 PATCH 回服务器。

**Architecture:** `scripts/source-repair/` 下 Node ESM 流水线：鉴权与拉取 → 备份 → 用 `@wuji-tauri/source-extension` 跑必测方法 → 报告 → 子代理修 JS 到 `fixed/` → 人工确认后上传。工作产物落在 `tmp/source-repair/<date>/`。

**Tech Stack:** Node 20+、tsx、jsdom（DOMParser）、`@wuji-tauri/source-extension`、`@wuji-tauri/fetch`、Bearer JWT。

## Global Constraints

- 账号：`1443842761@qq.com`；鉴权仅本人 Bearer，不写 Mongo。
- 模式半自动 B：上传前必须用户确认。
- API 默认：`https://wuji-server.moshangwangluo.com/v1/api/`
- 不把 `accessToken` 写入仓库或设计文档；`tmp/` 已 gitignore。
- 非用户明确要求不要 `git commit`。

---

### Task 1: 鉴权 + 拉取 + 备份

**Files:**
- Create: `scripts/source-repair/lib/api.mjs`
- Create: `scripts/source-repair/lib/token.mjs`
- Create: `scripts/source-repair/fetch-my-sources.mjs`
- Create: `tmp/source-repair/2026-11-26/original/**`（运行产物）

**Interfaces:**
- Produces: `extractAccessToken(): Promise<string>`
- Produces: `apiGet(path, token): Promise<any>`
- Produces: `manifest.json` + `original/<sourceId>/<contentId>.js`

- [ ] **Step 1: 实现 token 提取**

从 `%LOCALAPPDATA%\com.wuji-app.app\EBWebView\Default\Local Storage\leveldb` 用字符串扫描 `accessToken` 旁的 JWT（`eyJ...`），或接受环境变量 `WUJI_ACCESS_TOKEN`。校验失败则退出码 1。

```js
// token.mjs 核心：优先 process.env.WUJI_ACCESS_TOKEN，否则扫 leveldb/*.ldb + *.log
```

- [ ] **Step 2: 实现 api 客户端**

```js
const API_BASE = process.env.WUJI_API_BASE || 'https://wuji-server.moshangwangluo.com/v1/api/';
export async function apiGet(path, token) {
  const res = await fetch(new URL(path, API_BASE), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}
export async function apiPatch(path, token, body) { /* JSON PATCH */ }
```

- [ ] **Step 3: 拉取并备份**

`GET source/my` → 对每个 content `GET source-content/:id` → 写 `original/` 与 `manifest.json`。对照 `AppData\Roaming\com.wuji-app.app\serverStore.json` 的 email 必须为 `1443842761@qq.com`。

- [ ] **Step 4: 运行验证**

Run: `node scripts/source-repair/fetch-my-sources.mjs`  
Expected: `manifest.json` 含多个 source；每个 content 有对应 `.js` 文件。

---

### Task 2: 扩展接口测试 Runner

**Files:**
- Create: `scripts/source-repair/lib/runner.mjs`（或 `.ts` + tsx）
- Create: `scripts/source-repair/test-sources.mjs`
- Create: `tmp/source-repair/2026-11-26/reports/report.json`
- Create: `tmp/source-repair/2026-11-26/reports/report.md`

**Interfaces:**
- Consumes: `manifest.json` + `original/**/*.js`
- Produces: `testOneContent(meta, code): Promise<MethodResult[]>`
- Produces: `report.json` / `report.md`

- [ ] **Step 1: Node 环境垫片**

安装/使用已有依赖：用 `jsdom` 提供 `window`/`DOMParser`/`Document`；用 tsx 加载 workspace 包 `@wuji-tauri/source-extension`。

- [ ] **Step 2: 按 type 调用 exec* 方法**

book 示例顺序：`execGetRecommendBooks(1)` → `execSearch('玄幻',1)` → 取第一项 `execGetBookDetail(item)` → 取第一章 `execGetContent(item, chapter)`。空结果或抛错（transformResult 吞错时以 `null`/空 list 判失败）。单方法超时 30s。

- [ ] **Step 3: 批量跑并写报告**

并行度默认 3（按 content）。`report.md` 汇总：通过数/失败数，失败列出 sourceName、contentName、method、error。

- [ ] **Step 4: 运行验证**

Run: `pnpm exec tsx scripts/source-repair/test-sources.mjs`  
Expected: 生成完整 report；至少能跑完所有 content（允许部分 failed）。

---

### Task 3: 半自动修复失败项

**Files:**
- Create: `tmp/source-repair/2026-11-26/fixed/<sourceId>/<contentId>.js`
- Create: `tmp/source-repair/2026-11-26/fixed/notes/<contentId>.md`
- Modify: 无仓库源码（仅改 tmp 中的源 JS）

**Interfaces:**
- Consumes: `report.json` 中 `failed` 条目 + original code
- Produces: fixed code + notes；复测更新 report 子集

- [ ] **Step 1: 从 report 列出失败 content（去重）**
- [ ] **Step 2: 每个失败 content 派一个子代理改 JS**（输入错误信息与 code；输出 fixed + 原因；站点永久失效标 `unfixable`）
- [ ] **Step 3: 对 fixed 复测，更新报告中的 `retest` 字段**
- [ ] **Step 4: 生成「可上传清单」`upload-candidates.json`（复测全 passed）**

---

### Task 4: 用户确认后上传

**Files:**
- Create: `scripts/source-repair/upload-fixed.mjs`
- Create: `tmp/source-repair/2026-11-26/upload-log.json`

**Interfaces:**
- Consumes: `upload-candidates.json` + `fixed/**/*.js`
- Produces: `upload-log.json`

- [ ] **Step 1: 脚本支持 `--dry-run`（默认）与 `--execute`（需确认）**
- [ ] **Step 2: 用户确认后** `PATCH source-content/:id` body `{ name, code }`
- [ ] **Step 3: 写 upload-log 并抽查 `GET source-content/:id` 与 fixed 一致**

---

## Spec coverage

| Spec 节 | Task |
|---------|------|
| §4 鉴权 | Task 1 |
| §5 拉取备份 | Task 1 |
| §6 Runner | Task 2 |
| §7 修复 | Task 3 |
| §8 上传门禁 | Task 4 |
| §9 子代理 | Task 2–3 并行；Task 4 串行 |
