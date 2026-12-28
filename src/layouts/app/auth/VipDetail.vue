<script setup lang="ts">
import type { Feature, MembershipPlan, UserInfo } from '@/types/user';
import { useNow } from '@vueuse/core';
import { format } from 'date-fns';
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import ContentState from '@/components/ContentState.vue';
import ManagementPage from '@/components/ManagementPage.vue';
import { MembershipPlanBillingCycle as Cycle, isMembershipOrderValid, MembershipPlanLevel as Level } from '@/types/user';

const props = defineProps<{
  membershipPlans?: MembershipPlan[];
  userInfo?: UserInfo;
  featureList?: Feature[];
  loading: boolean;
  failed: boolean;
  paying: boolean;
}>();
defineEmits<{ refresh: []; pay: [plan: MembershipPlan] }>();

const router = useRouter();
const now = useNow({ interval: 1000 });
const active = ref(Level.Vip);
const chosen = reactive<Partial<Record<Level, string>>>({});
const cycles = { [Cycle.Monthly]: '月费', [Cycle.Quarterly]: '季费', [Cycle.Yearly]: '年费', [Cycle.Lifetime]: '永久' };
const levels = [Level.Vip, Level.Pro] as const;
const memberships = computed(() => levels.flatMap((level) => {
  const order = level === Level.Vip ? props.userInfo?.vipMembershipPlan : props.userInfo?.proMembershipPlan;
  if (!order || !isMembershipOrderValid(order, now.value.getTime()))
    return [];
  return [{ level, expires: format(order.endDate, 'yyyy-MM-dd') }];
}));
const offers = computed(() => levels.map((level) => {
  const plans = props.membershipPlans?.filter(p => p.level === level && p.isActive !== false) || [];
  const features = props.featureList?.filter(f => level === Level.Vip ? f.enableVip : f.enablePro)
    .sort((a, b) => a.sortOrder - b.sortOrder) || [];
  return { level, plans, features, selected: plans.find(plan => plan._id === chosen[level]) || plans[0] };
}));

function planHint(plan: MembershipPlan) {
  if (plan.billingCycle === Cycle.Lifetime)
    return '长期有效';
  if (plan.billingCycle === Cycle.Monthly)
    return '1 个月';
  if (plan.billingCycle !== Cycle.Yearly && plan.billingCycle !== Cycle.Quarterly)
    return '';
  const months = plan.billingCycle === Cycle.Yearly ? 12 : 3;
  return `每月约 ¥${(plan.price / months).toFixed(2)}`;
}
</script>

<template>
  <ManagementPage title="会员中心" :right-text="loading || paying ? '' : '刷新'" @action="$emit('refresh')">
    <div class="media-options">
      <van-cell-group>
        <van-cell v-if="!userInfo?.email" title="登录后查看会员状态" value="登录" is-link @click="router.push({ name: 'Login' })" />
        <van-cell v-else-if="!memberships.length" title="当前会员" value="暂未开通" />
        <van-cell v-for="item in memberships" :key="item.level" :title="`${item.level.toUpperCase()} 会员`" :value="`${item.expires} 到期`" />
      </van-cell-group>
      <ContentState v-if="loading" loading title="正在加载会员方案" />
      <ContentState v-else-if="failed" error title="会员方案加载失败" action="重新加载" @action="$emit('refresh')" />
      <van-tabs v-else v-model:active="active" shrink :swipeable="!paying" animated>
        <van-tab
          v-for="offer in offers" :key="offer.level" :name="offer.level" :title="`${offer.level.toUpperCase()} 会员`" :disabled="paying"
        >
          <div class="media-options pt-3" :inert="active !== offer.level">
            <template v-if="offer.selected">
              <div class="plans" role="group" aria-label="会员方案">
                <button
                  v-for="plan in offer.plans" :key="plan._id" class="media-card plan"
                  :aria-pressed="plan._id === offer.selected._id" :class="{ 'is-selected': plan._id === offer.selected._id }"
                  :disabled="paying" @click="chosen[offer.level] = plan._id"
                >
                  <van-icon v-if="plan._id === offer.selected._id" class="absolute right-2 top-2" name="success" size="15" />
                  <span class="text-sm">{{ cycles[plan.billingCycle] || plan.name }}</span>
                  <strong class="break-all text-xl">¥{{ plan.price }}</strong>
                  <span class="text-xs text-[--van-text-color-2]">{{ planHint(plan) }}</span>
                </button>
              </div>
              <van-cell-group>
                <van-cell title="支付方式" value="支付宝" />
              </van-cell-group>
              <van-button v-if="userInfo?.email" type="primary" block :loading="paying" loading-text="正在打开支付页" @click="$emit('pay', offer.selected)">
                开通 {{ offer.level.toUpperCase() }} {{ cycles[offer.selected.billingCycle] || offer.selected.name }} · ¥{{ offer.selected.price }}
              </van-button>
              <van-button v-else type="primary" block @click="router.push({ name: 'Login' })">
                登录后开通
              </van-button>
            </template>
            <ContentState v-else icon="info-o" title="暂无可选方案" />
            <section v-if="offer.features.length">
              <h2 class="option-heading">
                {{ offer.level.toUpperCase() }} 会员权益
              </h2>
              <van-cell-group>
                <van-cell v-for="item in offer.features" :key="item.key" :title="item.label" :label="item.description" />
              </van-cell-group>
            </section>
          </div>
        </van-tab>
      </van-tabs>
      <p class="select-text py-2 text-center text-xs text-[--van-text-color-2]">
        客服 QQ 3976424284
      </p>
    </div>
  </ManagementPage>
</template>

<style scoped>
:deep(.van-tabs__wrap) { border-radius: var(--media-radius); }
.plans { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 132px), 1fr)); gap: var(--media-space); }
.plan { position: relative; border: 1px solid var(--van-border-color); display: grid; gap: 8px; padding: 16px 8px; }
.plan.is-selected { color: var(--van-primary-color); }
</style>
