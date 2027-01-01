<script setup lang="ts">
import type { VideoEpisode } from '@wuji-tauri/source-extension';
import type Player from 'xgplayer';
import type PlaybackRate from 'xgplayer/es/plugins/playbackRate';
import type { GestureAxis } from '@/utils/videoGestures';
import { useEventListener } from '@vueuse/core';
import { computed, onDeactivated, onScopeDispose, ref, watch } from 'vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import { useDisplayStore, useSettingStore } from '@/store';
import { activeCastDevice } from '@/utils/cast';
import { registerOverlayBackHandler } from '@/utils/overlayBack';
import { beginHold, clamp, endHold, gestureAxis, gestureTime, seekDelta, seekTarget } from '@/utils/videoGestures';
import { useVideoBrightness } from '@/views/video/composables/useVideoBrightness';

const props = defineProps<{
  player?: Player;
  live?: boolean;
  prevEpisode?: VideoEpisode | null;
  nextEpisode?: VideoEpisode | null;
  onPlayPrevious: () => void | Promise<void>;
  onPlayNext: () => void | Promise<void>;
}>();
const display = useDisplayStore();
const settings = useSettingStore();
const options = computed(() => settings.videoGestures);
const brightness = useVideoBrightness(display.isAndroid);
const locked = ref(false);
const showUnlock = ref(false);
const hidePausedControls = ref(false);
const hud = ref<{ text: string; detail?: string; fraction?: number }>();
const surface = ref<HTMLElement>();
const canLock = computed(() => display.fullScreenMode && options.value.showLock && !activeCastDevice.value);
let hudTimer: ReturnType<typeof setTimeout> | undefined;
let holdTimer: ReturnType<typeof setTimeout> | undefined;
let tapTimer: ReturnType<typeof setTimeout> | undefined;
let unlockTimer: ReturnType<typeof setTimeout> | undefined;
let tap: { x: number; y: number } | undefined;

interface Drag {
  player: Player;
  x: number;
  y: number;
  fraction: number;
  width: number;
  height: number;
  start: number;
  volume: number;
  light?: number;
  dy: number;
  lastX: number;
  lastTime: number;
  offset: number;
  mode?: GestureAxis | 'hold';
}
let drag: Drag | undefined;

function notice(text: string, detail?: string, fraction?: number) {
  clearTimeout(hudTimer);
  hud.value = { text, detail, fraction };
}
function dismiss() {
  clearTimeout(hudTimer);
  hudTimer = setTimeout(() => {
    hud.value = undefined;
  }, 650);
}
function canSeek(player: Player) {
  return !props.live && Number.isFinite(player.duration) && player.duration > 0;
}
function preview(player: Player, start: number, offset: number) {
  const target = seekTarget(start, offset, player.duration);
  const seconds = Math.round(Math.abs(target - start));
  notice(`${target < start ? '快退' : '快进'} ${seconds} 秒`, `${gestureTime(target)} / ${gestureTime(player.duration)}`, target / player.duration);
  return target;
}
function clearTap() {
  clearTimeout(tapTimer);
  tap = undefined;
}
function cancel() {
  clearTap();
  clearTimeout(holdTimer);
  clearTimeout(hudTimer);
  if (drag?.mode === 'hold')
    endHold(drag.player);
  drag = undefined;
  hud.value = undefined;
}
function handleTap({ player, fraction, x, y }: Drag) {
  if (tap && Math.hypot(x - tap.x, y - tap.y) < 48) {
    clearTap();
    hidePausedControls.value = false;
    if (fraction >= 1 / 3 && fraction <= 2 / 3) {
      if (player.paused)
        void player.play();
      else
        player.pause();
    }
    else if (options.value.seekSeconds && canSeek(player)) {
      const delta = (fraction < 1 / 3 ? -1 : 1) * options.value.seekSeconds;
      player.seek(preview(player, player.currentTime, delta), 'auto');
      dismiss();
    }
    return;
  }
  clearTap();
  tap = { x, y };
  tapTimer = setTimeout(() => {
    tap = undefined;
    if (player.paused)
      hidePausedControls.value = !hidePausedControls.value;
    else if (player.isActive)
      player.blur();
    else
      player.focus();
  }, 260);
}

function activeRateMenu() {
  const menu = props.player?.getPlugin('playbackRate') as PlaybackRate | undefined;
  return menu?.isActive && menu.config.listType === 'side' ? menu : undefined;
}

function closeRateMenu() {
  const menu = activeRateMenu();
  if (!menu)
    return false;
  menu.toggle(false);
  props.player?.focus();
  return true;
}
onScopeDispose(registerOverlayBackHandler(closeRateMenu));
useEventListener(document, 'pointerdown', (event) => {
  if (!surface.value?.contains(event.target as Node))
    closeRateMenu();
}, true);

