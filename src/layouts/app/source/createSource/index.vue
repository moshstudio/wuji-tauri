<script setup lang="ts">
import ContentState from '@/components/ContentState.vue';
import MNavBar from '@/components/header/MNavBar.vue';
</script>

<template>
  <div class="media-page relative flex h-full w-full flex-col overflow-hidden">
    <MNavBar title="创建订阅源" />
    <ContentState icon="desktop-o" title="请在电脑端创建订阅源" hint="手机端可在订阅源市场浏览和导入现有订阅。" action="浏览订阅源市场" @action="$router.push({ name: 'SourceMarket' })" />
  </div>
</template>

<style scoped lang="less"></style>
