import type { BookChapter, BookItem } from '@wuji-tauri/source-extension';
import type { CachedChapter, LegacyPosition } from '@/utils/offlineBooks';
import * as fs from '@tauri-apps/plugin-fs';
import { useStorage } from '@vueuse/core';
import _ from 'lodash';
import { defineStore } from 'pinia';
import { ref, shallowRef } from 'vue';
import { sanitizePathName } from '@/utils';
import { SimpleLRUCache } from '@/utils/lruCache';

export const useBookChapterStore = defineStore('bookChapterStore', () => {
  const baseDir = fs.BaseDirectory.AppCache;
  const dirName = 'book_cache';
  const baseFile = 'books.json';
  const books = shallowRef<CachedChapter[]>([]);
  const legacyPositions = useStorage<Record<string, LegacyPosition>>('offlineBookProgress', {}, undefined, { writeDefaults: false });
  function forgetLegacyPosition(cacheId: string) {
    delete legacyPositions.value[cacheId];
  }
  const positions = new WeakMap<BookChapter[], Map<string, number>>();
  function chapterIndex(book: BookItem, chapter: BookChapter) {
    if (!book.chapters?.length)
      return;
    let lookup = positions.get(book.chapters);
    if (!lookup || lookup.size !== book.chapters.length) {
      lookup = new Map(book.chapters.map((entry, i) => [entry.id, i]));
      positions.set(book.chapters, lookup);
    }
    return lookup.get(chapter.id);
  }
  const cachedChapters = ref(new Set<string>());
  let md5: typeof import('crypto-js/md5');
  let inited = false;
  let initializing: Promise<void> | undefined;
  let revision = 0;

  // 批量移除书架和后台预缓存可能同时更新索引，按顺序写入同一个文件。
  let writingIndex = Promise.resolve();
  const persistIndex = _.debounce(() => {
    const write = writingIndex.then(async () => {
      if (!inited)
        return;
      await fs.writeFile(
        `${dirName}/${baseFile}`,
        new TextEncoder().encode(JSON.stringify(books.value)),
        { baseDir },
      );
    });
    writingIndex = write.catch(error => console.warn('保存章节缓存索引失败', error));
    return write;
  }, 1000);
  const lruCache = new SimpleLRUCache<string, string>(30, {
    maxWeight: 4 * 1024 * 1024,
    weight: content => content.length * 2, // 按 UTF-16 估算正文占用
  });

  const init = async () => {
    if (inited)
      return;
    md5 = (await import('crypto-js/md5')).default;
    if (!(await fs.exists(dirName, { baseDir }))) {
      await fs.mkdir(dirName, {
        baseDir,
        recursive: true,
      });
    }
    if (
      !(await fs.exists(`${dirName}/${baseFile}`, {
        baseDir,
      }))
    ) {
      await fs.writeFile(
        `${dirName}/${baseFile}`,
        new TextEncoder().encode('[]'),
        {
          baseDir,
        },
      );
    }
    else {
      books.value = JSON.parse(
        new TextDecoder().decode(
          await fs.readFile(`${dirName}/${baseFile}`, {
            baseDir,
          }),
        ),
      );
    }
    // 离线书库独立于历史和订阅。打开索引时只读取，按书或整类清理由用户触发。
    const keys = new Set<string>();
    for (const entry of books.value)
      keys.add(`${entry.cache_book_id}_${entry.cache_chapter_id}`);
    cachedChapters.value = keys;
    inited = true;
  };

  const ensureBase = async () => {
    if (!inited) {
      initializing ??= init().finally(() => {
        initializing = undefined;
      });
      await initializing;
    }
  };

  const genBookCacheId = (book: BookItem) => {
    return (
      md5(`${book.sourceId}_${book.id}`).toString().substring(0, 8)
      + sanitizePathName(book.title)
    );
  };
  const genChapterCacheId = (book: BookItem, chapter: BookChapter) => {
    return (
      md5(`${book.sourceId}_${book.id}_${chapter.id}`)
        .toString()
        .substring(0, 8) + sanitizePathName(chapter.title)
    );
  };
  const saveBookChapter = async (
    book: BookItem,
    chapter: BookChapter,
    content: string,
    force = false,
  ) => {
    if (!inited) {
      await ensureBase();
    }
    const cache_book_id = genBookCacheId(book);
    const cache_chapter_id = genChapterCacheId(book, chapter);

    const key = `${cache_book_id}_${cache_chapter_id}`;
    if (cachedChapters.value.has(key) && !force)
      return;

    const beforeWrite = revision;
    const dir = `${dirName}/${cache_book_id}`;
    try {
      await fs.mkdir(dir, { baseDir, recursive: true });
      await fs.writeFile(`${dir}/${cache_chapter_id}`, new TextEncoder().encode(content), { baseDir });
    }
    catch (error) {
      console.warn('保存章节缓存失败', error);
      return;
    }
    if (beforeWrite !== revision)
      return;
    lruCache.set(`${cache_book_id}/${cache_chapter_id}`, content);
    if (!cachedChapters.value.has(key)) {
      cachedChapters.value.add(key);
      books.value.push({
        book_id: book.id,
        book_name: book.title,
        source_id: book.sourceId,
        chapter_id: chapter.id,
        chapter_name: chapter.title,
        chapter_index: chapterIndex(book, chapter),
        cache_book_id,
        cache_chapter_id,
      });
      persistIndex();
    }
  };
  const getBookChapter = async (
    book: BookItem,
    chapter: BookChapter,
  ): Promise<string | undefined> => {
    if (!inited) {
      await ensureBase();
    }
    const cache_book_id = genBookCacheId(book);
    const cache_chapter_id = genChapterCacheId(book, chapter);
    const key = `${cache_book_id}/${cache_chapter_id}`;
    if (lruCache.has(key)) {
      return lruCache.get(key);
    }

    const tmpKey = `${cache_book_id}_${cache_chapter_id}`;
    if (cachedChapters.value.has(tmpKey)) {
      const beforeRead = revision;
      try {
        const content = new TextDecoder().decode(
          await fs.readFile(`${dirName}/${cache_book_id}/${cache_chapter_id}`, {
            baseDir,
          }),
        );
        if (beforeRead !== revision)
          return;
        if (lruCache.has(key))
          return lruCache.get(key);
        lruCache.set(key, content);
        return content;
      }
      catch (error) {}
    }
  };
  const removeBookCache = async (book: BookItem, flush = false) => {
    if (!inited) {
      await ensureBase();
    }
    const cache_book_id = genBookCacheId(book);
    const dir = `${dirName}/${cache_book_id}`;
    revision++;
    try {
      if (await fs.exists(dir, { baseDir }))
        await fs.remove(dir, { baseDir, recursive: true });
    }
    catch {
      return false;
    }
    revision++;
    forgetLegacyPosition(cache_book_id);
    books.value = books.value.filter((entry) => {
      if (entry.cache_book_id !== cache_book_id)
        return true;
      cachedChapters.value.delete(`${cache_book_id}_${entry.cache_chapter_id}`);
      lruCache.delete(`${cache_book_id}/${entry.cache_chapter_id}`);
      return false;
    });
    persistIndex();
    if (flush)
      await persistIndex.flush();
    return true;
  };
  const clear = async () => {
    // 允许清理无法正常解析的旧缓存索引。
    await initializing?.catch(() => {});
    persistIndex.cancel();
    revision++;
    await writingIndex;
    if (await fs.exists(dirName, { baseDir }))
      await fs.remove(dirName, { baseDir, recursive: true });
    revision++;
    legacyPositions.value = {};
    books.value = [];
    cachedChapters.value.clear();
    lruCache.clear();
    inited = false;
  };

  const chapterInCache = (book: BookItem, chapter: BookChapter) => {
    if (!cachedChapters.value.size)
      return false;
    const cache_book_id = genBookCacheId(book);
    const cache_chapter_id = genChapterCacheId(book, chapter);

    const key = `${cache_book_id}_${cache_chapter_id}`;
    return cachedChapters.value.has(key);
  };
  async function listCachedChapters() {
    await ensureBase();
    return books.value.slice();
  }
  return {
    legacyPosition: (cacheId: string) => legacyPositions.value[cacheId],
    forgetLegacyPosition,
    listCachedChapters,
    getBookChapter,
    saveBookChapter,
    removeBookCache,
    clear,
    chapterInCache,
  };
});
