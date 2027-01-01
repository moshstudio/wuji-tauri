<script setup lang="ts">
import type { FormInstance } from 'vant';
import isEmail from 'validator/lib/isEmail';
import matches from 'validator/lib/matches';
import { showConfirmDialog, showFailToast } from 'vant';
import { onDeactivated, reactive, ref, watch } from 'vue';
import ManagementPage from '@/components/ManagementPage.vue';
import MotionCollapse from '@/components/MotionCollapse.vue';

const props = defineProps<{
  register: (params: {
    email: string;
    password: string;
    passwordConfirm: string;
  }) => Promise<boolean>;
  login: (params: { email: string; password: string }) => Promise<boolean>;
  forgetPasswordEmail: (params: { email: string }) => Promise<boolean>;
  resendVerifyEmail: (params: { email: string }) => Promise<boolean>;
}>();

const mode = ref<'login' | 'register'>('login');
const reveal = ref(false);
const busy = ref<'submit' | 'reset' | 'verify'>();
const fields = ref<FormInstance>();
const form = reactive({ email: '', password: '', confirmPassword: '' });

function clearPasswords() {
  form.password = '';
  form.confirmPassword = '';
  reveal.value = false;
  fields.value?.resetValidation();
}
watch(mode, clearPasswords);
onDeactivated(clearPasswords);

const emailRules = [
  { required: true, message: '请填写邮箱地址' },
  { validator: (value: string) => isEmail(value.trim()), message: '请输入有效的邮箱地址' },
];
const passwordRules = [
  { required: true, message: '请填写密码' },
  {
    validator: (value: string) => value.length >= 6 && matches(value, /(?=.*\d)(?=.*[a-z])(?=.*[A-Z])/),
    message: '密码至少 6 位，包含大小写字母和数字',
  },
];
const confirmPasswordRules = [
  { required: true, message: '请再次输入密码' },
  { validator: (value: string) => value === form.password, message: '两次密码输入不一致' },
];

async function handleSubmit() {
  if (busy.value)
    return;
  busy.value = 'submit';
  form.email = form.email.trim();
  const params = { email: form.email, password: form.password };
  try {
    if (mode.value === 'login') {
      if (await props.login(params))
        clearPasswords();
    }
    else if (await props.register({ ...params, passwordConfirm: form.confirmPassword })) {
      mode.value = 'login';
    }
  }
  catch {
    showFailToast('提交失败，请稍后重试');
  }
  finally {
    busy.value = undefined;
  }
}

async function sendMail(action: 'reset' | 'verify') {
  if (busy.value)
    return;
  form.email = form.email.trim();
  const email = form.email;
  busy.value = action;
  try {
    const valid = await fields.value?.validate('email').then(() => true, () => false);
    if (!valid)
      return;
    const reset = action === 'reset';
    const confirmed = await showConfirmDialog({
      title: reset ? '重置密码' : '重新发送验证邮件',
      message: `确认向 ${email} 发送${reset ? '重置密码' : '账号验证'}邮件？`,
      confirmButtonText: '发送',
    }).catch(() => false);
    if (confirmed)
      await (reset ? props.forgetPasswordEmail : props.resendVerifyEmail)({ email });
  }
  catch {
    showFailToast('邮件发送失败，请稍后重试');
  }
  finally {
    busy.value = undefined;
  }
}
</script>

<template>
  <ManagementPage title="无极账号">
    <section class="account">
      <div class="mb-6 flex items-center justify-center gap-3">
        <img src="/wuji.png" width="38" height="38" alt="">
        <h1 class="text-2xl font-semibold tracking-wider">
          无极
        </h1>
      </div>
      <van-tabs v-model:active="mode" :ellipsis="false">
        <van-tab name="login" title="登录" :disabled="!!busy" />
        <van-tab name="register" title="注册" :disabled="!!busy" />
      </van-tabs>
      <van-form ref="fields" validate-first :readonly="!!busy" @submit="handleSubmit">
        <van-cell-group :border="false">
          <van-field
            v-model="form.email" name="email" label="邮箱" placeholder="请输入邮箱地址" inputmode="email"
            autocomplete="username" autocapitalize="none" :spellcheck="false" :rules="emailRules"
          />
          <van-field
            v-model="form.password" name="password" label="密码" :type="reveal ? 'text' : 'password'"
            placeholder="请输入密码" :autocomplete="mode === 'login' ? 'current-password' : 'new-password'" :rules="passwordRules"
          >
            <template #right-icon>
              <button type="button" class="eye" :aria-label="reveal ? '隐藏密码' : '显示密码'" :aria-pressed="reveal" @click="reveal = !reveal">
                <van-icon :name="reveal ? 'eye' : 'closed-eye'" />
              </button>
            </template>
          </van-field>
          <MotionCollapse :show="mode === 'register'">
            <van-field
              v-model="form.confirmPassword" name="confirmPassword" label="确认密码"
              :type="reveal ? 'text' : 'password'" placeholder="请再次输入密码" autocomplete="new-password" :rules="confirmPasswordRules"
            />
          </MotionCollapse>
        </van-cell-group>
        <MotionCollapse :show="mode === 'register'">
          <p class="pt-3 text-xs leading-5 text-[--van-text-color-2]">
            密码至少 6 位，包含大小写字母和数字。注册后请查收验证邮件。
          </p>
        </MotionCollapse>
        <van-button block type="primary" native-type="submit" class="mt-5" :loading="busy === 'submit'" :disabled="!!busy">
          {{ mode === 'login' ? '登录' : '注册' }}
        </van-button>
      </van-form>
      <div class="mt-2 flex items-center justify-between text-sm">
        <Transition name="media-float">
          <button v-if="mode === 'login'" class="media-action" :disabled="!!busy" @click="sendMail('reset')">
            忘记密码
          </button>
        </Transition>
        <button class="media-action ml-auto" :disabled="!!busy" @click="sendMail('verify')">
          重新发送验证邮件
        </button>
      </div>
    </section>
  </ManagementPage>
</template>

<style scoped>
.account {
  --van-field-label-width: 4.5em;
  --van-cell-horizontal-padding: 0;
  max-width: 380px;
  margin: clamp(4px, 6vh, 56px) auto 0;
}
.account :deep(.van-cell-group) { border-block: 1px solid var(--van-border-color); }
.account :deep(.van-form) { margin-top: 16px; }
.account :deep(.van-cell::after) { inset-inline: 0; }
.account :deep(.van-field__right-icon) { margin:0; padding:0; }
.eye { display:grid; place-items:center; width:34px; height:34px; margin-block:-5px; color:var(--van-text-color-2); }
</style>
