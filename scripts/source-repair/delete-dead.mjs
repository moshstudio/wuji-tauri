import { existsSync } from 'node:fs';
/**
 * 删除 delete-candidates.json 中的失效 source-content。
 * 默认 dry-run；加 --execute 才真正 DELETE。
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { apiDelete } from './lib/api.mjs';
import { extractAccessToken } from './lib/token.mjs';

const RUN_DATE = process.env.SOURCE_REPAIR_DATE || '2026-11-26';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const OUT_ROOT = path.join(REPO_ROOT, 'tmp/source-repair', RUN_DATE);
const CANDIDATES_PATH = path.join(OUT_ROOT, 'delete-candidates.json');
const LOG_PATH = path.join(OUT_ROOT, 'delete-log.json');
const execute = process.argv.includes('--execute');

async function main() {
  if (!existsSync(CANDIDATES_PATH)) {
    throw new Error(`缺少 ${CANDIDATES_PATH}`);
  }
  const { candidates } = JSON.parse(await readFile(CANDIDATES_PATH, 'utf8'));
  const token = await extractAccessToken();
  if (!token)
    throw new Error('无 accessToken');

  console.log(
    execute
      ? `[delete] EXECUTE：删除 ${candidates.length} 项`
      : `[delete] DRY-RUN：预览 ${candidates.length} 项`,
  );

  const log = { startedAt: new Date().toISOString(), execute, entries: [] };

  for (const item of candidates) {
    const entry = {
      contentId: item.contentId,
      contentName: item.contentName,
      sourceName: item.sourceName,
      type: item.type,
    };
    if (!execute) {
      entry.status = 'dry-run';
      console.log(`  dry-run ${item.sourceName}/${item.contentName}`);
      log.entries.push(entry);
      continue;
    }
    try {
      await apiDelete(`source-content/${item.contentId}`, token);
      entry.status = 'ok';
      console.log(`  OK deleted ${item.sourceName}/${item.contentName}`);
    }
    catch (err) {
      entry.status = 'error';
      entry.error = err instanceof Error ? err.message : String(err);
      console.error(`  FAIL ${item.sourceName}/${item.contentName}: ${entry.error}`);
    }
    log.entries.push(entry);
  }

  log.finishedAt = new Date().toISOString();
  await writeFile(LOG_PATH, `${JSON.stringify(log, null, 2)}\n`, 'utf8');
  console.log(`log: ${LOG_PATH}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
