import { useLang } from './i18n.jsx';
import { demoStrings } from './demoStrings.js';

export function useDemoText() {
  const { lang } = useLang();
  return (key) => demoStrings[lang]?.[key] ?? demoStrings.en[key] ?? key;
}
