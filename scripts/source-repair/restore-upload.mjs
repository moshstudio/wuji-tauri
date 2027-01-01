import { existsSync } from 'node:fs';
/**
 * 将 fixed-restore/ 重新 POST 回原 source 包。
 * 默认 dry-run；加 --execute 才上传。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { apiPost } from './lib/api.mjs';
import { extractAccessToken } from './lib/token.mjs';

const RUN_DATE = process.env.SOURCE_REPAIR_DATE || '2026-11-26';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const OUT_ROOT = path.join(REPO_ROOT, 'tmp/source-repair', RUN_DATE);
const CANDIDATES_PATH = path.join(OUT_ROOT, 'restore-candidates.json');
const LOG_PATH = path.join(OUT_ROOT, 'restore-upload-log.json');
const execute = process.argv.includes('--execute');

async function main() {
  if (!existsSync(CANDIDATES_PATH))
    throw new Error(`缺少 ${CANDIDATES_PATH}`);
  const { candidates } = JSON.parse(await readFile(CANDIDATES_PATH, 'utf8'));
  const token = await extractAccessToken();
  if (!token)
    throw new Error('无 accessToken');

  console.log(
    execute
      ? `[restore] EXECUTE POST ${candidates.length} 项`
      : `[restore] DRY-RUN ${candidates.length} 项`,
  );

  const log = { startedAt: new Date().toISOString(), execute, entries: [] };

  for (const item of candidates) {
    const codePath = path.join(OUT_ROOT, item.fixedFile);
    if (!existsSync(codePath)) {
      console.error(`  MISS ${item.contentName}: ${item.fixedFile}`);
      log.entries.push({ ...item, status: 'missing-file' });
      continue;
    }
    const code = await readFile(codePath, 'utf8');
    const entry = {
      sourceId: item.sourceId,
      contentName: item.contentName,
      type: item.type,
      oldContentId: item.oldContentId,
      fixedFile: item.fixedFile,
    };
    if (!execute) {
      entry.status = 'dry-run';
      console.log(`  dry-run ${item.contentName}`);
      log.entries.push(entry);
      continue;
    }
    try {
      const created = await apiPost('source-content', token, {
        source: item.sourceId,
        name: item.contentName,
        type: item.type,
        code,
        disabled: false,
      });
      entry.status = 'ok';
      entry.newContentId = created?._id || created?.id;
      console.log(`  OK ${item.contentName} -> ${entry.newContentId}`);
    }
    catch (err) {
      entry.status = 'error';
      entry.error = err instanceof Error ? err.message : String(err);
      console.error(`  FAIL ${item.contentName}: ${entry.error}`);
    }
    log.entries.push(entry);
  }

  log.finishedAt = new Date().toISOString();
  await mkdir(OUT_ROOT, { recursive: true });
  await writeFile(LOG_PATH, `${JSON.stringify(log, null, 2)}\n`, 'utf8');
  console.log(`log: ${LOG_PATH}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
