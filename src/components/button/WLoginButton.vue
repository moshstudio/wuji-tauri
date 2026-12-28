<script setup lang="ts">
import type { UserInfo } from '@/types/user';
import { router } from '@/router';

withDefaults(
  defineProps<{
    userInfo?: UserInfo;
    toLoginPage?: () => void;
    toUserPage?: () => void;
  }>(),
  {
    toLoginPage: () => {
      router.push({ name: 'Login' });
    },
    toUserPage: () => {
      router.push({ name: 'User' });
    },
  },
);
</script>

<template>
  <div class="items-center justify-center">
    <div
      class="van-haptics-feedback flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-lg text-sm text-[var(--van-text-color-2)]"
      @click="
        () => {
          if (userInfo) {
            toUserPage();
          }
          else {
            toLoginPage();
          }
        }
      "
    >
      <div v-if="userInfo">
        <van-button
          round
          plain
          size="small"
          :icon="userInfo?.photo || 'user-o'"
        />
      </div>
      <div v-else>
        登录
      </div>
    </div>
  </div>
</template>

<style scoped lang="less"></style>
