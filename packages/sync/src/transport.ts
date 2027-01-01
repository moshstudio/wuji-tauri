import type { CloudSyncOp, SyncChangesResponse, SyncPageToken, SyncTypes } from './types';

// 大歌单或订阅包保持整条传输，普通操作按实际 UTF-8 字节数和数量分批。
export const PATCH_TARGET_BYTES = 512 * 1024;
export const PATCH_MAX_BYTES = 12 * 1024 * 1024;
export const SYNC_PAGE_SIZE = 100;

export function* patchBatches(ops: CloudSyncOp[]) {
  const encoder = new TextEncoder();
  let batch: CloudSyncOp[] = [];
  let bytes = 2;
  for (const op of ops) {
    const size = encoder.encode(JSON.stringify(op)).length;
    if (batch.length && (batch.length >= SYNC_PAGE_SIZE || bytes + size + 1 > PATCH_TARGET_BYTES)) {
      yield { ops: batch, bytes };
      batch = [];
      bytes = 2;
    }
    bytes += size + (batch.length ? 1 : 0);
    batch.push(op);
  }
  if (batch.length)
    yield { ops: batch, bytes };
}

// 必须拿到完整结果后才能执行首次补传、裁剪历史和推进游标。
export async function readSyncPages(
  types: SyncTypes[],
  fetchPage: (after?: SyncPageToken) => Promise<SyncChangesResponse | false>,
): Promise<SyncChangesResponse | false> {
  let after: SyncPageToken | undefined;
  const groups = new Map<SyncTypes, SyncChangesResponse['results'][number]>();
  do {
    const response = await fetchPage(after);
    if (!response || !Array.isArray(response.results) || response.results.length !== types.length)
      return false;
    const expected = new Set(types);
    let count = 0;
    for (const group of response.results) {
      const type = group.type as SyncTypes;
      if (!expected.delete(type) || !Array.isArray(group.changes) || typeof group.cursor !== 'string' || !/^\d+$/.test(group.cursor))
        return false;
      count += group.changes.length;
      const previous = groups.get(type);
      if (!previous) {
        groups.set(type, group);
      }
      else {
        for (const change of group.changes)
          previous.changes.push(change);
        if (Number(group.cursor) > Number(previous.cursor))
          previous.cursor = group.cursor;
      }
    }
    const next = response.next;
    if (!next)
      break;
    if (!count || !types.includes(next.type) || !Number.isSafeInteger(next.version) || next.version < 0
      || !/^[0-9a-f]{24}$/.test(next.id)) {
      return false;
    }
    if (after && (next.type < after.type || (next.type === after.type
      && (next.version < after.version || (next.version === after.version && next.id <= after.id))))) {
      return false;
    }
    after = next;
  } while (after);
  return { results: [...groups.values()] };
}
