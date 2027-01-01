import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));

const SHIM_MAP = {
  '@wuji-tauri/fetch': path.join(LIB_DIR, 'fetch-node-shim.mjs'),
  'tauri-plugin-mywebview-api': path.join(LIB_DIR, 'webview-node-stub.mjs'),
  '@tauri-apps/api/core': path.join(LIB_DIR, 'tauri-core-stub.mjs'),
};

/**
 * @param {string} specifier
 * @param {import('node:module').ResolveHookContext} context
 * @param {import('node:module').ResolveHookNext} nextResolve
 */
export async function resolve(specifier, context, nextResolve) {
  if (SHIM_MAP[specifier]) {
    return {
      url: pathToFileURL(SHIM_MAP[specifier]).href,
      shortCircuit: true,
    };
  }

  if (specifier.includes('?raw')) {
    const base = specifier.replace(/\?raw$/, '');
    const resolved = await nextResolve(base, context);
    return {
      url: `${resolved.url}?raw`,
      shortCircuit: true,
    };
  }

  return nextResolve(specifier, context);
}

/**
 * @param {string} url
 * @param {import('node:module').LoadHookContext} context
 * @param {import('node:module').LoadHookNext} nextLoad
 */
export async function load(url, context, nextLoad) {
  if (url.includes('?raw')) {
    const filePath = url.replace(/\?raw$/, '');
    const source = await readFile(new URL(filePath));
    return {
      format: 'module',
      source: `export default ${JSON.stringify(source.toString('utf8'))};`,
      shortCircuit: true,
    };
  }

  return nextLoad(url, context);
}
