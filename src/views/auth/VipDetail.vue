<script setup lang="ts">
import type { MembershipPlan } from '@/types/user';
import { openUrl } from '@tauri-apps/plugin-opener';
import { onMountedOrActivated } from '@vant/use';
import { storeToRefs } from 'pinia';
import { showDialog, showFailToast } from 'vant';
import { ref } from 'vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import AppVipDetail from '@/layouts/app/auth/VipDetail.vue';
import DesktopVipDetail from '@/layouts/desktop/auth/VipDetail.vue';
import { useServerStore } from '@/store';

const serverStore = useServerStore();
const { membershipPlans, userInfo, featureList } = storeToRefs(serverStore);
const loading = ref(false);
const failed = ref(false);
const paying = ref(false);

async function refresh() {
  if (loading.value || paying.value)
    return;
  loading.value = true;
  failed.value = false;
  try {
    const [plans] = await Promise.allSettled([serverStore.getMembershipPlans(), serverStore.fetchFeatures()]);
    failed.value = plans.status === 'rejected' || !Array.isArray(plans.value);
  }
  finally {
    loading.value = false;
  }
}

async function genPayUrl(plan: MembershipPlan) {
  if (paying.value || loading.value || failed.value)
    return;
  paying.value = true;
  try {
    const url = await serverStore.getAliPayUrl(plan);
    if (url === null)
      return;
    if (!url) {
      showFailToast('获取支付链接失败，请稍后重试');
      return;
    }
    await openUrl(url);
    await showDialog({
      title: '请在浏览器中完成支付',
      message: '若未跳转，请检查默认浏览器设置。支付成功后，请重启应用。',
      confirmButtonText: '知道了',
    }).catch(() => {});
  }
  catch {
    showFailToast('无法打开支付页面，请稍后重试');
  }
  finally {
    paying.value = false;
  }
}

onMountedOrActivated(refresh);
</script>

<template>
  <PlatformSwitch>
    <template #app>
      <AppVipDetail
        :membership-plans="membershipPlans" :user-info="userInfo" :feature-list="featureList"
        :loading="loading" :failed="failed" :paying="paying" @refresh="refresh" @pay="genPayUrl"
      />
    </template>
    <template #desktop>
      <DesktopVipDetail
        :membership-plans="membershipPlans" :user-info="userInfo" :feature-list="featureList"
        :loading="loading" :failed="failed" :paying="paying" @refresh="refresh" @pay="genPayUrl"
      />
    </template>
  </PlatformSwitch>
</template>
