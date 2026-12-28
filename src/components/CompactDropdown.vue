<script setup lang="ts" generic="T extends string | number">
import type { DropdownItemInstance } from 'vant';
import { inject, nextTick, onDeactivated, ref, useId } from 'vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import { sidebarWidthKey } from '@/layouts/tabbar/context';

defineProps<{
  label: string;
  options: { text: string; value: T }[];
  direction?: 'up' | 'down';
}>();
const model = defineModel<T>({ required: true });
// 下拉菜单和遮罩一起传送至 body，仅在有侧栏的布局内为它们留出空间。
const sidebarWidth = inject(sidebarWidthKey, null);
const item = ref<DropdownItemInstance>();
const open = ref(false);
const menuId = useId();
const title = ref<HTMLElement>();

function close() {
  item.value?.toggle(false);
}
useAndroidOverlayBack(open, close);
onDeactivated(close);

async function onOpen() {
  open.value = true;
  await nextTick();
  const active = document.getElementById(menuId)?.querySelector<HTMLElement>('.van-dropdown-item__option--active');
  active?.focus({ preventScroll: true });
  active?.scrollIntoView({ block: 'center' });
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey)
    return;
  const target = event.target as HTMLElement;
  if (event.key === 'Escape' && open.value) {
    event.preventDefault();
    close();
    title.value?.closest<HTMLElement>('[role="button"]')?.focus();
  }
  else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    target.click();
    if (target.matches('[role="menuitem"]'))
      title.value?.closest<HTMLElement>('[role="button"]')?.focus();
  }
  else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!open.value) {
      item.value?.toggle(true);
    }
    else {
      const sibling = event.key === 'ArrowDown' ? target.nextElementSibling : target.previousElementSibling;
      if (sibling instanceof HTMLElement)
        sibling.focus();
    }
  }
}
</script>

<template>
  <van-dropdown-menu
    :direction="direction" :z-index="1100" class="compact-dropdown min-w-0 rounded-lg"
    @keydown="onKeydown"
  >
    <van-dropdown-item
      :id="menuId" ref="item" v-model="model" :options="options" teleport="body"
      :style="sidebarWidth ? { left: `${sidebarWidth}px` } : undefined"
      @open="onOpen" @close="open = false" @keydown="onKeydown"
    >
      <template #title>
        <span ref="title" class="sr-only">{{ label }}</span>
        {{ options.find(option => option.value === model)?.text }}
      </template>
    </van-dropdown-item>
  </van-dropdown-menu>
</template>

<style scoped>
.compact-dropdown {
  --van-dropdown-menu-height: 100%;
  --van-dropdown-menu-background: transparent;
  --van-dropdown-menu-shadow: none;
  --van-dropdown-menu-title-font-size: var(--media-label-size);
  --van-dropdown-menu-title-text-color: var(--van-text-color-2);
  --van-dropdown-menu-title-padding: 0 1.25rem 0 0.5rem;
}

.compact-dropdown :deep(.van-dropdown-menu__title::after) {
  right: 0.5rem;
}
</style>
