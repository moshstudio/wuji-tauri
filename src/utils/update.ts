import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';
import { fetch } from '@wuji-tauri/fetch';
import semver from 'semver';
import { closeDialog, Progress, showConfirmDialog, showDialog, showFailToast, showToast } from 'vant';
import { h, ref } from 'vue';
import { useDisplayStore } from '@/store';

/**
 * 格式化文件大小
 * @param {number} bytes 文件大小(字节)
 * @returns {string} 格式化后的字符串
 */
function formatFileSize(bytes: number) {
  if (bytes === 0)
    return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${Number.parseFloat((bytes / k ** i).toFixed(2))} ${sizes[i]}`;
}

async function confirmUpdate(version: string, notes: string | undefined, confirmButtonText: string) {
  return showConfirmDialog({
    title: `发现新版本 ${version}`,
    message: notes || '有新版本可用',
    messageAlign: 'left',
    confirmButtonText,
    cancelButtonText: '暂不升级',
  }).then(action => action === 'confirm', () => false);
}

async function windowsCheckAndUpdate() {
  const update = await check();
  if (!update)
    return false;
  if (!await confirmUpdate(update.version, update.body, '立即升级'))
    return true;

  const downloaded = ref(0);
  const total = ref(0);
  let visible = true;
  void showDialog({
    title: `正在下载新版本 ${update.version}`,
    showConfirmButton: false,
    showCancelButton: true,
    cancelButtonText: '后台下载',
    closeOnPopstate: false,
    message: () => h('div', { class: 'py-3' }, [
      total.value ? h(Progress, { percentage: Math.min(100, downloaded.value * 100 / total.value), showPivot: false }) : null,
      h('p', { class: 'mt-3 text-xs' }, `已下载 ${formatFileSize(downloaded.value)}${total.value ? ` / ${formatFileSize(total.value)}` : ''}`),
    ]),
  }).catch(() => { visible = false; });

  try {
    await update.downloadAndInstall((event) => {
      if (event.event === 'Started')
        total.value = event.data.contentLength || 0;
      else if (event.event === 'Progress')
        downloaded.value += event.data.chunkLength;
    });
    await relaunch();
  }
  catch {
    showFailToast('更新未完成，请稍后重试');
  }
  finally {
    if (visible)
      closeDialog();
  }
  return true;
}

async function getAndroidUpdateFile(): Promise<{
  version: string;
  notes: string;
  pub_date: string;
  platforms: {
    cloudpan: {
      url: string;
    };
  };
}> {
  const url = 'https://modelscope.cn/models/moshangstudio/wuji-download/resolve/master/updater_android.json';
  const response = await fetch(url);
  const json = await response.json();
  return json;
}

async function copyToClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  }
  catch {
    // 部分 Android WebView 不支持 Clipboard API。
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    try {
      textarea.select();
      textarea.setSelectionRange(0, text.length);
      return document.execCommand('copy');
    }
    catch {
      return false;
    }
    finally {
      textarea.remove();
    }
  }
}

async function androidCheckAndUpdate() {
  const appVersion = await getVersion();
  const newInfo = await getAndroidUpdateFile();
  if (!semver.gt(newInfo.version, appVersion))
    return false;
  if (await confirmUpdate(newInfo.version, newInfo.notes, '复制下载链接')) {
    const url = newInfo.platforms.cloudpan.url;
    if (await copyToClipboard(url)) {
      showToast('下载链接已复制，请在浏览器中打开');
    }
    else {
      await showDialog({
        title: '请手动复制下载链接',
        message: () => h('p', { class: 'select-text break-all' }, url),
        confirmButtonText: '关闭',
      });
    }
  }
  return true;
}

export async function checkAndUpdate() {
  const displayStore = useDisplayStore();
  if (displayStore.isWindows) {
    return await windowsCheckAndUpdate();
  }
  else if (displayStore.isAndroid) {
    return await androidCheckAndUpdate();
  }
}
