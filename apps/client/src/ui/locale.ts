import { detectLocale, isLocale, type Locale } from '@tosh/i18n';
import { load, store } from '../storage';

const STORAGE_KEY = 'locale';

/** The saved choice, then the browser language, then Uzbek. */
export function initialLocale(): Locale {
  const saved = load(STORAGE_KEY);
  return isLocale(saved) ? saved : detectLocale(navigator.languages);
}

export function saveLocale(locale: Locale): void {
  store(STORAGE_KEY, locale);
}
