import type { Announcement } from '@/types/announcement';
import type { Feature, MembershipPlan } from '@/types/user';
import * as os from '@tauri-apps/plugin-os';
import { useStorageAsync } from '@vueuse/core';
import { plainToClass } from 'class-transformer';
import { defineStore } from 'pinia';
import isEmail from 'validator/lib/isEmail';
import matches from 'validator/lib/matches';
import {
  showConfirmDialog,
  showDialog,
  showFailToast,
  showLoadingToast,
  showSuccessToast,
} from 'vant';
import { computed, onMounted, ref, watch } from 'vue';
import { router } from '@/router';
import { isMembershipOrderValid, UserInfo } from '@/types/user';
import { sleep } from '@/utils';
import { getDeviceId } from '@/utils/device';
import { parseServerErrorMessage } from '@/utils/subscribeSourceUpdate';
import { createKVStore, useDisplayStore } from '.';
import { createServerClient } from './server/client';
import { createMarketApi } from './server/market';
import { createSyncApi } from './server/sync';

export type { SendRequestErrorContext } from './server/client';

function readResponseMessage(response?: Response): Promise<string> {
  if (!response || response.status === 0)
    return Promise.resolve('');
  return response
    .text()
    .then((data) => {
      if (!data.trim())
        return '';
      try {
        return parseServerErrorMessage(JSON.parse(data));
      }
      catch {
        return data.trim();
      }
    })
    .catch(() => '');
}

function isGenericAuthFailure(message: string): boolean {
  return /^(?:unauthorized|unauthenticated)$/i.test(message.trim());
}

function isUnverifiedAccountMessage(message: string): boolean {
  return /未验证/.test(message) || isGenericAuthFailure(message);
}

