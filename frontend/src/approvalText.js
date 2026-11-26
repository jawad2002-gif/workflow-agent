import { useLang } from './i18n.jsx';
import { approvalStrings } from './approvalStrings.js';

export function useApprovalText() {
  const { lang } = useLang();
  const s = (key, vars) => {
    const raw = approvalStrings[lang]?.[key] ?? approvalStrings.en[key] ?? key;
    return raw.replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] !== undefined ? vars[k] : ''));
  };
  return { s, lang };
}

// "5 minutes ago" / "قبل 5 دقائق"
export function timeAgo(iso, lang) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  const rtf = new Intl.RelativeTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en', { numeric: 'auto' });
  if (mins < 60) return rtf.format(-mins, 'minute');
  const hours = Math.round(mins / 60);
  if (hours < 48) return rtf.format(-hours, 'hour');
  return rtf.format(-Math.round(hours / 24), 'day');
}

// "in 3 hours" / "خلال 3 ساعات"
export function timeUntil(iso, lang) {
  const mins = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  const rtf = new Intl.RelativeTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en', { numeric: 'auto' });
  if (mins < 60) return rtf.format(mins, 'minute');
  return rtf.format(Math.round(mins / 60), 'hour');
}
