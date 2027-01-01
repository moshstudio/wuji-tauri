import type { MarketSource, MarketSourceContent, MarketSourcePermission } from '@wuji-tauri/source-extension';
import type { ServerClient } from './client';
import type { MarketPage } from '@/utils/marketFilters';
import { showFailToast, showLoadingToast, showSuccessToast } from 'vant';
import { ref, triggerRef } from 'vue';
import { sleep } from '@/utils';
import { isMarketSourceUnavailableMessage, parseServerErrorMessage, readMarketSource } from '@/utils/subscribeSourceUpdate';

export function createMarketApi({ sendRequest }: ServerClient) {
  const marketSource = ref<MarketPage>();
  const myMarketSources = ref<MarketSource[]>([]);
  const getMarketSource = (params: URLSearchParams, signal: AbortSignal) =>
    sendRequest<MarketPage>(
      `source/list?${params}`,
      { signal, silent: true },
      async response => response.json(),
    );

  const getMarketSourceIds = (params: URLSearchParams, signal: AbortSignal) =>
    sendRequest<string[]>(
      `source/list/ids?${params}`,
      { signal, silent: true },
      async response => response.json(),
    );

  const fetchMarketSourceById = async (
    id: string,
    options?: { silent?: boolean },
  ): Promise<{
    source?: MarketSource;
    errorMessage?: string;
    status?: number;
    unavailable?: boolean;
  }> => {
    interface FetchResult {
      source?: MarketSource;
      errorMessage?: string;
      status?: number;
      unavailable?: boolean;
    }
    return (
      (await sendRequest<FetchResult>(
        `source/${id}`,
        {
          marketRead: true,
          silent: options?.silent,
          silentGuest401: !!options?.silent,
        },
        async (response) => {
          const source = await readMarketSource(response);
          return source ? { source } : { unavailable: true };
        },
        async (response) => {
          let errorMessage = '';
          if (response) {
            try {
              errorMessage = parseServerErrorMessage(await response.json());
            }
            catch {
              errorMessage = '';
            }
          }
          return {
            errorMessage,
            status: response?.status,
            unavailable:
              isMarketSourceUnavailableMessage(errorMessage)
              || response?.status === 400
              || response?.status === 404,
          };
        },
      )) || {}
    );
  };

  const getMarketSourceById = async (
    id: string,
    options?: { silent?: boolean },
  ): Promise<MarketSource | undefined> => {
    const result = await fetchMarketSourceById(id, options);
    return result.source;
  };

  const getDefaultMarketSource = async (): Promise<
    MarketSource | undefined
  > => {
    const t = showLoadingToast('获取中');
    try {
      return await sendRequest(
        'source/default',
        { silent: true, marketRead: true },
        readMarketSource,
      );
    }
    finally {
      t.close();
    }
  };

  const getMyMarketSources = async (): Promise<MarketSource[] | undefined> => {
    const t = showLoadingToast('获取中');
    return await sendRequest<MarketSource[] | undefined>(
      'source/my',
      {},
      async (response) => {
        t.close();
        const json = await response.json();
        myMarketSources.value = json;
        triggerRef(myMarketSources);
        return json;
      },
      async (_response, context) => {
        t.close();
        if (context?.guestUnauthorized) {
          showFailToast('请先登录');
        }
        return undefined;
      },
    );
  };

  const createMarketSource = async (data: {
    name: string;
    permissions: MarketSourcePermission[];
    isPublic: boolean;
  }): Promise<void> => {
    return await sendRequest<void>(
      'source',
      {
        method: 'POST',
        body: JSON.stringify(data),
      },
      async (response) => {
        const json = await response.json();
        await getMyMarketSources();
        return json;
      },
    );
  };

  const likeMarketSource = async (source: MarketSource): Promise<void> => {
    return await sendRequest<void>(
      `source/like/${source._id}`,
      {
        method: 'POST',
      },
      async (response) => {
        const json = await response.json();
        return json;
      },
    );
  };

  const updateMarketSource = async (data: MarketSource): Promise<void> => {
    return await sendRequest<void>(
      `source` + `/${data._id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(data),
      },
      async () => {
        showSuccessToast('更新成功');
        await sleep(200);
        await getMyMarketSources();
      },
    );
  };

  const deleteMarketSource = async (data: MarketSource) => {
    return await sendRequest<void>(
      `source` + `/${data._id}`,
      {
        method: 'DELETE',
        body: JSON.stringify(data),
      },
      async () => {
        showSuccessToast('删除成功');
        await sleep(200);
        await getMyMarketSources();
      },
    );
  };

  const addMarketSourceContent = async (content: MarketSourceContent) => {
    return await sendRequest<void>(
      'source-content',
      {
        method: 'POST',
        body: JSON.stringify(content),
      },
      async () => {
        showSuccessToast('添加成功');
        await sleep(200);
        await getMyMarketSources();
      },
    );
  };

  const getMarketSourceContent = async (
    sourceContent: MarketSourceContent,
  ): Promise<MarketSourceContent | undefined> => {
    return await sendRequest<MarketSourceContent>(
      `source-content` + `/${sourceContent._id}`,
      {},
      async (response) => {
        const json = await response.json();
        return json;
      },
    );
  };

  const updateMarketSourceContent = async (
    content: MarketSourceContent,
  ): Promise<MarketSourceContent | undefined> => {
    return await sendRequest<MarketSourceContent>(
      `source-content` + `/${content._id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          name: content.name,
          code: content.code,
        }),
      },
      async (response) => {
        const json = await response.json();
        getMyMarketSources();
        return json;
      },
    );
  };

  const deleteMarketSourceContent = async (content: MarketSourceContent) => {
    return await sendRequest(
      `source-content` + `/${content._id}`,
      {
        method: 'DELETE',
      },
      async () => {
        showSuccessToast('删除成功');
        await sleep(200);
        await getMyMarketSources();
      },
    );
  };

  return {
    marketSource,
    myMarketSources,
    getMarketSource,
    getMarketSourceIds,
    getMarketSourceById,
    fetchMarketSourceById,
    getDefaultMarketSource,
    getMyMarketSources,
    createMarketSource,
    likeMarketSource,
    updateMarketSource,
    deleteMarketSource,
    addMarketSourceContent,
    getMarketSourceContent,
    updateMarketSourceContent,
    deleteMarketSourceContent,
  };
}
