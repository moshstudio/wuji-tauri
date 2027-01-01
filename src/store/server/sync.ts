import type { SyncPageToken, SyncPatchConflict } from '@wuji-tauri/sync';
import type { ServerClient } from './client';
import type { SyncDownloadRecord, SyncUploadItem } from '@/types/cloudSync';
import type { SyncChangesResponse } from '@/types/cloudSyncChanges';
import type { CloudSyncOp } from '@/types/cloudSyncOp';
import type { SyncTypes } from '@/types/sync';
import { SYNC_PAGE_SIZE } from '@wuji-tauri/sync';
import { closeDialog, showDialog, showFailToast, showSuccessToast } from 'vant';
import { SYNC_TYPE_LABELS } from '@/types/sync';
import { showVipDialog } from '@/utils/vip';

export function createSyncApi(client: ServerClient, loggedIn: () => boolean, canSync: () => boolean) {
  const { sendRequest, request } = client;
  const syncToServer = async (
    data: SyncUploadItem[],
    options: boolean | { incremental?: boolean; silent?: boolean } = true,
  ) => {
    const opts
      = typeof options === 'boolean'
        ? { incremental: options, silent: false }
        : { incremental: options.incremental ?? true, silent: !!options.silent };
    if (!loggedIn()) {
      if (!opts.silent)
        showFailToast('请先登录');
      return false;
    }
    if (!canSync()) {
      if (!opts.silent)
        showVipDialog('数据同步为会员功能\n请先开通会员');
      return false;
    }
    if (!opts.silent) {
      showDialog({
        title: '同步中...',
        message: '请勿关闭此窗口',
        showCancelButton: false,
        showConfirmButton: false,
      });
    }
    return await sendRequest<boolean>(
      `sync/upload?incremental=${!!opts.incremental}&report=true`,
      {
        method: 'POST',
        body: JSON.stringify(data),
        silentGuest401: !!opts.silent,
      },
      async (response) => {
        if (!opts.silent) {
          closeDialog();
          const receipt = await response.json().catch(() => null);
          const rows: { type: SyncTypes; applied: number; skipped: number }[] = receipt?.results;
          if (Array.isArray(rows) && rows.some(row => row.skipped)) {
            const details = rows.map(row => `${SYNC_TYPE_LABELS[row.type]} · 写入 ${row.applied} 条，跳过 ${row.skipped} 条`).join('\n');
            void showDialog({
              title: '上传完成，部分条目未更新',
              message: `${details}\n\n云端已有相同或更新的记录时会跳过。请核对需要保留的修改。`,
            });
          }
          else {
            showSuccessToast(Array.isArray(rows) ? `上传完成，写入 ${rows.reduce((n, row) => n + row.applied, 0)} 条` : '上传请求已完成');
          }
        }
        return true;
      },
      async () => {
        if (!opts.silent) {
          closeDialog();
          showFailToast('同步失败');
        }
        return false;
      },
    );
  };

  /** 静默上传：不弹窗；409 时返回冲突数据供客户端再 merge */
  const syncToServerSilent = async (
    data: SyncUploadItem[],
    options: { incremental?: boolean } = {},
  ): Promise<{
    ok: boolean;
    conflict?: boolean;
    conflicts?: SyncDownloadRecord[];
  }> => {
    if (!loggedIn() || !canSync()) {
      return { ok: false };
    }
    const response = await request(
      `sync/upload?incremental=${!!options.incremental}`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      },
    );
    if (response?.ok) {
      return { ok: true };
    }
    if (response?.status === 409) {
      try {
        const json = await response.json();
        return {
          ok: false,
          conflict: true,
          conflicts: json.conflicts || json.message?.conflicts || [],
        };
      }
      catch {
        return { ok: false, conflict: true, conflicts: [] };
      }
    }
    return { ok: false };
  };

  /** 条目级精确同步 */
  const syncPatchSilent = async (
    ops: CloudSyncOp[],
  ): Promise<{
    ok: boolean;
    applied?: number;
    skipped?: number;
    conflicts?: SyncPatchConflict[];
    appliedMutationIds?: string[];
  }> => {
    if (!loggedIn() || !canSync()) {
      return { ok: false };
    }
    if (!ops.length)
      return { ok: true, applied: 0, skipped: 0 };
    const response = await request('sync/patch', {
      method: 'POST',
      body: JSON.stringify(ops),
    });
    if (response?.ok) {
      try {
        const json = await response.json();
        return {
          ok: true,
          applied: json.applied,
          skipped: json.skipped,
          conflicts: json.conflicts,
          appliedMutationIds: json.appliedMutationIds,
        };
      }
      catch {
        return { ok: false };
      }
    }
    return { ok: false };
  };

  const syncFromServer = async (data: SyncTypes[]) => {
    if (!loggedIn()) {
      showFailToast('请先登录');
      return;
    }
    if (!canSync()) {
      showVipDialog('数据同步为会员功能\n请先开通会员');
      return;
    }
    showDialog({
      title: '下载同步中...',
      message: '请勿关闭此窗口',
      showCancelButton: false,
      showConfirmButton: false,
    });
    return await sendRequest(
      `sync/download?types=${data.join(',')}`,
      {},
      async (response) => {
        closeDialog();
        const json = await response.json();
        return json;
      },
      async () => {
        closeDialog();
        showFailToast('下载同步失败');
        return false;
      },
    );
  };

  const syncFromServerSilent = async (
    data: SyncTypes[],
    since?: string,
  ): Promise<SyncDownloadRecord[] | false> => {
    if (!loggedIn() || !canSync()) {
      return false;
    }
    const qs = new URLSearchParams({ types: data.join(',') });
    if (since)
      qs.set('since', since);
    const response = await request(`sync/download?${qs.toString()}`, {});
    if (response?.ok) {
      try {
        return (await response.json()) as SyncDownloadRecord[];
      }
      catch {
        return false;
      }
    }
    return false;
  };

  /** 条目级增量变更拉取 */
  const syncChangesSilent = async (
    requests: Array<{ type: SyncTypes; since?: string }>,
    after?: SyncPageToken,
  ): Promise<SyncChangesResponse | false> => {
    if (!loggedIn() || !canSync()) {
      return false;
    }
    if (!requests.length)
      return { results: [] };
    const response = await request('sync/changes', {
      method: 'POST',
      body: JSON.stringify({ requests, pageSize: SYNC_PAGE_SIZE, after }),
    });
    if (response?.ok) {
      try {
        return await response.json() as SyncChangesResponse;
      }
      catch {
        return false;
      }
    }
    return false;
  };

  return {
    syncToServer,
    syncToServerSilent,
    syncPatchSilent,
    syncFromServer,
    syncFromServerSilent,
    syncChangesSilent,
  };
}
