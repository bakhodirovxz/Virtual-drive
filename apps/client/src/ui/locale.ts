import { detectLocale, isLocale, type Locale } from '@tosh/i18n';

const STORAGE_KEY = 'locale';

/** The saved choice, then the browser language, then Uzbek. */
export function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLocale(saved)) return saved;
  } catch {
    // Storage can be blocked in private windows. The choice is then not remembered.
  }
  return detectLocale(navigator.languages);
}

export function saveLocale(locale: Locale): void {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // See initialLocale.
  }
}
