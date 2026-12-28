<script setup lang="ts">
import type { SyncDownloadRecord, SyncTypes } from '@wuji-tauri/sync';
import { onMountedOrActivated } from '@vant/use';
import { SYNC_TYPE_LABELS, syncUserIdOf } from '@wuji-tauri/sync';
import { showConfirmDialog, showFailToast, showSuccessToast, showToast } from 'vant';
import { computed, ref, shallowRef, watch } from 'vue';
import ManagementPage from '@/components/ManagementPage.vue';
import { useCloudSyncScheduler, useServerStore } from '@/store';
import { runApplyingRemote } from '@/store/cloudSyncOps';
import { createKVStore } from '@/store/utils';
import { bytesToSize, estimateJsonSize } from '@/utils';
import { getTypeData, persistType } from '@/utils/cloudSyncApply';
import { manualPlan, manualTypes, prepareDownload, prepareUpload, uploadLimit } from '@/utils/manualSync';
import { showVipDialog } from '@/utils/vip';

interface Backup { savedAt: number; records: SyncDownloadRecord[] }
const props = defineProps<{ upload: boolean }>();
const server = useServerStore();
const scheduler = useCloudSyncScheduler();
const { storage } = createKVStore();
const userId = computed(() => syncUserIdOf(server.userInfo));
const selected = ref([...manualTypes]);
const incremental = ref(true);
const busy = ref(false);
const sizes = ref<Partial<Record<SyncTypes, number>>>({});
const ready = ref(false);
const total = computed(() => selected.value.reduce((sum, type) => sum + (sizes.value[type] || 0), 0));
const tooLarge = computed(() => props.upload && total.value >= uploadLimit);
const allSelected = computed(() => selected.value.length === manualTypes.length);

function toggle(type: SyncTypes) {
  if (busy.value)
    return;
  selected.value = selected.value.includes(type) ? selected.value.filter(t => t !== type) : [...selected.value, type];
}

const backup = shallowRef<Backup>();
const backupKey = computed(() => `manual-sync-backup:${userId.value}`);
const target = computed(() => props.upload ? '云端' : '本地');

watch(userId, async (id) => {
  incremental.value = true;
  backup.value = undefined;
  if (!id || props.upload)
    return;
  try {
    const raw = await storage.getItem(backupKey.value);
    if (userId.value === id && raw)
      backup.value = JSON.parse(raw);
  }
  catch {
    showFailToast('无法读取本地同步备份');
  }
}, { immediate: true });

onMountedOrActivated(async () => {
  if (!props.upload)
    return;
  ready.value = false;
  sizes.value = {};
  if (await scheduler.waitForLocalStores()) {
    for (const type of manualTypes)
      sizes.value[type] = estimateJsonSize(getTypeData(type));
    ready.value = true;
  }
});

async function applyDownload(records: SyncDownloadRecord[], plan: ReturnType<typeof manualPlan>, check: () => void) {
  const changes = prepareDownload(records, plan, type => getTypeData(type, true));
  if (!changes.size) {
    showToast('没有可下载的数据');
    return;
  }
  const before: Backup = {
    savedAt: Date.now(),
    records: [...changes.keys()].map(type => ({ type, data: JSON.stringify(getTypeData(type, true)) })),
  };
  await storage.setItem(backupKey.value, JSON.stringify(before));
  await storage.flush();
  check();
  backup.value = before;
  await runApplyingRemote(async () => {
    const applied = new Set<SyncTypes>();
    try {
      for (const [type, data] of changes) {
        check();
        applied.add(type);
        await persistType(type, data, true);
      }
    }
    catch (error) {
      check();
      for (const row of before.records) {
        if (applied.has(row.type as SyncTypes))
          await persistType(row.type as SyncTypes, JSON.parse(row.data), true);
      }
      throw error;
    }
  });
  check();
  showSuccessToast('本地数据已更新');
}

