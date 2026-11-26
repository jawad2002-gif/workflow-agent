export const nf = new Intl.NumberFormat('en-US');

export function fmtMs(ms, t) {
  if (ms == null) return '-';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} ${t('unit.s')}`;
  const m = s / 60;
  if (m < 60) return `${m.toFixed(1)} ${t('unit.min')}`;
  return `${(m / 60).toFixed(1)} ${t('unit.h')}`;
}

export function timeAgo(iso, lang) {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en', { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

export const pretty = (value) => JSON.stringify(value, null, 2);
