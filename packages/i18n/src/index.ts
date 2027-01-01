import en from '../en.json';
import ru from '../ru.json';
import uz from '../uz.json';

export type MessageKey = keyof typeof uz;
export const LOCALES = ['uz', 'ru', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export type Translate = (key: MessageKey, values?: Record<string, string>) => string;

const messages: Record<Locale, Record<MessageKey, string>> = { uz, ru, en };

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((locale) => locale === value);
}

/** First supported browser language, or Uzbek when none is supported. */
export function detectLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const base = language.toLowerCase().split('-')[0];
    if (isLocale(base)) return base;
  }
  return 'uz';
}

/** Returns a lookup function that also fills placeholders such as `{n}`. */
export function translator(locale: Locale): Translate {
  return (key, values = {}) =>
    messages[locale][key].replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}
