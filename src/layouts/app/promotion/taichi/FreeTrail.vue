<script setup lang="ts">
import MNavBar from '@/components/header/MNavBar.vue';

defineProps<{
  onGet: (username: string, password: string) => Promise<any>;
}>();
const username = defineModel<string>('username', { required: true });
const password = defineModel<string>('password', { required: true });
</script>

<template>
  <div
    class="media-page relative flex h-full flex-col overflow-y-auto"
  >
    <MNavBar title="会员领取" />
    <div class="mx-auto w-full max-w-lg flex-1 px-[--media-gutter] py-8">
      <h1 class="media-page-title mb-2">
        领取无极 VIP 试用
      </h1>
      <p class="mb-5 text-sm text-[--van-text-color-2]">
        使用太极账号领取，每人限领一次。
      </p>
      <van-form class="media-options" @submit="() => onGet(username, password)">
        <van-cell-group class="overflow-hidden">
          <van-field
            v-model="username"
            name="username"
            label="太极邮箱"
            placeholder="请输入太极邮箱"
            :rules="[{ required: true, message: '请填写太极邮箱' }]"
          />
          <van-field
            v-model="password"
            type="password"
            name="password"
            label="太极密码"
            placeholder="请输入密码"
            :rules="[{ required: true, message: '请填写太极密码' }]"
          />
        </van-cell-group>
        <div class="mt-1">
          <van-button
            block
            type="primary"
            native-type="submit"
          >
            领取
          </van-button>
        </div>
      </van-form>
    </div>
  </div>
</template>

<style scoped lang="less">
:deep(.van-cell) {
  background: transparent;
}
:deep(.van-field__label) {
  font-weight: 500;
}
</style>
