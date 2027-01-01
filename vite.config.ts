import { cpSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { VantResolver } from '@vant/auto-import-resolver';
import Vue from '@vitejs/plugin-vue';
import AutoImport from 'unplugin-auto-import/vite';
import Components from 'unplugin-vue-components/vite';
import { defineConfig, normalizePath } from 'vite';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

const host = process.env.TAURI_DEV_HOST;

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  plugins: [
    Vue(),
    AutoImport({
      resolvers: [VantResolver()],
    }),
    Components({
      resolvers: [VantResolver()],
    }),
    nodePolyfills(),
    {
      name: 'wuji-public-assets',
      apply: 'build',
      writeBundle({ dir }) {
        if (!dir)
          throw new Error('缺少构建输出目录');
        // 源编辑器只编辑 JavaScript，保留编辑器和 TS worker 及中英文界面。
        const publicDir = path.resolve(__dirname, 'public');
        cpSync(publicDir, dir, {
          recursive: true,
          filter(file) {
            const name = path.relative(publicDir, file).split(path.sep).join('/');
            return !/^vs\/assets\/(?:css|html|json)\.worker-/.test(name)
              && !/^vs\/nls\.messages\.(?!zh-cn\.|zh-tw\.)/.test(name);
          },
        });
      },
    },
  ],
  build: { copyPublicDir: false },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, `./src`),
    },
    dedupe: ['vue', 'vue-router'],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    warmup: {
      clientFiles: ['./src/main.ts', './src/styles/index.css', './src/views/tabbar/index.vue', './src/views/home/index.vue'],
    },
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell vite to ignore watching `src-tauri`
      ignored: [
        // Windows 下监听 Rust 编译产物会阻塞首屏模块的转换和响应。
        '**/target/**',
        '**/.history/**',
        '**/.venv/**',
        `${normalizePath(path.resolve(__dirname, 'tmp'))}/**`,
        '**/src-tauri/**',
        '**/tauri-plugin-*/android/**',
        '**/tauri-plugin-*/src/**',
      ],
    },
  },
  optimizeDeps: {
    entries: ['index.html'],
    // Vant 组件由插件注入，入口扫描看不到这些首屏依赖。
    include: [
      'vant/es',
      ...[
        'action-sheet',
        'button',
        'cell',
        'cell-group',
        'checkbox',
        'config-provider',
        'dialog',
        'icon',
        'loading',
        'popover',
        'popup',
        'sidebar',
        'sidebar-item',
        'tabbar',
        'tabbar-item',
        'tag',
      ].map(name => `vant/es/${name}/style/index`),
    ],
    exclude: [
      'tauri-plugin-commands-api',
      'tauri-plugin-mediasession-api',
      'tauri-plugin-mywebview-api',
    ],
  },
}));
