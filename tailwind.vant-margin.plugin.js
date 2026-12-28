import plugin from 'tailwindcss/plugin';

/**
 * Vant 部分组件的 margin 会盖掉 Tailwind 的 mt/mb/m 工具类：
 * - .van-cell-group--inset { margin: 0 var(--van-padding-md) }  (0,2,0)
 * - .van-button { margin: 0 }  (0,1,0)
 *
 * 为「组件根节点 + Tailwind 边距类」生成更高优先级的组合选择器。
 */
function shouldIncludeSpacingKey(key) {
  if (key === 'px')
    return true;
  const n = Number(key);
  return !Number.isNaN(n) && n <= 16;
}

export default plugin(({ addComponents, e, theme }) => {
  const spacing = theme('spacing');
  const insetX = 'var(--van-padding-md)';
  const rules = {};

  for (const [key, value] of Object.entries(spacing)) {
    if (typeof value !== 'string' || !shouldIncludeSpacingKey(key))
      continue;

    const suffix = e(key);
    const mt = `.van-cell-group--inset.mt-${suffix}`;
    const mb = `.van-cell-group--inset.mb-${suffix}`;
    const my = `.van-cell-group--inset.my-${suffix}`;
    const m = `.van-cell-group--inset.m-${suffix}`;

    rules[mt] = { margin: `${value} ${insetX} 0` };
    rules[mb] = { margin: `0 ${insetX} ${value}` };
    rules[my] = { margin: `${value} ${insetX}` };
    rules[m] = { margin: value };

    rules[`.van-button.mt-${suffix}`] = { marginTop: value };
    rules[`.van-button.mb-${suffix}`] = { marginBottom: value };
    rules[`.van-button.ml-${suffix}`] = { marginLeft: value };
    rules[`.van-button.mr-${suffix}`] = { marginRight: value };
    rules[`.van-button.mx-${suffix}`] = {
      marginLeft: value,
      marginRight: value,
    };
    rules[`.van-button.my-${suffix}`] = {
      marginTop: value,
      marginBottom: value,
    };
    rules[`.van-button.m-${suffix}`] = { margin: value };
  }

  addComponents(rules);
});
