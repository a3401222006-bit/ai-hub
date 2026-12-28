import { t } from './i18n.js';
export function filename(title, format) {
  const clean = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim();
  let stem = [...clean].slice(0, 59 - format.length).join('').replace(/[. ]+$/, '');
  if (!stem || /^(con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(stem)) stem = t('会话');
  return stem + '.' + format;
}
