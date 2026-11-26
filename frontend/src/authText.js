import { useLang } from './i18n.jsx';
import { authStrings } from './authStrings.js';

export function useAuthText() {
  const { lang } = useLang();
  const s = (key) => authStrings[lang]?.[key] ?? authStrings.en[key] ?? key;
  return { s, lang };
}