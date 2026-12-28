<script setup lang="ts">
import { onMountedOrActivated } from '@vant/use';
import { storeToRefs } from 'pinia';
import {
  showConfirmDialog,
  showFailToast,
  showSuccessToast,
  showToast,
} from 'vant';
import { ref } from 'vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import AppUser from '@/layouts/app/auth/User.vue';
import DesktopUser from '@/layouts/desktop/auth/User.vue';
import { useBackStore, useServerStore } from '@/store';

const backStore = useBackStore();
const serverStore = useServerStore();
const { userInfo } = storeToRefs(serverStore);

const showTaichiTrailNotice = ref(false);

async function updateUserInfo(info: {
  name?: string;
  photo?: string;
  phone?: string;
}) {
  await serverStore.updateUserInfo({ ...info });
}

// 重置密码
function resetPassword() {
  showConfirmDialog({
    title: '重置密码',
    message: '将向您的邮箱发送重置密码链接，确定继续吗？',
  }).then(async (action) => {
    if (action === 'confirm') {
      if (!userInfo.value?.email) {
        showFailToast('请先绑定邮箱');
        return;
      }
      // 调用重置密码API
      await serverStore.forgetPasswordEmail(userInfo.value.email);
    }
  }).catch(() => {});
}

// 退出登录
function logout() {
  showConfirmDialog({
    title: '退出登录',
    message: '确定要退出当前账号吗？',
  }).then((action) => {
    if (action === 'confirm') {
      // 调用退出登录API
      // 清除用户数据
      // 跳转到登录页
      serverStore.logout();
      backStore.back();
      showSuccessToast('已退出登录');
    }
  }).catch(() => {});
}

async function clickEmail() {
  const email = userInfo.value?.email;
  if (!email)
    return;
  try {
    await navigator.clipboard.writeText(email);
    showToast('邮箱已复制');
  }
  catch {
    showFailToast('复制失败，请手动复制邮箱');
  }
}

onMountedOrActivated(async () => {
  showTaichiTrailNotice.value = false;
  if (userInfo.value)
    showTaichiTrailNotice.value = await serverStore.checkTaichiFreeTrail().catch(() => false) === true;
});

async function getUserInfo() {
  await serverStore.fetchUserInfo();
}
</script>

<template>
  <PlatformSwitch>
    <template #app>
      <AppUser
        :user-info="userInfo"
        :show-taichi-trail-notice="showTaichiTrailNotice"
        :get-user-info="getUserInfo"
        :update-user-info="updateUserInfo"
        :reset-password="resetPassword"
        :logout="logout"
        :click-email="clickEmail"
      />
    </template>
    <template #desktop>
      <DesktopUser
        :user-info="userInfo"
        :show-taichi-trail-notice="showTaichiTrailNotice"
        :get-user-info="getUserInfo"
        :update-user-info="updateUserInfo"
        :reset-password="resetPassword"
        :logout="logout"
        :click-email="clickEmail"
      />
    </template>
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
