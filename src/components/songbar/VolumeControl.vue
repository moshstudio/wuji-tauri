<script setup lang="ts">
import { ref } from 'vue';

const audioVolume = defineModel<number>({ default: 1 });
const previous = ref(1);
const showSlider = ref(false);
function onFocusOut(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
    showSlider.value = false;
}

function toggleMute() {
  if (audioVolume.value) {
    previous.value = audioVolume.value;
    audioVolume.value = 0;
  }
  else {
    audioVolume.value = previous.value;
  }
}
</script>

<template>
  <div
    class="volume-control" @mouseenter="showSlider = true" @mouseleave="showSlider = false"
    @focusin="showSlider = true" @focusout="onFocusOut"
    @keydown.esc="showSlider = false"
  >
    <button :aria-label="audioVolume ? '静音' : '取消静音'" :aria-expanded="showSlider" @click="toggleMute">
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 9h4l5-4v14l-5-4H3Z" />
        <path v-if="!audioVolume" d="m16 10 5 5m0-5-5 5" />
        <path v-else d="M16 9a5 5 0 0 1 0 6" />
        <path v-if="audioVolume > 0.5" d="M19 6a9 9 0 0 1 0 12" />
      </svg>
    </button>
    <Transition name="media-float">
      <div v-show="showSlider" class="slider-container">
        <input v-model.number="audioVolume" type="range" min="0" max="1" step="0.01" aria-label="音量">
        <span class="text-xs tabular-nums">{{ Math.round(audioVolume * 100) }}%</span>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.volume-control { position: relative; }
.volume-control button { display: grid; place-items: center; width: 36px; height: 40px; }
.slider-container {
  --float-offset: 7px;
  position: absolute;
  bottom: 100%;
  left: 50%;
  transform: translateX(-50%);
  display: grid;
  justify-items: center;
  gap: 8px;
  width: 52px;
  padding: 12px 4px;
  background: var(--van-background-2);
  border-radius: var(--media-radius);
  box-shadow: 0 2px 12px rgb(0 0 0 / 14%);
}
input {
  height: 104px;
  writing-mode: vertical-lr;
  direction: rtl;
  accent-color: var(--van-primary-color);
}
</style>