function start(event: TouchEvent) {
  const player = props.player;
  // 侧栏打开时，不能让下层的进度条、长按或双击手势响应这次触摸。
  const menu = activeRateMenu();
  if (menu) {
    clearTap();
    if (!menu.optionsList.root.contains(event.target as Node)) {
      event.stopPropagation();
      event.preventDefault();
    }
    return;
  }
  if (!player || locked.value || activeCastDevice.value)
    return;
  if (event.touches.length !== 1) {
    cancel();
    return;
  }
  const target = event.target as Element;
  // 中央播放图标在播放/暂停过渡期间只是动画，不能让它截走下一次双击。
  if (target.closest('button, input, .xgplayer-controls, .xg-top-bar, .xgplayer-error, .xgplayer-replay, .xgplayer-start:not(.interact), .xg-options-list')) {
    clearTap();
    return;
  }
  const box = surface.value!.getBoundingClientRect();
  const { clientX: x, clientY: y } = event.touches[0];
  event.stopPropagation();
  if (x - box.left < 20 || box.right - x < 20)
    return;
  event.preventDefault();
  clearTimeout(hudTimer);
  hud.value = undefined;
  const current: Drag = {
    player,
    x,
    y,
    fraction: (x - box.left) / box.width,
    width: box.width,
    height: box.height,
    start: player.currentTime,
    volume: player.muted ? 0 : player.volume,
    dy: 0,
    lastX: x,
    lastTime: event.timeStamp,
    offset: 0,
  };
  drag = current;
  if (!props.live && options.value.holdRate && !player.paused) {
    holdTimer = setTimeout(() => {
      if (drag !== current || current.mode || player.paused)
        return;
      current.mode = 'hold';
      beginHold(player, options.value.holdRate);
      notice(`${options.value.holdRate}× 播放`, '松手恢复');
    }, 450);
  }
}

function adjustLight(current: Drag) {
  if (current.light === undefined)
    return;
  const value = brightness.set(current.light - current.dy / (current.height * 0.75));
  notice(`亮度 ${Math.round(value * 100)}%`, undefined, value);
}
function episodeChange(current: Drag) {
  const next = current.dy < 0;
  const episode = next ? props.nextEpisode : props.prevEpisode;
  const ready = Math.abs(current.dy) >= clamp(current.height * 0.3, 64, 140);
  return { next, episode, ready };
}
function move(event: TouchEvent) {
  const current = drag;
  if (!current)
    return;
  event.stopPropagation();
  if (event.cancelable)
    event.preventDefault();
  const { clientX: x, clientY: y } = event.touches[0];
  const { player, height } = current;
  current.dy = y - current.y;
  if (!current.mode) {
    current.mode = gestureAxis(x - current.x, current.dy, current.fraction, options.value);
    if (!current.mode)
      return;
    clearTimeout(holdTimer);
    clearTap();
    if (current.mode === 'brightness') {
      void brightness.read().then((initial) => {
        if (drag === current) {
          current.light = initial;
          adjustLight(current);
        }
      });
    }
  }
  switch (current.mode) {
    case 'seek':
      if (!canSeek(player))
        return;
      current.offset += seekDelta(x - current.lastX, event.timeStamp - current.lastTime, current.width, player.duration, options.value.sensitivity);
      current.lastTime = event.timeStamp;
      current.lastX = x;
      preview(player, current.start, current.offset);
      break;
    case 'volume': {
      const value = clamp(current.volume - current.dy / (height * 0.75));
      player.volume = value;
      if (value > 0 && player.muted)
        player.muted = false;
      notice(`音量 ${Math.round(value * 100)}%`, undefined, value);
      break;
    }
    case 'brightness':
      adjustLight(current);
      break;
    case 'episode': {
      const { next, episode, ready } = episodeChange(current);
      const label = next ? '下一集' : '上一集';
      notice(episode ? `${ready ? '松手播放' : '继续滑动切换'}${label}` : `没有${label}了`, episode?.title);
      break;
    }
  }
}
function finish(event: TouchEvent) {
  if (activeRateMenu()) {
    // xgplayer 在 touchend 处理新倍速，但会忽略已选项。
    event.preventDefault();
    if (!(event.target as Element).closest('.xg-side-list.active li:not(.selected)')) {
      event.stopPropagation();
      closeRateMenu();
    }
    return;
  }
  const current = drag;
  if (!current)
    return;
  event.stopPropagation();
  clearTimeout(holdTimer);
  drag = undefined;
  const { player, mode } = current;
  if (!mode) {
    handleTap(current);
    return;
  }
  if (mode === 'hold') {
    endHold(player);
    hud.value = undefined;
  }
  else if (mode === 'seek' && canSeek(player)) {
    player.seek(seekTarget(current.start, current.offset, player.duration), 'auto');
  }
  else if (mode === 'episode') {
    const { next, episode, ready } = episodeChange(current);
    if (ready && episode)
      void (next ? props.onPlayNext() : props.onPlayPrevious());
    else if (episode)
      hud.value = undefined;
  }
  dismiss();
}