export const useServerStore = defineStore('serverStore', () => {
  const kvStorage = createKVStore('serverStore');
  const storage = kvStorage.storage;

  const now = ref(Date.now());

  const accessToken = useStorageAsync<string | undefined>(
    'accessToken',
    undefined,
  );
  const userInfo = useStorageAsync<UserInfo | undefined>(
    'userInfo',
    undefined,
    storage,
    {
      serializer: {
        read: async (raw: string) => {
          if (!raw)
            return undefined;
          return JSON.parse(raw);
        },
        write: async (value: UserInfo | undefined) => {
          if (!value)
            return '';
          return JSON.stringify(value);
        },
      },
    },
  );

  /** token 过期导致会话失效，等待用户重新登录后再判断会员状态 */
  const sessionExpired = ref(false);
  let sessionExpiredPrompting = false;

  const resolveSessionExpired = () => {
    sessionExpired.value = false;
    sessionExpiredPrompting = false;
  };

  const markSessionExpired = () => {
    sessionExpired.value = true;
  };

  const promptSessionExpiredLogin = async () => {
    if (!sessionExpired.value || sessionExpiredPrompting)
      return;
    if (router.currentRoute.value.name === 'Login')
      return;
    sessionExpiredPrompting = true;
    try {
      await showConfirmDialog({
        title: '登录已过期',
        message: '当前登录已过期，请重新登录。',
        confirmButtonText: '去登录',
        cancelButtonText: '暂不登录',
        closeOnClickOverlay: false,
      });
      if (router.currentRoute.value.name !== 'Login') {
        await router.push({ name: 'Login' });
      }
    }
    catch {
      resolveSessionExpired();
    }
  };

  watch(userInfo, (info) => {
    if (info && sessionExpired.value)
      resolveSessionExpired();
  });

  watch(
    () => router.currentRoute.value.name,
    (name, prevName) => {
      if (
        sessionExpired.value
        && prevName === 'Login'
        && name !== 'Login'
        && !userInfo.value
      ) {
        resolveSessionExpired();
      }
    },
  );

  let sessionVersion = 0;
  watch(() => userInfo.value?._id, () => {
    sessionVersion++;
  }, { flush: 'sync' });

  const client = createServerClient({
    accessToken,
    userInfo,
    version: () => sessionVersion,
    markSessionExpired,
    promptSessionExpiredLogin,
  });
  const { sendRequest, showRequestFailure } = client;

  const fetchUserInfo = async (options?: {
    authAttempt?: boolean;
  }): Promise<string | undefined> => {
    if (!accessToken.value)
      return '未登录';
    return await sendRequest<string | undefined>(
      'user/info',
      { authAttempt: options?.authAttempt },
      async (response) => {
        const json = await response.json();
        userInfo.value = plainToClass(UserInfo, json);
        return undefined;
      },
      async (response, context) => {
        if (!response)
          return '登录状态已变化';
        if (context?.guestUnauthorized || response?.status === 401) {
          return (await readResponseMessage(response)) || 'Unauthorized';
        }
        const message = (await readResponseMessage(response)) || '获取用户信息失败';
        if (!options?.authAttempt)
          showFailToast('获取用户信息失败');
        return message;
      },
    );
  };

  const getPersistedUserInfo = async (): Promise<UserInfo | undefined> => {
    if (userInfo.value)
      return userInfo.value;
    // logout 会写成 null，避免再读到磁盘上的过期缓存
    if (userInfo.value === null)
      return undefined;
    try {
      const raw = await storage.getItem('userInfo');
      if (!raw || raw === 'undefined')
        return undefined;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed === 'undefined')
        return undefined;
      return parsed as UserInfo;
    }
    catch {
      return undefined;
    }
  };

  const featureList = ref<Feature[]>([]);

  const fetchFeatures = async (): Promise<void> => {
    return await sendRequest<void>(
      'feature',
      { silentGuest401: true },
      async (response) => {
        featureList.value = await response.json();
      },
    );
  };

  const announcements = ref<Announcement[]>([]);
  const dismissedAnnouncementIds = useStorageAsync<string[]>(
    'dismissedAnnouncementIds',
    [],
    storage,
  );

  const currentAnnouncement = computed(() => {
    return announcements.value.find(
      item => !dismissedAnnouncementIds.value.includes(item._id),
    );
  });

  let announcementRequest = 0;
  const fetchAnnouncements = async (): Promise<void> => {
    const request = ++announcementRequest;
    const version = sessionVersion;
    return await sendRequest<void>(
      'announcement/current',
      { silentGuest401: true },
      async (response) => {
        const items = await response.json();
        if (request === announcementRequest && version === sessionVersion)
          announcements.value = items;
      },
    );
  };

  const dismissAnnouncement = (id: string) => {
    if (!dismissedAnnouncementIds.value.includes(id)) {
      dismissedAnnouncementIds.value = [
        ...dismissedAnnouncementIds.value,
        id,
      ];
    }
  };

  onMounted(() => {
    fetchFeatures();
    window.addEventListener('online', () => {
      void fetchFeatures();
    });
    setTimeout(() => {
      fetchUserInfo();
    }, 2000);
    setInterval(() => {
      if (!featureList.value.length)
        void fetchFeatures();
      fetchUserInfo();
    }, 5 * 60 * 1000);
    setInterval(() => {
      now.value = Date.now();
    }, 1000);
  });

  const market = createMarketApi(client);
  const membershipPlans = ref<MembershipPlan[]>();
  const isVip = computed(() => {
    return isMembershipOrderValid(userInfo.value?.vipMembershipPlan, now.value);
  });
  const isPro = computed(() => {
    return isMembershipOrderValid(
      userInfo.value?.proMembershipPlan,
      now.value,
    );
  });
  const isVipOrPro = computed(() => {
    return isVip.value || isPro.value;
  });

  const hasFeature = computed(() => {
    return (featureKey: string): boolean => {
      const feature = featureList.value.find(f => f.key === featureKey);
      if (!feature)
        return false;

      // 1. Pro 会员权限：仅当功能明确为 PRO 开启时可用 (平级逻辑)
      if (isPro.value && feature.enablePro)
        return true;

      // 2. 普通会员权限：仅当功能明确为普通会员开启时可用 (平级逻辑)
      if (isVip.value && feature.enableVip)
        return true;

      // 3. 公众功能：若未设置任何会员限制，则所有人可用
      if (!feature.enableVip && !feature.enablePro)
        return true;

      return false;
    };
  });

  /** 功能是否标注为 VIP 或 Pro 会员专属（用于展示角标等） */
  const isMembershipGatedFeature = computed(() => {
    return (featureKey: string): boolean => {
      const feature = featureList.value.find(f => f.key === featureKey);
      if (!feature)
        return false;
      return feature.enableVip || feature.enablePro;
    };
  });

  const getDeviceInfo = async () => {
    const family = os.family();
    const osType = os.type();
    const arch = os.arch();
    const deviceId = await getDeviceId();
    const userAgent = navigator.userAgent;
    let browser = 'Unknown';
    if (userAgent.includes('Firefox')) {
      browser = 'Firefox';
    }
    else if (userAgent.includes('Edg')) {
      browser = 'Edg';
    }
    else if (userAgent.includes('Chrome')) {
      browser = 'Chrome';
    }
    else if (userAgent.includes('Safari')) {
      browser = 'Safari';
    }
    return {
      deviceId,
      deviceType: osType,
      deviceName: arch,
      os: family,
      browser,
    };
  };

  const registerEmail = async (
    email: string,
    password: string,
    passwordConfirm: string,
  ): Promise<boolean> => {
    if (!isEmail(email)) {
      showFailToast('邮箱格式错误');
      return false;
    }
    if (
      !matches(password, /(?=.*\d)(?=.*[a-z])(?=.*[A-Z])/)
      || password.length < 6
    ) {
      showFailToast('密码必须包含大小写字母和数字, 且长度不小于6位');
      return false;
    }
    if (password !== passwordConfirm) {
      showFailToast('两次输入的密码不一致');
      return false;
    }
    return await sendRequest<boolean>(
      'auth/register',
      {
        method: 'POST',
        body: JSON.stringify({ email, password, passwordConfirm }),
      },
      async (response) => {
        const json = await response.json();
        showDialog({
          title: '注册成功',
          message: json.message,
          showCancelButton: false,
        });
        return true;
      },
      async (response, context) => {
        if (context?.guestUnauthorized) {
          showRequestFailure(response, '注册失败，请稍后再试');
        }
        return false;
      },
    );
  };

  const promptUnverifiedEmail = (email: string) => {
    showConfirmDialog({
      title: '邮箱未验证',
      message: '该邮箱尚未完成验证，暂时无法登录。请查收验证邮件，或重新发送一封。',
      confirmButtonText: '重新发送验证邮件',
      cancelButtonText: '知道了',
    })
      .then(() => {
        void resendVerifyEmail(email);
      })
      .catch(() => {});
  };

  const presentLoginError = (email: string, rawMessage: string) => {
    const message = rawMessage.trim();
    if (isUnverifiedAccountMessage(message)) {
      promptUnverifiedEmail(email);
      return;
    }
    showDialog({
      title: '登录失败',
      message: message || '登录失败，请检查邮箱和密码',
      showCancelButton: false,
    });
  };

  const login = async (email: string, password: string): Promise<boolean> => {
    if (!isEmail(email)) {
      showFailToast('邮箱格式错误');
      return false;
    }
    if (
      !matches(password, /(?=.*\d)(?=.*[a-z])(?=.*[A-Z])/)
      || password.length < 6
    ) {
      showFailToast('密码必须包含大小写字母和数字, 且长度不小于6位');
      return false;
    }
    const deviceInfo = await getDeviceInfo();
    return await sendRequest<boolean>(
      'auth/login',
      {
        method: 'POST',
        authAttempt: true,
        body: JSON.stringify({ email, password, ...deviceInfo }),
      },
      async (response) => {
        const json = await response.json();
        if (userInfo.value)
          userInfo.value = null;
        sessionVersion++;
        accessToken.value = json.access_token;
        const infoError = await fetchUserInfo({ authAttempt: true });
        if (infoError || !userInfo.value) {
          accessToken.value = undefined;
          userInfo.value = null;
          resolveSessionExpired();
          presentLoginError(email, infoError || '');
          return false;
        }
        resolveSessionExpired();
        return true;
      },
      async (response) => {
        resolveSessionExpired();
        presentLoginError(email, await readResponseMessage(response));
        return false;
      },
    );
  };

  const forgetPasswordEmail = async (email: string): Promise<boolean> => {
    if (!isEmail(email)) {
      showFailToast('邮箱格式错误');
      return false;
    }
    const toast = showLoadingToast({
      message: '正在发送邮件...',
    });
    return await sendRequest<boolean>(
      'auth/forget-password',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
      },
      async (response) => {
        toast.close();
        const json = await response.json();
        showDialog({
          title: '重置密码',
          message: json.message,
          showCancelButton: false,
        });
        return true;
      },
      async (response, context) => {
        toast.close();
        if (context?.guestUnauthorized) {
          showRequestFailure(response, '发送重置邮件失败，请稍后再试');
        }
        return false;
      },
    );
  };

  async function resendVerifyEmail(email: string): Promise<boolean> {
    if (!isEmail(email)) {
      showFailToast('邮箱格式错误');
      return false;
    }
    return await sendRequest<boolean>(
      'auth/resend-verification',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
      },
      async (response) => {
        const json = await response.json();
        showDialog({
          title: '验证邮件',
          message: json.message,
          showCancelButton: false,
        });
        return true;
      },
      async (response, context) => {
        if (context?.guestUnauthorized) {
          showRequestFailure(response, '发送验证邮件失败，请稍后再试');
        }
        return false;
      },
    );
  }

  const updateUserInfo = async (info: {
    name?: string;
    photo?: string;
    phone?: string;
  }): Promise<void> => {
    if (!accessToken.value)
      return;
    return await sendRequest<void>(
      'user/update',
      {
        method: 'POST',
        body: JSON.stringify(info),
      },
      async () => {
        await sleep(200);
        fetchUserInfo();
      },
      async () => {
        showFailToast('更新用户信息失败');
      },
    );
  };

  const getMembershipPlans = async () => {
    return await sendRequest<MembershipPlan[]>(
      'membership',
      {},
      async (response) => {
        const json = await response.json();
        membershipPlans.value = json;
        return json;
      },
    );
  };

  const getAliPayUrl = async (plan: MembershipPlan) => {
    if (!userInfo.value?.email) {
      showFailToast('请先登录');
      return null;
    }
    const displayStore = useDisplayStore();
    return await sendRequest<string>(
      'pay/alipay',
      {
        method: 'POST',
        body: JSON.stringify({
          level: plan.level,
          price: plan.price,
          billingCycle: plan.billingCycle,
          email: userInfo.value.email,
          isMobile: displayStore.isAndroid,
        }),
      },
      async (response) => {
        const json = await response.json();
        return json.paymentUrl;
      },
    );
  };

  const sync = createSyncApi(client, () => !!userInfo.value?.email, () => hasFeature.value('cloud_sync'));

  const checkTaichiFreeTrail = async () => {
    return await sendRequest<boolean>(
      'promotion/taichi-trail-status',
      {},
      async (response) => {
        const json = await response.json();
        return json.status;
      },
      async (response, context) => {
        if (context?.guestUnauthorized) {
          showRequestFailure(response);
        }
        return false;
      },
    );
  };

  const taichiFreeTrail = async (username: string, password: string) => {
    const toast = showLoadingToast({
      message: '会员领取中...',
    });
    return await sendRequest<string>(
      'promotion/taichi-trail',
      {
        method: 'POST',
        body: JSON.stringify({
          username,
          password,
        }),
      },
      async (response) => {
        toast.close();
        const ret = await response.text();
        showSuccessToast(ret);
        fetchUserInfo();
        return ret;
      },
      async (response, context) => {
        toast.close();
        if (context?.guestUnauthorized) {
          showRequestFailure(response, '领取失败');
        }
        return '领取失败';
      },
    );
  };

  const logout = (): void => {
    accessToken.value = undefined;
    userInfo.value = null;
    resolveSessionExpired();
  };

  const clear = async () => {
    accessToken.value = undefined;
    userInfo.value = null;
    market.marketSource.value = undefined;
    market.myMarketSources.value = [];
    resolveSessionExpired();
  };

  return {
    now,
    accessToken,
    userInfo,
    sessionExpired,
    isVip,
    isPro,
    isVipOrPro,
    hasFeature,
    isMembershipGatedFeature,
    membershipPlans,
    featureList,
    fetchFeatures,
    announcements,
    currentAnnouncement,
    fetchAnnouncements,
    dismissAnnouncement,
    fetchUserInfo,
    getPersistedUserInfo,
    updateUserInfo,
    getDeviceInfo,
    registerEmail,
    login,
    forgetPasswordEmail,
    resendVerifyEmail,
    ...market,
    getMembershipPlans,
    getAliPayUrl,
    ...sync,
    checkTaichiFreeTrail,
    taichiFreeTrail,
    logout,
    clear,
    sendRequest,
  };
});
