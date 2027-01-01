import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
/**
 * 上传 fixed/ 中的源码到服务器。
 * 默认 dry-run；需显式 --execute 才会 PATCH。
 *
 *   node scripts/source-repair/upload-fixed.mjs
 *   node scripts/source-repair/upload-fixed.mjs --execute
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { apiGet, apiPatch } from './lib/api.mjs';
import { extractAccessToken } from './lib/token.mjs';

const RUN_DATE = process.env.SOURCE_REPAIR_DATE || '2026-11-26';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const OUT_ROOT = path.join(REPO_ROOT, 'tmp/source-repair', RUN_DATE);
const CANDIDATES_PATH = path.join(OUT_ROOT, 'upload-candidates.json');
const LOG_PATH = path.join(OUT_ROOT, 'upload-log.json');

const execute = process.argv.includes('--execute');

async function main() {
  if (!existsSync(CANDIDATES_PATH)) {
    throw new Error(`缺少 ${CANDIDATES_PATH}`);
  }

  const { candidates } = JSON.parse(await readFile(CANDIDATES_PATH, 'utf8'));
  if (!Array.isArray(candidates) || candidates.length === 0) {
    throw new Error('upload-candidates 为空');
  }

  const token = await extractAccessToken();
  if (!token) {
    throw new Error('无 accessToken，请重新登录或设置 WUJI_ACCESS_TOKEN');
  }

  console.log(
    execute
      ? `[upload] EXECUTE：将 PATCH ${candidates.length} 项`
      : `[upload] DRY-RUN：仅预览 ${candidates.length} 项（加 --execute 才真正上传）`,
  );

  const log = {
    startedAt: new Date().toISOString(),
    execute,
    entries: [],
  };

  for (const item of candidates) {
    const codePath = path.join(OUT_ROOT, item.fixedFile);
    const code = await readFile(codePath, 'utf8');
    const entry = {
      contentId: item.contentId,
      contentName: item.contentName,
      sourceName: item.sourceName,
      fixedFile: item.fixedFile,
      codeBytes: Buffer.byteLength(code, 'utf8'),
    };

    if (!execute) {
      entry.status = 'dry-run';
      console.log(`  dry-run ${item.sourceName}/${item.contentName} (${item.contentId}) ${entry.codeBytes}B`);
      log.entries.push(entry);
      continue;
    }

    try {
      await apiPatch(`source-content/${item.contentId}`, token, {
        name: item.contentName,
        code,
      });
      entry.status = 'ok';
      // 抽查
      const verify = await apiGet(`source-content/${item.contentId}`, token);
      entry.verified = typeof verify?.code === 'string' && verify.code.length === code.length;
      console.log(
        `  OK ${item.sourceName}/${item.contentName}${
          entry.verified ? ' (verified)' : ' (verify length mismatch)'}`,
      );
    }
    catch (err) {
      entry.status = 'error';
      entry.error = err instanceof Error ? err.message : String(err);
      console.error(`  FAIL ${item.sourceName}/${item.contentName}: ${entry.error}`);
    }
    log.entries.push(entry);
  }

  log.finishedAt = new Date().toISOString();
  await mkdir(OUT_ROOT, { recursive: true });
  await writeFile(LOG_PATH, `${JSON.stringify(log, null, 2)}\n`, 'utf8');
  console.log(`log: ${LOG_PATH}`);
}

main().catch((err) => {
  console.error('[upload]', err instanceof Error ? err.message : err);
  process.exit(1);
});