function revealUnlock() {
  showUnlock.value = true;
  clearTimeout(unlockTimer);
  unlockTimer = setTimeout(() => {
    showUnlock.value = false;
  }, 2500);
}
function lock() {
  cancel();
  locked.value = true;
  revealUnlock();
}
watch(locked, (value, _, onCleanup) => {
  const keyboard = props.player?.getPlugin('keyboard');
  if (!value || !keyboard)
    return;
  const config = keyboard.config;
  const disabled = config.disable;
  config.disable = true;
  onCleanup(() => {
    config.disable = disabled;
  });
}, { flush: 'sync' });
function unlock() {
  clearTimeout(unlockTimer);
  locked.value = false;
  hidePausedControls.value = false;
  props.player?.focus();
}
useAndroidOverlayBack(locked, unlock);
useEventListener(window, 'blur', cancel);
useEventListener(document, 'visibilitychange', cancel);
useEventListener(surface, 'play', () => {
  hidePausedControls.value = false;
}, true);
useEventListener(surface, 'pause', () => {
  if (drag?.mode === 'hold')
    cancel();
}, true);
function reset() {
  cancel();
  clearTimeout(unlockTimer);
  locked.value = false;
  hidePausedControls.value = false;
}
watch([() => props.player, canLock, activeCastDevice], reset, { flush: 'sync' });
onDeactivated(reset);
onScopeDispose(reset);
</script>

<template>
  <!-- 禁用 Vant 的鼠标转触摸模拟，避免桌面端一次点击触发两次全屏或播放。 -->
  <div
    ref="surface" data-no-touch-simulate class="gesture-surface relative h-full min-h-0 min-w-0 w-full overflow-hidden"
    :class="{ locked, 'hide-paused': hidePausedControls }"
    @touchstart.capture="start" @touchmove.capture="move" @touchend.capture="finish" @touchcancel.capture="cancel"
    @contextmenu.prevent
  >
    <div class="relative h-full w-full" :inert="locked">
      <slot />
    </div>
    <Teleport v-if="player?.root" :to="player.root">
      <div v-if="brightness.dim.value" class="pointer-events-none absolute inset-0 z-[2] bg-black" :style="{ opacity: brightness.dim.value }" />
      <Transition name="gesture">
        <button v-if="canLock && !locked" class="screen-lock" aria-label="锁定屏幕" title="锁定屏幕" @click.stop="lock">
          <van-icon name="lock" />
        </button>
      </Transition>
    </Teleport>
    <Transition name="gesture">
      <div v-if="hud" class="gesture-hud" role="status">
        <strong>{{ hud.text }}</strong>
        <span v-if="hud.detail" class="truncate">{{ hud.detail }}</span>
        <div v-if="hud.fraction !== undefined" class="meter">
          <div :style="{ transform: `scaleX(${hud.fraction})` }" />
        </div>
      </div>
    </Transition>
    <button v-if="locked" class="absolute inset-0 z-20 touch-none" aria-label="显示解锁按钮" @click="revealUnlock" />
    <Transition name="gesture">
      <button v-if="locked && showUnlock" class="screen-lock unlock" aria-label="解除锁定" @click="unlock">
        <van-icon name="lock" /> 解锁
      </button>
    </Transition>
  </div>
</template>

<style scoped>
.gesture-surface { user-select: none; -webkit-touch-callout: none; }
.gesture-hud {
  position: absolute; z-index: 15; top: 50%; left: 50%; transform: translate(-50%, -50%);
  display: grid; gap: 6px; min-width: 144px; max-width: 80%; padding: 12px 18px;
  background: rgb(0 0 0 / 74%); color: white; border-radius: 10px; pointer-events: none;
  text-align: center; font-size: 13px; font-variant-numeric: tabular-nums;
}
.gesture-hud strong { font-size: 16px; font-weight: 600; }
.meter { height: 4px; background: #ffffff40; overflow: hidden; border-radius: 2px; }
.meter div { height: 100%; transform-origin: left; background: var(--van-primary-color); }
.gesture-leave-active { pointer-events: none; }
@media (prefers-reduced-motion: no-preference) {
  .gesture-enter-active, .gesture-leave-active { transition: opacity 150ms ease; }
  .gesture-enter-from, .gesture-leave-to { opacity: 0; }
  .gesture-hud.gesture-enter-active { transition: opacity 100ms, transform 150ms var(--motion-ease); }
  .gesture-hud.gesture-enter-from { transform: translate(-50%, -50%) scale(.96); }
}
.screen-lock {
  position: absolute; z-index: 11; left: max(22px, env(safe-area-inset-left)); top: 50%; transform: translateY(-50%);
  display: flex; align-items: center; justify-content: center; gap: 6px; border-radius: 24px;
  height: 44px; min-width: 44px; background: #0008; color: white; font-size: 14px;
}
.screen-lock i { font-size: 22px; }
.screen-lock.unlock { z-index: 21; padding: 0 14px; }
.gesture-surface :deep(.xgplayer-inactive .screen-lock),
.hide-paused :deep(:is(.xg-top-bar, .xgplayer-controls, .xgplayer-start, .screen-lock)),
.locked :deep(:is(.xg-top-bar, .xgplayer-controls, .xgplayer-start, .xgplayer-replay)) { visibility: hidden !important; pointer-events: none; }
</style>
