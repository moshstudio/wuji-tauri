import type { BookItem, BookSource } from '@wuji-tauri/source-extension';
import type { DownloadTask } from '@/store/download/types';
import pLimit from 'p-limit';
import { finishCollection, invokePlugin, isTaskRunning } from '@/store/download/utils';
import { useStore } from '../../store';
import { resolveChapters } from '../selection';

export async function runBookFetcher(
  book: BookItem,
  source: BookSource,
  taskId: string,
  deps: {
    getTasks: () => DownloadTask[];
    addTask: (task: any) => Promise<void>;
    runBackgroundTask: (id: string, fn: () => Promise<void>) => void;
    loadTasks: () => Promise<void>;
  },
) {
  return deps.runBackgroundTask(taskId, async () => {
    const store = useStore();
    if (!book.chapters?.length) {
      const detail = await store.bookDetail(source, book);
      if (detail?.chapters)
        book.chapters = detail.chapters;
    }

    const saved = deps.getTasks().find(t => t.id === taskId)?.extra?.chapters;
    const chapters = resolveChapters(book.chapters || [], saved);
    const totalChunks = chapters.length;

    // 更新总章节数（如果发生变化）
    const tasks = deps.getTasks();
    const existingTask = tasks.find(t => t.id === taskId);
    if (existingTask && (existingTask.totalChunks ?? 0) !== totalChunks) {
      await deps.addTask({ ...existingTask, totalChunks });
    }

    const limit = pLimit(5);
    // 每章独立落盘，由后端按索引合并，失败的章节可单独补齐。
    const downloadPromises = chapters.map((chapter, i) =>
      limit(async () => {
        if (!chapter || !isTaskRunning(deps.getTasks(), taskId))
          return;

        const currentTask = deps.getTasks().find(t => t.id === taskId);
        if (currentTask?.completedChunks.includes(i))
          return;

        // 频率控制
        const delay = i < 5 ? i * 300 : 100 + Math.random() * 200;
        await new Promise(r => setTimeout(r, delay));

        try {
          const raw = await store.bookRead(source, book, chapter, { cacheMoreChapters: false });
          if (!raw?.trim() || !isTaskRunning(deps.getTasks(), taskId))
            return;
          const title = chapter.title || `第 ${i + 1} 章`;
          const content = raw.trim().startsWith(title) ? raw : `${title}\n\n${raw}`;
          await invokePlugin('append_collection_chunk', {
            taskId,
            index: i,
            title,
            data: Array.from(new TextEncoder().encode(content)),
          });
        }
        catch (e) {
          console.error(`[Download] 章节 ${i} 下载失败:`, e);
        }
      }),
    );

    await Promise.all(downloadPromises);

    await finishCollection(taskId, totalChunks, deps);
  });
}
