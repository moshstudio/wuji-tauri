import { defineStore } from 'pinia';
import {
  applyEntityChanges,
  applyPatchConflicts,
  getTypeData,
} from '@/utils/cloudSyncApply';
import { useServerStore } from './serverStore';
import { createSyncEngine } from './syncEngine';

export type { CloudSyncPhase, CloudSyncReason, CloudSyncStatus } from './syncEngine';

export const useCloudSyncScheduler = defineStore('cloudSyncScheduler', () =>
  createSyncEngine(useServerStore(), { getTypeData, applyEntityChanges, applyPatchConflicts }));
