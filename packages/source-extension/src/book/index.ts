import _ from 'lodash';
import { nanoid } from 'nanoid';
import { Extension, transformResult } from '../baseExtension';
import { purifyText } from '../utils/element';

export interface BookChapter {
  id: string;
  title: string;
  url?: string;
  readingPage?: number;
  readingParagraph?: number;
  /** 翻页模式下，页首在段落内的字符偏移。 */
  readingOffset?: number;
}

export type ChapterList = BookChapter[];
export interface BookItem {
  id: string;
  title: string;
  intro?: string;
  cover?: string;
  coverHeaders?: Record<string, string>;
  author?: string;
  tags?: string[] | string;
  status?: string;
  latestChapter?: string | BookChapter;
  latestUpdate?: string;
  url?: string;
  chapters?: ChapterList;
  extra?: any;
  sourceId: string;
}

export interface BookList {
  id?: string;
  list: BookItem[];
  page: number;
  pageSize?: number | null;
  totalPage?: number | null;
  type?: string;
}

export type BooksList = BookList | BookList[];

export interface BookItemInShelf {
  _sourceScoped?: boolean;
  book: BookItem;
  lastReadChapter?: BookChapter;
  lastReadTime?: number;
  createTime?: number;
  extra?: any;
}

export interface BookShelf {
  id: string; // 书架id
  name: string; // 书架名称
  books: BookItemInShelf[];
  createTime: number; // 创建时间
}

abstract class BookExtension extends Extension {
  hasDetailPage: boolean = true;

  public constructor() {
    super();
  }

  @transformResult<BooksList | null>((r) => {
    if (r) {
      _.castArray(r).forEach((bookList) => {
        bookList.id = String(bookList.id || bookList.type || nanoid());
        bookList.list.forEach((bookItem) => {
          bookItem.id = String(
            bookItem.id || bookItem.url || bookItem.title + bookItem.sourceId,
          );
        });
      });
    }
    return r;
  })
  async execGetRecommendBooks(pageNo?: number, type?: string) {
    pageNo = pageNo || 1;
    const ret = await this.getRecommendBooks(pageNo, type);
    if (ret) {
      _.castArray(ret).forEach((bookList) => {
        bookList.list ||= [];
        bookList.list.forEach((bookItem) => {
          bookItem.sourceId = String(this.id);
        });
      });
    }
    return ret;
  }
  // 1. 首页推荐
  abstract getRecommendBooks(
    pageNo?: number,
    type?: string,
  ): Promise<BooksList | null>;

  @transformResult<BooksList | null>((r) => {
    if (r) {
      _.castArray(r).forEach((bookList) => {
        bookList.id = String(bookList.id || bookList.type || nanoid());
        bookList.list.forEach((bookItem) => {
          bookItem.id = String(
            bookItem.id
            || bookItem.url
            || bookItem.title + bookItem.sourceId
            || nanoid(),
          );
        });
      });
    }
    return r;
  })
  async execSearch(keyword: string, pageNo?: number) {
    if (keyword === '') {
      return await this.execGetRecommendBooks(pageNo);
    }
    pageNo = pageNo || 1;
    const ret = await this.search(keyword, pageNo);
    if (ret) {
      _.castArray(ret).forEach((bookList) => {
        bookList.list ||= [];
        bookList.list.forEach((bookItem) => {
          bookItem.sourceId = String(this.id);
        });
      });
    }
    return ret;
  }
  // 2. 搜索
  abstract search(keyword: string, pageNo?: number): Promise<BooksList | null>;

  @transformResult<BookItem | null>((r) => {
    if (r) {
      r.id = String(r.id);
      r.chapters?.forEach((chapter) => {
        chapter.id = String(
          chapter.id || chapter.url || chapter.title + r.sourceId,
        );
      });
    }
    return r;
  })
  async execGetBookDetail(item: BookItem) {
    const origin = _.cloneDeep(item);
    const ret = await this.getBookDetail(item);
    if (ret) {
      ret.sourceId = String(this.id);
      if (origin.chapters) {
        const previous = new Map(origin.chapters.map(ch => [ch.id, ch]));
        ret.chapters ||= [];
        for (const chapter of ret.chapters) {
          const saved = previous.get(chapter.id);
          if (saved && (saved.readingPage != null || saved.readingParagraph != null)) {
            chapter.readingPage = saved.readingPage;
            chapter.readingParagraph = saved.readingParagraph;
            chapter.readingOffset = saved.readingOffset;
          }
        }
      }
    }
    return ret;
  }
  // 3. 获取章节
  abstract getBookDetail(item: BookItem): Promise<BookItem | null>;

  @transformResult<string | null>((r) => {
    return r;
  })
  async execGetContent(item: BookItem, chapter: BookChapter) {
    const r_1 = await this.getContent(item, chapter);
    return r_1 ? purifyText(r_1) : null;
  }
  // 4. 获取内容
  abstract getContent(
    item: BookItem,
    chapter: BookChapter,
  ): Promise<string | null>;
}

function loadBookExtensionString(
  codeString: string,
  raise = false,
): BookExtension | undefined {
  try {
    const func = new Function('BookExtension', codeString);
    const ExtensionClass = func(BookExtension);
    return new ExtensionClass();
  }
  catch (error) {
    console.error('Error executing code:\n', error);
    if (raise)
      throw error;
  }
}

export { BookExtension, loadBookExtensionString };
