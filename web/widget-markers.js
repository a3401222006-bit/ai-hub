// 前后台按同一顺序编号，坏标记不占位置。
const marker = /\ue200visualize\ue202([^\ue200\ue201\r\n]*)\ue201/g;
const residue = /\ue200visualize[^\r\n\ue200\ue201]*\ue201?/g;
export const showWidget = name => /(?:^|__)show_widget$/.test(name);
export function splitWidgets(text) {
  const parts = [];
  let at = 0, n = 0;
  for (const m of text.matchAll(marker)) {
    parts.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    try {
      const { path, title, mode } = JSON.parse(m[1]);
      if (typeof path === 'string' && path.trim()) parts.push({ path, n: n++, wide: mode === 'wide', title: typeof title === 'string' ? title : '' });
    } catch { }
  }
  parts.push(text.slice(at));
  return parts.map(p => typeof p === 'string' ? p.replace(residue, '') : p);
}
export function widgetText(text, label = '互动演示') { // 不翻，后台纯文本默认中文，界面传入译文
  return typeof text === 'string' && text.includes('\ue200visualize') ? text.replace(residue, () => '[' + label + ']') : text;
}
