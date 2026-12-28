<script setup lang="ts">
import type { ActivityKind } from '@/utils/recentActivity';
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import MediaCover from '@/components/MediaCover.vue';
import { useResumeActivity } from '@/hooks/useResumeActivity';
import { useBookShelfStore, useComicShelfStore, useSettingStore, useVideoShelfStore } from '@/store';
import { recentActivity } from '@/utils/recentActivity';

const props = defineProps<{ kind?: ActivityKind }>();
const emit = defineEmits<{ resume: [id: string, sourceId: string] }>();
const router = useRouter();
const settings = useSettingStore();
const resumeActivity = useResumeActivity();
const books = useBookShelfStore();
const comics = useComicShelfStore();
const videos = useVideoShelfStore();
const entries = computed(() => recentActivity(
  !props.kind || props.kind === 'book' ? books.bookHistory : [],
  !props.kind || props.kind === 'comic' ? comics.comicHistory : [],
  !props.kind || props.kind === 'video' ? videos.videoHistory : [],
  props.kind,
));

async function resume(item: typeof entries.value[number]) {
  if (props.kind)
    emit('resume', item.id, item.sourceId);
  else
    await resumeActivity(item);
}
</script>

<template>
  <section v-if="settings.showViewHistory && entries.length" :class="kind ? 'continue-reading' : 'recent'">
    <div v-if="!kind" class="mb-3 flex items-center justify-between">
      <h2 class="media-title">
        接着看
      </h2>
      <button class="media-tool -mr-2 text-[--van-text-color-2]" @click="router.push({ name: 'ActivityHistory' })">
        全部历史 <van-icon name="arrow" size="13" />
      </button>
    </div>
    <div :class="{ entries: !kind }">
      <button
        v-for="(item, index) in entries" :key="`${item.kind}-${item.sourceId}-${item.id}`"
        class="entry media-card flex min-w-0 items-center gap-3 text-left"
        @click="resume(item)"
      >
        <MediaCover class="thumb" :kind="item.kind" :title="item.title" :src="item.cover" :headers="item.headers" />
        <span class="min-w-0 flex-1">
          <span class="media-card-title block truncate" :data-kind="item.kind" :title="item.title">{{ item.title }}</span>
          <span v-if="item.detail" class="progress mt-1 block truncate text-xs text-[--van-text-color-2]">{{ item.detail }}</span>
          <span v-if="!index || !item.detail" class="resume mt-1 flex items-center gap-1 text-xs text-[--van-text-color-2]">
            {{ item.label }}
            <van-icon v-if="!index && !kind" name="arrow" size="12" />
          </span>
        </span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.continue-reading { flex: none; padding: var(--media-gap) var(--media-gutter) 0; }
.continue-reading .entry { width: 100%; padding-bottom: 4px; }
.recent { margin-top: var(--media-gap); container-type: inline-size; }
.entries {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.thumb { width: 42px; height: 56px; }
.entries .entry:first-child {
  grid-column: 1 / -1;
  gap: var(--media-gap);
}
.entries .entry:first-child .thumb { width: 92px; height: 120px; }
.entries .entry:first-child .media-card-title {
  font-size: clamp(20px, 2.4vw, 28px);
  line-height: 1.4;
  font-weight: 600;
}
.entries .entry:first-child .progress { font-size: 14px; line-height: 22px; }
.entries .entry:first-child .resume {
  margin-top: 16px;
  font-size: 14px;
  color: var(--van-primary-color);
}
@container (min-width: 600px) {
  .entries { grid-template-columns: 3fr 2fr; column-gap: 32px; }
  .entries .entry:first-child {
    grid-area: 1 / 1 / 3 / 2;
    min-width: 0;
  }
  .entries .entry:only-child { grid-column: 1 / -1; }
  .entries .entry:nth-child(2):last-child { grid-row: span 2; }
  .entries .entry:first-child .thumb { width: 128px; height: 168px; }
  .entries .entry:not(:first-child) .thumb { width: 54px; height: 72px; }
  .entries .entry:not(:first-child) { padding-left: 24px; }
}
</style>
