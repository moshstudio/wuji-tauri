import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

const JWT_RE =
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;

const TOKEN_CACHE = path.join(REPO_ROOT, 'tmp/source-repair/.token-cache');

function levelDbDir() {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  return path.join(
    localAppData,
    'com.wuji-app.app',
    'EBWebView',
    'Default',
    'Local Storage',
    'leveldb',
  );
}

/** 将 buffer 解码为可搜索的 ASCII 视图（处理 UTF-16 LE 与混杂 null） */
function buffersToSearchableText(buf) {
  const parts = [];

  // 原始 latin1（保留 eyJ 等 ASCII 片段）
  parts.push(buf.toString('latin1'));

  // UTF-16 LE：去掉 \0 后合并
  if (buf.length >= 2) {
    try {
      const u16 = buf.toString('utf16le');
      parts.push(u16.replace(/\u0000/g, ''));
    } catch {
      /* ignore */
    }
  }

  // 逐字节拼接非零字节
  let compact = '';
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b !== 0) compact += String.fromCharCode(b);
  }
  parts.push(compact);

  return parts.join('\n');
}

function pickJwtNearAccessToken(text) {
  const lower = text.toLowerCase();
  const key = 'accesstoken';
  let idx = 0;
  while (idx < lower.length) {
    const at = lower.indexOf(key, idx);
    if (at === -1) break;
    const windowStart = Math.max(0, at - 80);
    const windowEnd = Math.min(text.length, at + 4096);
    const slice = text.slice(windowStart, windowEnd);
    const matches = slice.match(JWT_RE);
    if (matches?.length) {
      return matches[0];
    }
    idx = at + key.length;
  }
  return null;
}

function pickAnyJwt(text) {
  const matches = text.match(JWT_RE);
  return matches?.[0] ?? null;
}

async function scanLevelDb() {
  const dir = levelDbDir();
  if (!dir || !existsSync(dir)) {
    return null;
  }

  let entries;
  try {
    entries = await readdir(dir);
  } catch {
    return null;
  }

  const files = entries.filter((f) => /\.(ldb|log)$/i.test(f));
  let fallback = null;

  for (const name of files) {
    const filePath = path.join(dir, name);
    let buf;
    try {
      buf = await readFile(filePath);
    } catch {
      continue;
    }
    const text = buffersToSearchableText(buf);
    const near = pickJwtNearAccessToken(text);
    if (near) return near;
    if (!fallback) {
      const any = pickAnyJwt(text);
      if (any) fallback = any;
    }
  }

  return fallback;
}

async function readTokenCache() {
  if (!existsSync(TOKEN_CACHE)) return null;
  try {
    const raw = (await readFile(TOKEN_CACHE, 'utf8')).trim();
    return raw || null;
  } catch {
    return null;
  }
}

/** 将 token 写入本地缓存（仅 tmp，已在 gitignore） */
export async function cacheAccessToken(token) {
  await mkdir(path.dirname(TOKEN_CACHE), { recursive: true });
  await writeFile(TOKEN_CACHE, token, 'utf8');
}

/**
 * 按优先级获取 Bearer token：
 * 1. WUJI_ACCESS_TOKEN
 * 2. tmp/source-repair/.token-cache
 * 3. WebView2 leveldb 扫描
 */
export async function extractAccessToken() {
  const fromEnv = process.env.WUJI_ACCESS_TOKEN?.trim();
  if (fromEnv) return fromEnv;

  const cached = await readTokenCache();
  if (cached) return cached;

  const fromDb = await scanLevelDb();
  if (fromDb) return fromDb;

  return null;
}