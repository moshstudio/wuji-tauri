<script setup lang="ts">
import { type as osType } from '@tauri-apps/plugin-os';
import { cachedFetch } from '@wuji-tauri/fetch';
import { Image as VanImage } from 'vant';
import { onBeforeUnmount, ref, useAttrs, watch } from 'vue';
import { shouldRevealCover } from '../utils/coverMotion';
import { fetchPoster } from '../utils/posterQueue';
import { getProxyUrl } from '../utils/proxy';

// 定义 props
const props = withDefaults(
  defineProps<{
    src?: string;
    headers?: Record<string, string> | null;
    compress?: boolean;
    lazyLoad?: boolean;
    poster?: boolean;
    revealCover?: boolean;
  }>(),
  {
    src: '',
    headers: undefined,
    compress: true,
    lazyLoad: false,
  },
);

// 获取父组件传递的其他属性（除了 src 和 srcHeaders）
const attrs = useAttrs();
const { headers, ...restProps } = attrs;
if (!restProps.fit) {
  restProps.fit = 'cover';
}
// 获取事件监听器
const listeners = {
  click: attrs.onClick, // 手动绑定 click 事件
  // load: attrs.onLoad, // 手动绑定 load 事件
  error: attrs.onError, // 其他事件可以根据需要添加
};

const loadFinished = ref(false);
const posterFailed = ref(false);
// 定义 processedSrc
const processedSrc = ref<string>();
const image = ref<InstanceType<typeof VanImage>>();

onBeforeUnmount(() => {
  // WebView 移除节点后仍可能继续下载，显式清除未完成的图片请求。
  const img: HTMLImageElement | null = image.value?.$el.querySelector('img.van-image__img');
  if (img && !img.complete)
    img.removeAttribute('src');
});

let startedAt = 0;
let cacheHit = false;
function onLoadFinished(event: Event) {
  if (props.revealCover && event.target instanceof HTMLImageElement
    && shouldRevealCover(props.src, performance.now() - startedAt, cacheHit)
    && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    event.target.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
  }
  loadFinished.value = true;
  (attrs.load as () => void)?.();
}
// 异步处理 src 的函数
async function processSrc(
  src: string,
  signal: AbortSignal,
  headers?: Record<string, string>,
): Promise<string> {
  if (!src || src.trim() === '') {
    return '';
  }
  if (src.startsWith('blob:')) {
    return src;
  }
  if (src.startsWith('data:') && src.includes('base64')) {
    // 转为blob
    const dataURLToBlobURL = async (dataURL: string) => {
      try {
        const response = await fetch(dataURL);
        const blob = await response.blob();
        return URL.createObjectURL(blob);
      }
      catch (error) {
        console.error('image 转换失败:', error);
        throw error;
      }
    };
    return await dataURLToBlobURL(src);
  }
  if (!headers && !props.compress) {
    return src;
  }
  else if (osType() === 'android') {
    const proxyUrl = await getProxyUrl(src, headers);
    if (props.poster && proxyUrl && /^https?:\/\//i.test(src)) {
      const blob = await fetchPoster(src, proxyUrl, signal);
      return blob ? URL.createObjectURL(blob) : '';
    }
    return proxyUrl || src;
  }
  else {
    try {
      const maxRedirections = props.src.includes('imgdb.cn') ? 0 : undefined;
      const response = await cachedFetch(
        props.src,
        {
          headers,
          verify: false,
          maxRedirections,
        },
        props.compress,
      );
      if (!response.ok) {
        // status 为 0 通常表示网络错误或请求被取消，不需要重复打印警告
        if (response.status !== 0) {
          console.warn(
            `image fetch failed: ${props.src} ${response.status} ${response.statusText}`,
          );
        }
        return src;
      }
      const blob = await response.blob();
      if (blob.size === 0) {
        return src;
      }
      if (signal.aborted)
        return '';
      cacheHit = response.headers.has('x-wuji-cache-fp');
      loadFinished.value = true;
      return URL.createObjectURL(
        new Blob([blob], { type: blob.type || 'image/png' }),
      );
    }
    catch (error) {
      // 网络异常时静默回退到原始 src
      return src;
    }
  }
}

// 监听 src 的变化
watch(
  () => [props.src, props.headers] as const,
  async ([src, headers], _, onCleanup) => {
    const controller = new AbortController();
    cacheHit = false;
    if (props.revealCover)
      startedAt = performance.now();
    posterFailed.value = false;
    loadFinished.value = false;
    processedSrc.value = undefined;
    let ownedUrl: string | undefined;
    onCleanup(() => {
      controller.abort();
      if (ownedUrl)
        URL.revokeObjectURL(ownedUrl);
    });
    try {
      const url = await processSrc(src, controller.signal, headers || undefined);
      if (url !== src && url.startsWith('blob:'))
        ownedUrl = url;
      if (controller.signal.aborted) {
        if (ownedUrl)
          URL.revokeObjectURL(ownedUrl);
        return;
      }
      posterFailed.value = props.poster && !!src && !url;
      processedSrc.value = url;
    }
    catch (error) {
      if (controller.signal.aborted)
        return;
      if (!props.poster)
        throw error;
      posterFailed.value = true;
    }
  },
  { immediate: true }, // 立即执行一次
);
</script>

<template>
  <slot v-if="posterFailed" name="error" />
  <VanImage
    v-else
    ref="image"
    :key="processedSrc"
    :src="processedSrc"
    :style="
      loadFinished
        ? ''
        : `min-height: ${attrs.height || '36'}px; min-width: ${attrs.width || '36'}px;`
    "
    v-bind="restProps"
    :lazy-load="lazyLoad"
    :class="attrs.class"
    v-on="listeners"
    @load="onLoadFinished"
  >
    <slot />

    <template v-if="Object.keys($slots).includes('loading')" #loading>
      <slot name="loading" />
    </template>
    <template v-if="Object.keys($slots).includes('error')" #error>
      <slot name="error" />
    </template>
    <!-- <template v-for="[name, slot] of Object.entries($slots)" :key="name">
      <slot :name="name" v-if="typeof slot === 'function'"></slot>
    </template> -->
  </VanImage>
</template>

<style scoped></style>
