export type ShelfListKey = 'books' | 'comics' | 'videos' | 'photos';

// 服务端拆分整包时会把非正时间戳改成当前时间。使用最小正毫秒值，
// 使初始化的优先级低于其他设备的重命名和删除。
const initialShelfTime = 1;

// 系统分组在各设备上共享 ID。
export function defaultShelfMeta(key: ShelfListKey) {
  return {
    id: `wuji-default-${key}`,
    name: key === 'books' || key === 'comics' ? '默认书架' : '默认收藏',
    createTime: initialShelfTime,
  };
}

export function missingShelfMeta(key: ShelfListKey, parentId: string, createTime: number) {
  const initial = defaultShelfMeta(key);
  return parentId === initial.id
    ? initial
    : { id: parentId || 'default', name: '默认', createTime };
}

// 旧版默认分组使用随机 ID。保留旧 ID 和条目，只丢弃新版空占位，
// 不改写旧数据、待上传操作或删除记录中的 parentId。
export function discardEmptyDefault(shelves: any[], key: ShelfListKey) {
  const { id, name } = defaultShelfMeta(key);
  if (shelves.length < 2 || !shelves.some(s => s.id !== id && s.name === name))
    return shelves;
  return shelves.filter(s => !(s.id === id && s.name === name && s.createTime === initialShelfTime && s[key]?.length === 0));
}
