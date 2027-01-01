<script setup lang="ts">
import { useRoute } from 'vue-router';

const route = useRoute();

function shouldExclude() {
  // 如果当前路由的 meta.keepAlive 为 false，则排除
  if (route.meta?.keepAlive === false) {
    return [route.name!.toString()];
  }
  else {
    return [];
  }
}
</script>

<template>
  <div class="router-transition-host relative h-full w-full overflow-hidden">
    <router-view v-slot="{ Component }">
      <transition :name="(route.meta.transition as string) || ''">
        <keep-alive :exclude="shouldExclude()">
          <component :is="Component" />
        </keep-alive>
      </transition>
    </router-view>
  </div>
</template>

<style scoped lang="less">
.router-transition-host {
  background-color: var(--van-background);
}

// 播放页从底部展开，收起时露出停在原位的上一页。
@media (prefers-reduced-motion: no-preference) {
  .player-open-enter-active,
  .player-open-leave-active,
  .player-close-enter-active,
  .player-close-leave-active {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .player-open-enter-active,
  .player-close-leave-active {
    z-index: 1;
    transition: transform 320ms cubic-bezier(.22, .75, .25, 1);
  }
  .player-close-leave-active {
    transition: transform 260ms cubic-bezier(.4, 0, .75, .4);
  }
  .player-open-enter-from,
  .player-close-leave-to {
    transform: translateY(100%);
  }

  .player-open-leave-active,
  .player-close-enter-active {
    z-index: 0;
    transition: opacity 320ms ease;
  }
  .player-close-enter-active { transition-duration: 260ms; }
  .player-open-leave-to,
  .player-close-enter-from {
    opacity: .8;
  }

  .fade-enter-active, .fade-leave-active,
  .slide-right-enter-active, .slide-right-leave-active,
  .slide-left-enter-active, .slide-left-leave-active {
    position: absolute;
    inset: 0;
    transition: opacity 180ms ease;
  }
  .fade-leave-active, .slide-right-leave-active, .slide-left-leave-active {
    pointer-events: none;
  }
  .fade-enter-from, .fade-leave-to { opacity: 0; }

  .slide-right-enter-active, .slide-right-leave-active,
  .slide-left-enter-active, .slide-left-leave-active {
    transition: transform 260ms var(--motion-ease), opacity 260ms ease;
  }
  .slide-right-enter-from, .slide-left-leave-to {
    transform: translateX(-100%);
    opacity: 0;
  }
  .slide-left-enter-from, .slide-right-leave-to {
    transform: translateX(100%);
    opacity: 0;
  }
}

.none-enter-active,
.none-leave-active {
  transition: none;
}

.none-enter-from,
.none-leave-to {
  opacity: 1;
  transform: none;
}
</style>
