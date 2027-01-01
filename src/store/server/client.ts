import type { ClientOptions } from '@wuji-tauri/fetch';
import type { Ref } from 'vue';
import type { UserInfo } from '@/types/user';
import { warn } from '@tauri-apps/plugin-log';
import { fetch } from '@wuji-tauri/fetch';
import { closeNotify, showDialog, showFailToast, showNotify } from 'vant';
import { createMarketRequestQueue } from '@/utils/marketRequest';

/** 传给 sendRequest 的 errorHandler：表示未带 token 却收到 401 */
export interface SendRequestErrorContext {
  guestUnauthorized?: boolean;
}

type SendRequestOptions = RequestInit
  & ClientOptions & {
    marketRead?: boolean;
    /** 未登录收到 401 时不提示（仅用于后台拉取等场景） */
    silentGuest401?: boolean;
    /** 失败时不弹错误（后台补全权限等） */
    silent?: boolean;
    /**
     * 登录等由用户主动提交的鉴权请求。
     * 这类 401 是业务失败，不当作「登录已过期」，也不走通用错误弹窗。
     */
    authAttempt?: boolean;
  };

const base = import.meta.env.VITE_API_BASE_URL || 'https://wuji-server.moshangwangluo.com/v1/api/';
const API_BASE_URL = base.endsWith('/') ? base : `${base}/`;

interface Session {
  accessToken: Ref<string | null | undefined>;
  userInfo: Ref<UserInfo | null | undefined>;
  version: () => number;
  markSessionExpired: () => void;
  promptSessionExpiredLogin: () => Promise<void>;
}

export type ServerClient = ReturnType<typeof createServerClient>;

export function createServerClient(session: Session) {
  const { accessToken, userInfo, markSessionExpired, promptSessionExpiredLogin } = session;
  const queueMarketRead = createMarketRequestQueue();
  const _request = async (
    endpoint: string,
    options: RequestInit & ClientOptions = {},
    authAttempt = false,
  ) => {
    const version = session.version();
    const token = accessToken.value;
    const headers = new Headers(options.headers);
    if (!headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    if (accessToken.value && accessToken.value !== 'undefined') {
      headers.set('Authorization', `Bearer ${accessToken.value}`);
    }
    try {
      const response = await fetch(`${API_BASE_URL}${endpoint}`, {
        ...options,
        headers,
      });

      // 会话切换后丢弃旧响应，保留 Response.error() 表示真正的请求失败。
      if (!authAttempt && ((version !== session.version() && endpoint !== 'feature') || (response.status === 401 && token !== accessToken.value)))
        return undefined;
      if (response.status === 401) {
        const hadAuth = !!(
          accessToken.value && accessToken.value !== 'undefined'
        );
        // 登录失败的 401 会清掉失效令牌，但不标记「登录已过期」
        if (hadAuth && !authAttempt)
          markSessionExpired();
        accessToken.value = undefined;
        userInfo.value = null;
      }
      if (response.ok && version === session.version() && token === accessToken.value) {
        if (response.headers.has('new-access-token')) {
          accessToken.value = response.headers.get('new-access-token');
        }
      }

      return response;
    }
    catch (error) {
      return Response.error();
    }
  };

  const handleError = (response: Response) => {
    if (response.status === 500) {
      showDialog({
        title: '服务器错误',
        message: '服务器发生错误，请稍后再试。',
        showCancelButton: false,
      });
    }
    else {
      response.text().then(async (data) => {
        if (data.trim() === '') {
          showNotify({
            message: '连接服务器失败，请稍后再试。',
            onClick: () => {
              closeNotify();
            },
          });
          return;
        }
        try {
          const json = JSON.parse(data);
          showDialog({
            title: '提示',
            message: String(json.message),
            showCancelButton: false,
          });
        }
        catch (error) {
          showDialog({
            title: '错误',
            message: data,
            showCancelButton: false,
          });
        }
      });
    }
  };

  const showRequestFailure = (
    response?: Response,
    fallback = '操作失败，请稍后再试',
  ) => {
    if (response && response.status !== 0) {
      handleError(response);
    }
    else {
      showFailToast(fallback);
    }
  };

  async function sendRequest<T>(
    endpoint: string,
    options: SendRequestOptions,
    successHandler: (response: Response) => Promise<T>,
  ): Promise<T | undefined>;

  async function sendRequest<T>(
    endpoint: string,
    options: SendRequestOptions,
    successHandler: (response: Response) => Promise<T>,
    errorHandler: (
      response?: Response,
      context?: SendRequestErrorContext,
    ) => Promise<T>,
  ): Promise<T>;

  async function sendRequest<T>(
    endpoint: string,
    options: SendRequestOptions = {},
    successHandler: (response: Response) => Promise<T>,
    errorHandler?: (
      response?: Response,
      context?: SendRequestErrorContext,
    ) => Promise<T | undefined>,
  ): Promise<T | undefined> {
    const {
      silentGuest401 = false,
      silent = false,
      authAttempt = false,
      marketRead = false,
      ...fetchOptions
    } = options;
    const sentWithAuth = !!(
      accessToken.value && accessToken.value !== 'undefined'
    );
    const version = session.version();
    const request = () => _request(endpoint, fetchOptions, authAttempt);
    const queued = marketRead && (fetchOptions.method ?? 'GET') === 'GET';
    const response = queued
      ? await queueMarketRead(request, () => version === session.version() && !fetchOptions.signal?.aborted)
      : await request();
    if (queued && response && !response.ok) {
      void warn(`订阅请求失败 ${endpoint.split('?')[0]} HTTP ${response.status}`).catch(() => {});
    }
    if (!response)
      return errorHandler?.(undefined, {});
    if (response.ok) {
      return await successHandler(response);
    }
    else {
      const guestUnauthorized = response.status === 401 && !sentWithAuth;
      // 带 token 的 401 视为登录过期：不走通用错误弹窗，改由重新登录流程处理
      // 登录请求本身的失败由调用方提示，避免和「登录已过期」互相吞掉
      if (!silent && !authAttempt && response.status !== 401) {
        handleError(response);
      }
      if (response.status === 401 && sentWithAuth && !authAttempt) {
        void promptSessionExpiredLogin();
      }
      if (errorHandler) {
        return await errorHandler(response, { guestUnauthorized });
      }
      if (guestUnauthorized && !silentGuest401 && !silent) {
        showFailToast('请先登录');
      }
      return undefined;
    }
  }

  return { request: _request, sendRequest, showRequestFailure };
}
