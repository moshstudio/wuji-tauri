import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
/**
 * 根据 cn-source-probe.json 的 cmsNew，生成 CMS 扩展并写入 create-candidates.json。
 * 默认 dry-run；--write 写文件；--execute 写文件并 POST。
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
const PROBE_PATH = path.join(OUT_ROOT, 'cn-source-probe.json');
const CMS_PACKAGE = '69a79c03b2e8d4a64ddb7e35';
const CREATE_DIR = path.join(OUT_ROOT, 'fixed-create', CMS_PACKAGE);
const CANDIDATES_PATH = path.join(OUT_ROOT, 'create-candidates.json');
const LOG_PATH = path.join(OUT_ROOT, 'create-upload-log.json');

const writeFiles = process.argv.includes('--write') || process.argv.includes('--execute');
const execute = process.argv.includes('--execute');

/** 跳过与已有源重复的别名 */
const skipNames = new Set(['金鹰1', '无尽me', '无尽资源', '360资源', '光速资源', '极速资源', '丫丫点播']);

function slugId(name) {
  const short = String(name).replace(/\s+/g, '').slice(0, 8);
  return `cms-cn-${randomBytes(4).toString('hex')}-${short}`;
}

function cmsCode(name, baseUrl) {
  const id = slugId(name);
  return `class CustomCmsVideoExtension extends CmsVideoExtension {
  id = '${id}';
  name = '${name}';
  version = '1.0.0';

  constructor() {
    super();
    this.baseUrl = '${baseUrl}';
  }

  async getRecommendVideos(pageNo, type) {
    pageNo = pageNo || 1;
    if (!type) {
      const data = await this.fetchCategoryVideos(pageNo);
      if (data?.list?.length) {
        const tabType = data.type || data.list[0]?.tags || '最新';
        return [{
          type: typeof tabType === 'string' ? tabType : String(tabType),
          list: data.list,
          page: data.page,
          totalPage: data.totalPage,
          pageSize: data.pageSize,
        }];
      }
    }
    return await super.getRecommendVideos(pageNo, type);
  }

  async search(keyword, pageNo) {
    return await super.search(keyword, pageNo);
  }

  async getVideoDetail(item) {
    return await super.getVideoDetail(item);
  }

  async getPlayUrl(item, resource, episode) {
    return await super.getPlayUrl(item, resource, episode);
  }
}

return CustomCmsVideoExtension;
`;
}

async function main() {
  if (!existsSync(PROBE_PATH))
    throw new Error(`缺少 ${PROBE_PATH}`);
  const probe = JSON.parse(await readFile(PROBE_PATH, 'utf8'));
  const cmsNew = (probe.cmsNew || probe.cmsOk || []).filter(
    x => x.ok && !skipNames.has(x.name),
  );

  // 同名去重：金鹰资源 优先正式 api.php 路径
  const byName = new Map();
  for (const item of cmsNew) {
    if (!byName.has(item.name))
      byName.set(item.name, item);
  }
  const list = [...byName.values()];

  console.log(
    execute
      ? `[create-cms] EXECUTE ${list.length}`
      : writeFiles
        ? `[create-cms] WRITE ${list.length}`
        : `[create-cms] DRY-RUN ${list.length}`,
  );

  await mkdir(CREATE_DIR, { recursive: true });
  const candidates = [];

  for (const item of list) {
    const fileName = `new-${item.name}.js`;
    const fixedFile = `fixed-create/${CMS_PACKAGE}/${fileName}`;
    const abs = path.join(OUT_ROOT, fixedFile);
    const code = cmsCode(item.name, item.baseUrl);
    if (writeFiles) {
      await writeFile(abs, code, 'utf8');
      console.log(`  wrote ${item.name} -> ${fixedFile}`);
    }
    else {
      console.log(`  dry-run ${item.name} ${item.baseUrl}`);
    }
    candidates.push({
      sourceId: CMS_PACKAGE,
      contentName: item.name,
      type: 'video',
      fixedFile,
      baseUrl: item.baseUrl,
      probeMs: item.ms,
    });
  }

  await writeFile(CANDIDATES_PATH, `${JSON.stringify({ candidates }, null, 2)}\n`, 'utf8');
  console.log(`candidates: ${CANDIDATES_PATH}`);

  if (!execute)
    return;

  const token = await extractAccessToken();
  if (!token)
    throw new Error('无 accessToken');

  const log = { startedAt: new Date().toISOString(), execute: true, entries: [] };
  for (const item of candidates) {
    const code = await readFile(path.join(OUT_ROOT, item.fixedFile), 'utf8');
    const entry = { ...item };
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
  await writeFile(LOG_PATH, `${JSON.stringify(log, null, 2)}\n`, 'utf8');
  console.log(`log: ${LOG_PATH}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
