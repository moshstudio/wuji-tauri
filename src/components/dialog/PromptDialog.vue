<script setup lang="ts">
import type { FieldInstance, FieldType } from 'vant';
import { Field } from 'vant';
import { onMounted, onUnmounted, ref } from 'vue';

defineProps<{
  modelValue: string;
  placeholder?: string;
  inputType?: FieldType;
  formatter?: (value: string) => string;
}>();

const emit = defineEmits(['update:modelValue', 'enter', 'cancel', 'dismiss']);
const inputRef = ref<FieldInstance>();

// Vant 在弹窗挂载后会先聚焦外层容器。
onMounted(() => requestAnimationFrame(() => inputRef.value?.focus()));
onUnmounted(() => emit('dismiss'));

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing)
    return;
  if (event.key === 'Enter') {
    event.preventDefault();
    emit('enter');
  }
  else if (event.key === 'Escape') {
    emit('cancel');
  }
}
</script>

<template>
  <Field
    ref="inputRef" class="entry-field" clearable :border="false"
    :model-value="modelValue" :placeholder="placeholder" :aria-label="placeholder || '输入内容'"
    :type="inputType" :formatter="formatter"
    @update:model-value="emit('update:modelValue', $event)" @keydown="onKeydown"
  />
</template>
