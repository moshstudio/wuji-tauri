import type { MarketSource, Source, SubscribeItem } from '@wuji-tauri/source-extension';

// 旧服务在订阅包不存在时会返回 200 和空响应体。
export async function readMarketSource(response: Response): Promise<MarketSource | undefined> {
  if (!response.ok)
    return;
  const source: MarketSource | null = await response.json().catch(() => null);
  if (!source?._id || !Array.isArray(source.sourceContents) || !source.sourceContents.length)
    return;
  return source;
}

export function parseServerErrorMessage(payload: unknown): string {
  if (!payload || typeof payload !== 'object')
    return '';
  const message = (payload as { message?: unknown }).message;
  if (Array.isArray(message))
    return message.filter(Boolean).map(String).join('，');
  return typeof message === 'string' ? message : '';
}

export function isMarketSourceUnavailableMessage(message: string): boolean {
  return /已被封禁|未公开|无法更新/.test(message);
}

export function marketFailureReason(status?: number, message?: string) {
  if (status === 429)
    return '请求过于频繁（429），请稍后再试';
  if (status === 0)
    return '无法连接服务器';
  return message || (status ? `HTTP ${status}` : '请求已取消');
}

export function formatSubscribeSourcesUpdateNotify(input: {
  updatingOne: boolean;
  failed: string[];
  unavailable: string[];
  skippedExclusive: string[];
}): { type: 'warning' | 'success'; message: string } {
  const { updatingOne, failed, unavailable, skippedExclusive } = input;
  if (unavailable.length && !failed.length) {
    if (updatingOne)
      return { type: 'warning', message: '该源无法更新' };
    if (unavailable.length === 1)
      return { type: 'warning', message: `${unavailable[0]} 无法更新` };
    return {
      type: 'warning',
      message: `更新完成，${unavailable.length} 个订阅源无法更新`,
    };
  }
  if (failed.length && unavailable.length) {
    return {
      type: 'warning',
      message: `${unavailable.length} 个订阅源无法更新，${failed.length} 个更新失败`,
    };
  }
  if (failed.length) {
    return {
      type: 'warning',
      message: `${failed.length} 个订阅源更新失败`,
    };
  }
  if (skippedExclusive.length) {
    return {
      type: 'success',
      message: `更新完成，已跳过 ${skippedExclusive.length} 个会员专属源`,
    };
  }
  return { type: 'success', message: '更新订阅源成功' };
}

// 保留原列表顺序和已有推荐结果，新启用的源追加到末尾。相同 ID 以最后一个启用项为准。
export function reconcileSourceList(current: Source[], items: SubscribeItem[]) {
  const pending = new Map(items.map(item => [item.id, item]));
  const next: Source[] = [];
  const removed: string[] = [];
  const updated: string[] = [];
  for (const source of current) {
    const { id } = source.item;
    const item = pending.get(id);
    if (!item) {
      if (source.item.code === 'test')
        next.push(source);
      else
        removed.push(id);
      continue;
    }
    pending.delete(id);
    if (source.item !== item) {
      if (source.item.code !== item.code || source.item.url !== item.url)
        updated.push(id);
      source.item = item;
    }
    next.push(source);
  }
  for (const item of pending.values())
    next.push({ item });

  return {
    sources: removed.length || pending.size ? next : current,
    removed,
    updated,
    added: [...pending.keys()],
  };
}
