import { existsSync } from 'node:fs';
/**
 * 上传 fixed-create 下的国内书籍源到小说new 包。
 * 默认 dry-run；--execute 才 POST。
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { apiPatch, apiPost } from './lib/api.mjs';
import { extractAccessToken } from './lib/token.mjs';

const RUN_DATE = process.env.SOURCE_REPAIR_DATE || '2026-11-26';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const OUT_ROOT = path.join(REPO_ROOT, 'tmp/source-repair', RUN_DATE);
const BOOK_PACKAGE = '68fae4b658019f9b3fd274c7';
const CREATE_DIR = path.join(OUT_ROOT, 'fixed-create', BOOK_PACKAGE);
const LOG_PATH = path.join(OUT_ROOT, 'create-books-upload-log.json');
const execute = process.argv.includes('--execute');

async function main() {
  if (!existsSync(CREATE_DIR))
    throw new Error(`缺少 ${CREATE_DIR}`);
  const files = (await readdir(CREATE_DIR)).filter(f => f.endsWith('.js'));
  const token = await extractAccessToken();
  if (!token)
    throw new Error('无 accessToken');

  console.log(execute ? `[create-books] EXECUTE ${files.length}` : `[create-books] DRY-RUN ${files.length}`);
  const log = { startedAt: new Date().toISOString(), execute, entries: [] };

  for (const file of files) {
    const code = await readFile(path.join(CREATE_DIR, file), 'utf8');
    const nameMatch = code.match(/name\s*=\s*['"]([^'"]+)['"]/);
    const contentName = nameMatch?.[1] || file.replace(/^new-|\.js$/g, '');
    const entry = {
      sourceId: BOOK_PACKAGE,
      contentName,
      type: 'book',
      fixedFile: `fixed-create/${BOOK_PACKAGE}/${file}`,
    };
    if (!execute) {
      entry.status = 'dry-run';
      console.log(`  dry-run ${contentName}`);
      log.entries.push(entry);
      continue;
    }
    try {
      const created = await apiPost('source-content', token, {
        source: BOOK_PACKAGE,
        name: contentName,
        type: 'book',
        code,
        disabled: false,
      });
      entry.status = 'ok';
      entry.newContentId = created?._id || created?.id;
      console.log(`  OK ${contentName} -> ${entry.newContentId}`);
    }
    catch (err) {
      entry.status = 'error';
      entry.error = err instanceof Error ? err.message : String(err);
      console.error(`  FAIL ${contentName}: ${entry.error}`);
    }
    log.entries.push(entry);
  }

  // 顺带把 CMS 里名字不好的改短
  if (execute) {
    const renames = [
      ['6b07c60dfcf233bd601eedb3', '魔都资源'],
      ['6b07c60efcf233bd601eedbd', '虎牙资源'],
    ];
    for (const [id, name] of renames) {
      try {
        await apiPatch(`source-content/${id}`, token, { name });
        console.log(`  RENAME ${id} -> ${name}`);
        log.entries.push({ status: 'renamed', contentId: id, contentName: name });
      }
      catch (err) {
        console.error(`  RENAME FAIL ${id}:`, err instanceof Error ? err.message : err);
      }
    }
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
