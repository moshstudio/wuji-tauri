import { existsSync } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { apiGet } from './lib/api.mjs';
import { extractAccessToken } from './lib/token.mjs';

const EXPECTED_EMAIL = '1443842761@qq.com';
const RUN_DATE = process.env.SOURCE_REPAIR_DATE || '2026-11-26';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const OUT_ROOT = path.join(REPO_ROOT, 'tmp/source-repair', RUN_DATE);
const ORIGINAL_DIR = path.join(OUT_ROOT, 'original');
const MANIFEST_PATH = path.join(ORIGINAL_DIR, 'manifest.json');
const TOKEN_CACHE = path.join(REPO_ROOT, 'tmp/source-repair/.token-cache');

function serverStorePath() {
  return path.join(
    os.homedir(),
    'AppData',
    'Roaming',
    'com.wuji-app.app',
    'serverStore.json',
  );
}

function parseStoredUserInfo(storeRaw) {
  const store = JSON.parse(storeRaw);
  const userInfoField = store.userInfo;
  if (typeof userInfoField === 'string') {
    return JSON.parse(userInfoField);
  }
  if (userInfoField && typeof userInfoField === 'object') {
    return userInfoField;
  }
  return null;
}

async function assertAccountEmail() {
  const storeFile = serverStorePath();
  if (!existsSync(storeFile)) {
    throw new Error(
      `未找到 serverStore：${storeFile}，请确认无极客户端已登录`,
    );
  }
  const raw = await readFile(storeFile, 'utf8');
  const userInfo = parseStoredUserInfo(raw);
  const email = userInfo?.email;
  if (email !== EXPECTED_EMAIL) {
    throw new Error(
      `账号 email 不匹配：期望 ${EXPECTED_EMAIL}，当前 ${email ?? '(无)'}`,
    );
  }
}

function stripCodeFromContentMeta(item) {
  const { code: _code, ...rest } = item;
  return rest;
}

async function main() {
  const token = await extractAccessToken();
  if (!token) {
    console.error(
      '[source-repair] 无法获取 accessToken。\n'
      + '  请设置环境变量 WUJI_ACCESS_TOKEN，或重新打开无极客户端登录后再试。\n'
      + '  也可将 token 写入 tmp/source-repair/.token-cache（单行，勿提交 git）。',
    );
    process.exit(1);
  }

  await assertAccountEmail();

  console.error('[source-repair] 账号校验通过，拉取 source/my …');
  const sources = await apiGet('source/my', token);
  if (!Array.isArray(sources)) {
    throw new TypeError('source/my 返回非数组');
  }

  await mkdir(ORIGINAL_DIR, { recursive: true });

  const manifest = {
    fetchedAt: new Date().toISOString(),
    date: RUN_DATE,
    accountEmail: EXPECTED_EMAIL,
    sourceCount: sources.length,
    contentCount: 0,
    sources: [],
    errors: [],
  };

  let contentTotal = 0;

  for (const source of sources) {
    const sourceId = source._id;
    const sourceName = source.name;
    const contentsMeta = source.sourceContents ?? [];

    const sourceEntry = {
      _id: sourceId,
      name: sourceName,
      isPublic: source.isPublic,
      permissions: source.permissions,
      contents: [],
    };

    const sourceDir = path.join(ORIGINAL_DIR, String(sourceId));
    await mkdir(sourceDir, { recursive: true });

    for (const meta of contentsMeta) {
      const contentId = meta._id;
      const outFile = path.join(sourceDir, `${contentId}.js`);
      try {
        let full;
        if (existsSync(outFile)) {
          const code = await readFile(outFile, 'utf8');
          full = {
            ...meta,
            code,
            _id: contentId,
            name: meta.name,
            type: meta.type,
          };
          console.error(
            `[source-repair] 跳过已存在 ${sourceName}/${meta.name}`,
          );
        }
        else {
          full = await apiGet(`source-content/${contentId}`, token);
          const code = full.code ?? '';
          await writeFile(outFile, code, 'utf8');
        }

        sourceEntry.contents.push({
          ...stripCodeFromContentMeta(full),
          file: `original/${sourceId}/${contentId}.js`,
        });
        contentTotal++;
      }
      catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        manifest.errors.push({
          sourceId,
          sourceName,
          contentId,
          contentName: meta.name,
          error: msg,
        });
        console.error(
          `[source-repair] 拉取失败 source=${sourceName} content=${meta.name}: ${msg}`,
        );
      }
    }

    manifest.sources.push(sourceEntry);
  }

  manifest.contentCount = contentTotal;
  await writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');

  console.log(
    `源包: ${manifest.sourceCount}，子源(content): ${manifest.contentCount}${
      manifest.errors.length
        ? `，失败: ${manifest.errors.length}`
        : ''}`,
  );
  console.log(`manifest: ${MANIFEST_PATH}`);
}

main().catch(async (err) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error('[source-repair] 致命错误:', msg);
  if (msg.includes('401') || /Token已过期|Unauthorized/i.test(msg)) {
    if (existsSync(TOKEN_CACHE)) {
      try {
        await unlink(TOKEN_CACHE);
        console.error(
          '[source-repair] 已删除过期的 tmp/source-repair/.token-cache；请重新打开客户端登录，或设置 WUJI_ACCESS_TOKEN。',
        );
      }
      catch {
        /* ignore */
      }
    }
    else {
      console.error(
        '[source-repair] 请重新打开无极客户端登录，或设置环境变量 WUJI_ACCESS_TOKEN。',
      );
    }
  }
  process.exit(1);
});
