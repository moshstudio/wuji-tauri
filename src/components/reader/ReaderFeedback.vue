<script setup lang="ts">
defineProps<{ errorMessage?: string; pending: string; failed: boolean; hasContent: boolean; canSwitch: boolean; canBrowse?: boolean }>();
defineEmits<{ retry: []; switch: []; directory: [] }>();
</script>

<template>
  <div v-if="pending || failed" class="reader-feedback" :class="{ compact: hasContent }" role="status" :aria-busy="!!pending">
    <div v-if="pending" class="reader-loading">
      <van-loading size="18" color="var(--van-primary-color)" />
      {{ pending }}
    </div>
    <div v-else class="reader-error">
      <p>
        {{ errorMessage || (hasContent ? '刷新失败，已保留原内容' : '章节加载失败') }}
      </p>
      <div class="mt-3 flex justify-center gap-2">
        <van-button size="small" type="primary" @click.stop="$emit('retry')">
          重新加载
        </van-button>
        <van-button v-if="canBrowse" size="small" plain @click.stop="$emit('directory')">
          目录
        </van-button>
        <van-button v-if="canSwitch" size="small" plain @click.stop="$emit('switch')">
          换源
        </van-button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.reader-feedback {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: grid;
  place-items: center;
  pointer-events: none;
  text-align: center;
  font-size: 14px;
  color: var(--van-text-color);
}
.reader-feedback.compact { align-items: start; padding-top: min(15vh, 100px); }
.reader-loading, .reader-error {
  padding: 12px 18px;
  border-radius: var(--media-radius);
  background: var(--van-background-2);
  border: 1px solid var(--van-border-color);
}
.reader-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  animation: reader-enter 120ms 180ms backwards;
}
.reader-error { pointer-events: auto; padding: 18px 24px; }
@keyframes reader-enter { from { opacity: 0; } }
</style>
