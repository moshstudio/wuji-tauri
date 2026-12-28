const fontStyles: Record<string, string> = {
  'Source Han Sans SC VF': 'https://cdn.jsdmirror.com/npm/cn-fontsource-source-han-sans-sc-vf@1.0.10/font.min.css',
  'FZFangSong-Z02S': 'https://cdn.jsdmirror.com/npm/cn-fontsource-fz-fang-song-z-02-s-regular@1.1.0/font.min.css',
  'LXGW WenKai GB Screen': 'https://cdn.jsdmirror.com/npm/cn-fontsource-lxgw-wen-kai-gb-screen@1.0.6/font.min.css',
  'MaoKenZhuYuanTi': 'https://cdn.jsdmirror.com/npm/cn-fontsource-maoken-zhuyuan-ti-regular@1.0.1/font.min.css',
};

export function loadReadFont(family: string) {
  const url = fontStyles[family];
  if (!url || document.head.querySelector(`link[href="${url}"]`))
    return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  link.onerror = () => link.remove();
  document.head.appendChild(link);
}
