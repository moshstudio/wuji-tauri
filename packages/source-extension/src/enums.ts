// 列表、权限和播放状态不需要加载扩展运行时。
export { MarketSourcePermission, SourceType } from './source/index';

export enum SongShelfType {
  create = 'create', // 自建歌单
  like = 'like', // 我喜欢的音乐
  playlist = 'playlist', // 收藏的歌单
}
export enum SongPlayMode {
  single = 'single', // 单曲循环
  list = 'list', // 列表循环
  random = 'random', // 随机播放
}
