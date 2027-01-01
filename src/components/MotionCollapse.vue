<script setup lang="ts">
defineProps<{ show: boolean; bottom?: boolean }>();
</script>

<template>
  <Transition name="fold">
    <div v-if="show" class="fold" :class="{ bottom }">
      <div class="min-h-0 min-w-0">
        <slot />
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.fold { display: grid; grid-template-rows: 1fr; flex: none; }
.fold-enter-active, .fold-leave-active { overflow: hidden; }
.fold-leave-active { pointer-events: none; }
@media (prefers-reduced-motion: no-preference) {
  .fold-enter-active, .fold-leave-active {
    transition: grid-template-rows 220ms var(--motion-ease), opacity 160ms, transform 220ms var(--motion-ease);
  }
  .fold-enter-from, .fold-leave-to { grid-template-rows: 0fr; opacity: 0; }
  .bottom:is(.fold-enter-from, .fold-leave-to) { transform: translateY(12px); }
}
</style>