async function submit(restore = false) {
  if (busy.value || (!restore && (!selected.value.length || tooLarge.value)))
    return;
  const id = userId.value;
  if (!id || (!restore && !scheduler.canUseSync)) {
    showVipDialog('请登录并开通云同步功能');
    return;
  }
  const check = () => {
    if (id !== userId.value)
      throw new Error('账号已切换，操作已停止');
  };
  busy.value = true;
  let paused = false;
  let uploaded: SyncTypes[] | undefined;
  try {
    const saved = restore ? backup.value?.records : undefined;
    if (restore && !saved)
      throw new Error('找不到本地备份');
    const plan = manualPlan(saved ? saved.map(r => r.type as SyncTypes) : selected.value, !restore && incremental.value);
    if (!plan.incremental) {
      const confirmed = await showConfirmDialog({
        title: restore ? '恢复本地备份' : `确认覆盖${target.value}数据？`,
        message: `将替换${target.value}的${plan.types.map(t => SYNC_TYPE_LABELS[t]).join('、')}。${props.upload ? '云端独有的内容可能丢失。' : '替换前会备份当前本地数据。'}`,
        confirmButtonText: restore ? '确认恢复' : '确认覆盖',
        confirmButtonColor: 'var(--van-danger-color)',
      }).catch(() => 'cancel');
      if (confirmed !== 'confirm')
        return;
    }
    if (!await scheduler.waitForLocalStores())
      throw new Error('本地数据尚未加载完成，请稍后重试');
    check();
    paused = scheduler.pauseForManualSync();
    if (!paused)
      throw new Error('同步正在进行，请稍后重试');
    if (props.upload) {
      const records = prepareUpload(plan.types, getTypeData);
      if (await server.syncToServer(records, { incremental: plan.incremental }))
        uploaded = plan.types;
    }
    else {
      const result = saved || await server.syncFromServer(plan.types);
      check();
      if (result)
        await applyDownload(result, plan, check);
    }
  }
  catch (error) {
    showFailToast(error instanceof Error && !(error instanceof SyntaxError) ? error.message : '同步失败，请检查数据后重试');
  }
  finally {
    if (paused)
      scheduler.resumeAfterManualSync(id === userId.value ? uploaded : undefined);
    busy.value = false;
  }
}
</script>

<template>
  <ManagementPage :title="upload ? '手动上传' : '手动下载'">
    <div class="media-options">
      <section>
        <h2 class="option-heading">
          同步方式
        </h2>
        <van-radio-group v-model="incremental" :disabled="busy">
          <van-cell-group>
            <van-cell
              v-for="mode in [true, false]" :key="String(mode)" :clickable="!busy" center
              :title="mode ? '增量合并' : `覆盖${target}`"
              :label="mode ? '合并双方内容，保留各自独有的数据' : `用${upload ? '本地' : '云端'}数据替换${target}所选内容`"
              @click="!busy && (incremental = mode)"
            >
              <template #right-icon>
                <van-radio :name="mode" class="ml-3" :aria-label="mode ? '增量合并' : `覆盖${target}`" @click.stop />
              </template>
            </van-cell>
          </van-cell-group>
        </van-radio-group>
      </section>
      <section>
        <div class="option-heading">
          <h2>
            同步内容 <span class="ml-1 media-count">{{ selected.length }} / {{ manualTypes.length }}</span>
            <span v-if="upload && ready" class="ml-2 media-count">{{ bytesToSize(total) }}</span>
          </h2>
          <button class="media-action" :disabled="busy" @click="selected = allSelected ? [] : [...manualTypes]">
            {{ allSelected ? '取消全选' : '全选' }}
          </button>
        </div>
        <van-checkbox-group v-model="selected" :disabled="busy">
          <van-cell-group class="type-list">
            <van-cell
              v-for="type in manualTypes" :key="type" :clickable="!busy" :title="SYNC_TYPE_LABELS[type]"
              :value="upload && sizes[type] != null ? bytesToSize(sizes[type]!) : ''" @click="toggle(type)"
            >
              <template #right-icon>
                <van-checkbox :name="type" :aria-label="SYNC_TYPE_LABELS[type]" class="ml-3" @click.stop />
              </template>
            </van-cell>
          </van-cell-group>
        </van-checkbox-group>
      </section>
      <p v-if="tooLarge" role="alert" class="px-1 text-sm text-[--van-danger-color]">
        所选数据需小于 10 MB，请减少同步类型。
      </p>
      <p v-else-if="!incremental || !upload" class="px-1 text-xs leading-5" :class="incremental ? 'text-[--van-text-color-2]' : 'text-[--van-danger-color]'">
        {{ upload ? '覆盖后，云端独有的内容可能丢失。' : '下载前会备份本次涉及的本地数据，仅保留最近一次备份。' }}
      </p>
      <van-button
        block :type="incremental ? 'primary' : 'danger'" :loading="busy"
        :disabled="!selected.length || tooLarge" @click="submit()"
      >
        {{ incremental ? (upload ? '增量上传' : '下载并合并') : `覆盖${target}数据` }}
      </van-button>
      <van-cell-group v-if="backup && !upload">
        <van-cell
          title="恢复本地备份" :label="new Date(backup.savedAt).toLocaleString()" :is-link="!busy"
          @click="submit(true)"
        />
      </van-cell-group>
    </div>
  </ManagementPage>
</template>
